import {detectOvercast,cloudTexture} from './overcast.js';
export const MAX_POINTS=400;
export const ID_MEMORY_MS=180000, SUPPORTED_HOLD_MS=60000;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function median(a){if(!a.length)return null;const b=[...a].sort((x,y)=>x-y),i=b.length>>1;return b.length%2?b[i]:(b[i-1]+b[i])/2;}
export function analyzeFrame(image,w,h,mode='strict',previousOvercast=null){
  const g=new Uint8Array(w*h),candidate=new Uint8Array(w*h),blue=new Uint8Array(w*h),cloud=new Uint8Array(w*h);
  let usable=0,blueCount=0,neutralCount=0;
  let blueRefL=0,blueRefS=0,blueRefN=0;
  if(mode==='strict'){for(let i=0;i<image.length;i+=48){const r=image[i],g=image[i+1],b=image[i+2];if(b>70&&b-r>b*.26&&g>r+6&&b>=g-6){blueRefL+=.299*r+.587*g+.114*b;blueRefS+=(b-r)/b;blueRefN++;}}}
  const refReliable=blueRefN>image.length/48*.05;if(blueRefN){blueRefL/=blueRefN;blueRefS/=blueRefN;}
  let nightThreshold=0,nightValid=false;
  if(mode==='night'){
    const hist=new Uint32Array(256);let count=0;for(let i=0;i<image.length;i+=16){hist[Math.round(.299*image[i]+.587*image[i+1]+.114*image[i+2])]++;count++;}
    const quantile=q=>{let n=0;for(let i=0;i<256;i++){n+=hist[i];if(n>=count*q)return i;}return 0;};
    const p30=quantile(.30),p95=quantile(.95);nightThreshold=Math.max(4,p30+Math.max(2,(p95-p30)*.28));nightValid=p95>=5&&p95-p30>=3;
  }
  for(let i=0;i<g.length;i++){
    const r=image[i*4],gg=image[i*4+1],b=image[i*4+2],max=Math.max(r,gg,b),min=Math.min(r,gg,b),l=.299*r+.587*gg+.114*b;
    g[i]=l;if(l>45)usable++;
    const faint=mode==='strict'&&refReliable&&l>Math.max(88,blueRefL+7)&&(max-min)/Math.max(max,1)<Math.min(.29,blueRefS*.68)&&b>=r-5&&r<=gg+12;
    const skyBlue=!faint&&b>=75&&l>55&&b-r>=10&&gg-r>=4&&b>=gg-6&&(b-r)/Math.max(b,1)>.06;
    if(skyBlue){blue[i]=1;blueCount++;}
    const neutral=(max-min)/Math.max(max,1)<(mode==='night'?.23:mode==='overcast'?.21:.18);
    const coolOrNeutral=r<=gg+12&&r<=b+15&&b-r<=Math.max(11,b*.065);
    if(!skyBlue&&(faint||neutral&&coolOrNeutral)&&l>(mode==='night'?nightThreshold:mode==='overcast'?62:92)){candidate[i]=1;neutralCount++;}
  }
  if(mode==='strict'||mode==='overcast'){const sheet=detectOvercast(image,g,w,h,previousOvercast);if(sheet)return {...sheet,mode,reason:mode==='strict'?sheet.reason:'Overcast sky · cloud-sheet tracking'};}
  const blueFraction=blueCount/g.length,lit=usable/g.length,neutralFraction=neutralCount/g.length;
  const overcast=mode==='overcast'&&neutralFraction>=.45&&lit>.65;
  const night=mode==='night'&&nightValid&&neutralFraction>=.012;const valid=mode==='night'?night:(lit>.60&&(blueFraction>=.035||overcast));
  if(!valid)return {mode,gray:g,mask:cloud,candidate,blue,coverage:null,brightness:null,skyEvidence:blueFraction,validSky:false,reason:mode==='night'?'Insufficient night-sky contrast':lit<=.60?'Insufficient daylight':mode==='overcast'?'Not enough neutral sky-like area':'Not enough visible blue sky'};
  // Require cloud-sized connected regions, not individual grey/white pixels.
  const step=Math.max(2,Math.floor(Math.min(w,h)/36)),cols=Math.ceil(w/step),rows=Math.ceil(h/step),total=cols*rows;
  const classes=new Uint8Array(total),seen=new Uint8Array(total),accepted=new Uint8Array(total);
  for(let cy=0;cy<rows;cy++)for(let cx=0;cx<cols;cx++){
    let nc=0,nb=0,n=0;
    for(let y=cy*step;y<Math.min(h,(cy+1)*step);y++)for(let x=cx*step;x<Math.min(w,(cx+1)*step);x++){const i=y*w+x;nc+=candidate[i];nb+=blue[i];n++;}
    if(nc/n>=(mode==='night'?.46:.55))classes[cy*cols+cx]=1;else if(nb/n>=.40)classes[cy*cols+cx]=2;
  }
  const skyConnected=new Uint8Array(total),skyQueue=[];
  if(mode==='strict'){
    // A visible sky component must connect to the upper image boundary; isolated blue objects do not support clouds.
    const add=i=>{if(i>=0&&i<total&&!skyConnected[i]&&classes[i]!==0){skyConnected[i]=1;skyQueue.push(i);}};
    for(let x=0;x<cols;x++)add(x);
    for(let y=0;y<Math.ceil(rows*.28);y++){add(y*cols);add(y*cols+cols-1);}
    for(let j=0;j<skyQueue.length;j++){const i=skyQueue[j],x=i%cols,y=Math.floor(i/cols);if(x>0)add(i-1);if(x<cols-1)add(i+1);if(y>0)add(i-cols);if(y<rows-1)add(i+cols);}
  }else skyConnected.fill(1);
  const rejected=new Uint8Array(total);
  for(let k=0;k<total;k++){
    if(classes[k]!==1||seen[k])continue;
    const queue=[k];seen[k]=1;
    let minX=cols,minY=rows,maxX=0,maxY=0,perimeter=0,skyEdges=0,otherEdges=0,sides=0;
    for(let j=0;j<queue.length;j++){
      const i=queue[j],x=i%cols,y=Math.floor(i/cols);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      const neighbors=[[x-1,y],[x+1,y],[x,y-1],[x,y+1]];
      for(let d=0;d<4;d++){
        const [nx,ny]=neighbors[d];
        if(nx<0||nx>=cols||ny<0||ny>=rows)continue;
        const p=ny*cols+nx;
        if(classes[p]===1){if(!seen[p]){seen[p]=1;queue.push(p);}}else{perimeter++;if(classes[p]===2&&skyConnected[p]){skyEdges++;sides|=1<<d;}else otherEdges++;}
      }
    }
    const size=queue.length,rectangularity=size/((maxX-minX+1)*(maxY-minY+1)),touchesBottom=maxY===rows-1;
    const skySides=[1,2,4,8].filter(n=>sides&n).length;
    // Auto rejects ambiguous areas and straight-edged, bottom-connected structures.
    const horizontal=new Map(),vertical=new Map();
    for(const i of queue){const x=i%cols,y=Math.floor(i/cols);
      if(y===0||classes[i-cols]!==1)horizontal.set(y,(horizontal.get(y)||0)+1);
      if(x===0||classes[i-1]!==1)vertical.set(x,(vertical.get(x)||0)+1);
    }
    const straightH=Math.max(0,...horizontal.values())/Math.max(1,maxX-minX+1),straightV=Math.max(0,...vertical.values())/Math.max(1,maxY-minY+1);
    const hardGeometry=rectangularity>.72&&straightH>.72&&straightV>.72;
    const likelyStructure=(rectangularity>.84&&size<total*.70&&(touchesBottom||size>total*.025))||(mode==='strict'&&(touchesBottom||hardGeometry||!queue.some(i=>skyConnected[i])));
    const surrounded=skyEdges>=4&&skyEdges/Math.max(1,perimeter)>=.38&&skySides>=2;
    const broadOvercast=overcast&&(size>=total*.06),nightRegion=night&&size>=total*.006&&!likelyStructure&&!hardGeometry;
    if(size<Math.max(3,Math.floor(total*.002))||(!broadOvercast&&!nightRegion&&(!surrounded||likelyStructure))){if(mode==='strict')for(const i of queue)rejected[i]=1;continue;}
    for(const i of queue)accepted[i]=1;
  }
  let cover=0,bright=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;const cell=Math.floor(y/step)*cols+Math.floor(x/step);
    if(mode==='strict'&&(rejected[cell]||!skyConnected[cell]))candidate[i]=0;
    if(candidate[i]&&accepted[cell]){cloud[i]=1;cover++;bright+=g[i];}
  }
  return {mode,gray:g,mask:cloud,candidate,blue,coverage:100*cover/g.length,brightness:cover?bright/cover:null,skyEvidence:blueFraction,validSky:true,reason:night?'Night sky · illuminated cloud-like regions':overcast?'Manual overcast sky mode':cover?'Sky-supported cloud regions':'Sky detected; no confirmed cloud regions'};
}
// Keep short-lived regional segmentation evidence, but NEVER carry it onto a currently blue pixel.
// A core pixel must be surrounded by cloud-like color to avoid flicker at cloud edges.
export function stabilizeMask(frame,history,w,h){
  const next=new Uint8Array(w*h),stable=new Uint8Array(w*h),core=new Uint8Array(w*h);let cover=0,bright=0;
  const briefSkyContext=frame.validSky||(frame.mode!=='strict'&&(frame.skyEvidence||0)>=.01&&history?.some(v=>v>0));
  if(briefSkyContext){
    for(let i=0;i<stable.length;i++){
      if(!frame.candidate[i]||frame.blue[i])continue;
      next[i]=frame.mask[i]?12:Math.max(0,(history?.[i]||0)-1);
      if(next[i]){stable[i]=1;cover++;bright+=frame.gray[i];}
    }
    if(frame.overcastAuto){
      const stride=w+1,integral=new Uint32Array((w+1)*(h+1));
      for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){row+=stable[y*w+x];integral[(y+1)*stride+x+1]=integral[y*stride+x+1]+row;}}
      for(let y=5;y<h-5;y++)for(let x=5;x<w-5;x++){const sum=integral[(y+6)*stride+x+6]-integral[(y-5)*stride+x+6]-integral[(y+6)*stride+x-5]+integral[(y-5)*stride+x-5];if(sum>=115&&stable[y*w+x])core[y*w+x]=1;}
    }else
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const i=y*w+x;if(!stable[i])continue;let support=0,blueHits=0;
      for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){const a=i+j*w+k;support+=stable[a];blueHits+=frame.blue[a];}
      if(support>=(frame.mode==='night'?7:8)&&blueHits===0)core[i]=1;
    }
  }
  return {...frame,mask:stable,core,history:next,validSky:briefSkyContext,reason:frame.validSky?frame.reason:briefSkyContext?'Temporarily retaining cloud context':frame.reason,coverage:briefSkyContext?100*cover/(w*h):null,brightness:cover?bright/cover:null};
}
// Coarse connected components of cloud-like pixels. These regions are not validated cloud identities.
export function cloudRegions(frame,w,h){
  const step=5,cols=Math.floor(w/step),rows=Math.floor(h/step),cells=new Uint8Array(cols*rows),seen=new Uint8Array(cols*rows);
  for(let cy=0;cy<rows;cy++)for(let cx=0;cx<cols;cx++){let n=0;for(let j=0;j<step;j++)for(let i=0;i<step;i++)n+=frame.mask[(cy*step+j)*w+cx*step+i];if(n>=16)cells[cy*cols+cx]=1;}
  const regions=[];
  for(let k=0;k<cells.length;k++){
    if(!cells[k]||seen[k])continue;
    let q=[k],idx=0,minX=cols,minY=rows,maxX=0,maxY=0,sum=0;
    seen[k]=1;
    while(idx<q.length){const a=q[idx++],y=Math.floor(a/cols),x=a%cols;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);sum+=frame.gray[(y*step+2)*w+x*step+2];
      for(const [nx,ny] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]])if(nx>=0&&nx<cols&&ny>=0&&ny<rows){let z=ny*cols+nx;if(cells[z]&&!seen[z]){seen[z]=1;q.push(z);}}
    }
    if(q.length<Math.max(8,cols*rows*.018))continue;
    const brightness=sum/q.length;regions.push({x:minX*step,y:minY*step,w:(maxX-minX+1)*step,h:(maxY-minY+1)*step,area:q.length/(cols*rows),brightness,appearance:brightness<120?'Darker':brightness<180?'Mixed':'Bright'});
  }
  return regions.sort((a,b)=>b.area-a.area).slice(0,6);
}
function feature(g,w,x,y){
  let a=0,b=0,c=0;
  for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){const k=(y+j)*w+x+i,dx=g[k+1]-g[k-1],dy=g[k+w]-g[k-w];a+=dx*dx;b+=dy*dy;c+=dx*dy;}
  return (a+b-Math.sqrt((a-b)**2+4*c*c))/2;
}
function seeds(frame,w,h,points,limit){
  const result=[...points];const cell=3;let candidates=[];
  for(let y=9;y<h-9;y+=cell)for(let x=9;x<w-9;x+=cell){
    let best=null,score=frame.overcastAuto?5:frame.mode==='night'?10:8;
    for(let j=0;j<cell&&y+j<h-9;j+=2)for(let i=0;i<cell&&x+i<w-9;i+=2){
      const xx=x+i,yy=y+j,k=yy*w+xx;
      if(!(frame.core||frame.mask)[k])continue;
      const s=feature(frame.gray,w,xx,yy);if(s>score){score=s;best={x:xx,y:yy,trail:[],age:0};}
    }
    if(best)candidates.push({score,p:best});
  }
  candidates.sort((a,b)=>b.score-a.score);
  if(frame.overcastAuto){
    const tiles=new Map(),tile=Math.max(16,Math.floor(Math.min(w,h)/7));
    for(const c of candidates){const id=Math.floor(c.p.x/tile)+':'+Math.floor(c.p.y/tile),rank=tiles.get(id)||0;c.rank=rank;tiles.set(id,rank+1);}
    candidates.sort((a,b)=>a.rank-b.rank||b.score-a.score);
  }
  for(const {p} of candidates){if(result.length>=limit)break;if(!result.some(q=>(q.x-p.x)**2+(q.y-p.y)**2<7))result.push(p);}
  return result;
}
// A wider normalized patch is less sensitive to tiny noisy textures and exposure changes.
function patchAt(g,w,x,y){const values=[];for(let j=-4;j<=4;j+=2)for(let i=-4;i<=4;i+=2)values.push(g[(y+j)*w+x+i]);return values;}
function meanPatch(p){let n=0;for(const x of p)n+=x;return n/p.length;}
function patchCost(p,mean,b,w,x,y){
  let sum=0,k=0;for(let j=-4;j<=4;j+=2)for(let i=-4;i<=4;i+=2)sum+=b[(y+j)*w+x+i];
  const offset=mean-sum/25;let d=0;
  for(let j=-4;j<=4;j+=2)for(let i=-4;i<=4;i+=2)d+=Math.abs(p[k++]-b[(y+j)*w+x+i]-offset);
  return d/25+Math.abs(offset)*.09;
}
function searchPatch(p,gray,core,w,h,cx,cy,radius,maxCost=18){
  if(!p||!Number.isFinite(cx)||!Number.isFinite(cy))return null;
  cx=Math.round(cx);cy=Math.round(cy);const mean=meanPatch(p);let best=Infinity,bx=cx,by=cy;
  const visit=(x,y)=>{if(x<5||y<5||x>=w-5||y>=h-5||(core&&!core[y*w+x]))return;const cost=patchCost(p,mean,gray,w,x,y)+.075*Math.hypot(x-cx,y-cy);if(cost<best){best=cost;bx=x;by=y;}};
  visit(cx,cy);
  // Coarse pass then local refinement: wider search without excessive CPU.
  for(let dy=-radius;dy<=radius;dy+=2)for(let dx=-radius;dx<=radius;dx+=2)visit(cx+dx,cy+dy);
  const sx=bx,sy=by;
  for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++)visit(sx+i,sy+j);
  return best<=maxCost?{x:bx,y:by,cost:best}:null;
}
function match(a,b,core,w,h,x,y,dx=0,dy=0,radius=8){
  if(x<5||y<5||x>=w-5||y>=h-5)return null;
  return searchPatch(patchAt(a,w,x,y),b,core,w,h,x+dx,y+dy,radius,18);
}
export function summarize(vectors,dt){
  if(vectors.length<8||dt<=0)return null;
  const dx=median(vectors.map(v=>v.dx)),dy=median(vectors.map(v=>v.dy)),spread=median(vectors.map(v=>Math.hypot(v.dx-dx,v.dy-dy)));
  const tolerance=Math.max(1.4,Math.hypot(dx,dy)*.65),inliers=vectors.filter(v=>Math.hypot(v.dx-dx,v.dy-dy)<=tolerance);
  const x=median(inliers.map(v=>v.x)),y=median(inliers.map(v=>v.y));
  return {dx,dy,x,y,speed:Math.hypot(dx,dy)/dt,dt,agreement:inliers.length/vectors.length,spread,count:vectors.length};
}
function templateMatch(p,frame,w,h,dx,dy,radius){
  if(!p.patch)return null;
  return searchPatch(p.patch,frame.gray,frame.core,w,h,p.x+dx,p.y+dy,radius,13);
}
function maskChange(reference,frame,w,h,dx,dy){
  if(!reference)return 0;let union=0,different=0;
  dx=Math.round(dx);dy=Math.round(dy);
  for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
    const rx=x-dx,ry=y-dy;const a=rx>=0&&rx<w&&ry>=0&&ry<h?reference[ry*w+rx]:0,b=frame.mask[y*w+x];
    if(a||b){union++;if(a!==b)different++;}
  }
  return union?different/union:0;
}
export class SkyTracker{
  constructor(w=320,h=180,limit=MAX_POINTS){this.w=w;this.h=h;this.limit=limit;this.mode='strict';this.reset();}
  setMode(mode){this.mode=['overcast','night'].includes(mode)?mode:'strict';this.reset();}
  reset(){this.prev=null;this.points=[];this.tracks=[];this.time=0;this.frames=0;this.lockTime=null;this.reference=null;this.driftX=0;this.driftY=0;this.changeSince=null;this.generation=0;this.nextID=this.nextID??1;this.maskHistory=null;this.velocity={x:0,y:0};this.lastRefill=0;this.regionHistory=[];this.regionID=this.regionID??1;this.nightFrames=0;this.lastOvercast=null;this.lastOvercastTime=0;}
  lock(frame,time,keep=[]){
    const all=seeds(frame,this.w,this.h,keep,this.limit);
    this.tracks=all.map(p=>p.id?p:{...p,id:this.nextID++,lastSeen:time,patch:patchAt(frame.gray,this.w,p.x,p.y),active:true,held:false,visible:true});
    this.points=this.tracks.filter(p=>p.visible);
    this.lockTime=time;this.reference=frame.mask.slice();this.driftX=0;this.driftY=0;this.changeSince=null;this.generation++;
  }
  update(rgba,time,geometry=null,originalRGBA=null){
    const w=this.w,h=this.h,raw=analyzeFrame(originalRGBA||rgba,w,h,this.mode,!geometry?.changed&&time-this.lastOvercastTime<6000?this.lastOvercast:null);
    if(geometry?.changed){this.lastOvercast=null;this.lastOvercastTime=0;}
    if(raw.overcastAuto){this.lastOvercast=raw.mask.slice();this.lastOvercastTime=time;}
    // Segment original color, not amplified/contrast-shifted pixels; match features on enhanced intensity.
    if(raw.overcastAuto){raw.gray=cloudTexture(raw.gray,raw.mask,w,h);}else if(originalRGBA){for(let i=0;i<raw.gray.length;i++)raw.gray[i]=.299*rgba[i*4]+.587*rgba[i*4+1]+.114*rgba[i*4+2];}
    if(this.mode==='night'){this.nightFrames=raw.validSky&&!geometry?.suppressMotion?this.nightFrames+1:0;if(this.nightFrames<2){raw.validSky=false;raw.mask.fill(0);raw.candidate.fill(0);raw.reason='Night cloud signal stabilizing';}}
    const frame=stabilizeMask(raw,this.maskHistory,w,h);this.maskHistory=frame.history;
    let vectors=[];const dt=(time-this.time)/1000,used=new Set();
    const eligible=(x,y)=>x>=5&&x<w-5&&y>=5&&y<h-5&&frame.core[y*w+x]&&!frame.blue[y*w+x]&&!used.has(y*w+x);
    // Predict only a small local step from CONSISTENT measured motion. Held points never inform it.
    const px=dt>0&&dt<2.5?Math.round(clamp(this.velocity.x*dt,-5,5)):0;
    const py=dt>0&&dt<2.5?Math.round(clamp(this.velocity.y*dt,-5,5)):0;
    if(this.prev&&dt>0&&dt<ID_MEMORY_MS/1000&&this.tracks.length){
      for(const p of this.tracks){
        let q=null,wasActive=p.active,verifiedFlow=false;
        const expected=geometry?.project?.(p.x,p.y)||{x:p.x,y:p.y};
        const gx=expected.x-p.x,gy=expected.y-p.y;
        const ex=Math.round(expected.x),ey=Math.round(expected.y);
        if(wasActive&&frame.validSky&&dt<2.5){
          q=match(this.prev.gray,frame.gray,frame.core,w,h,p.x,p.y,gx+px,gy+py,8);
          if(q){
            const rev=match(frame.gray,this.prev.gray,this.prev.core,w,h,q.x,q.y,-gx-px,-gy-py,8);
            if(!rev||Math.hypot(rev.x-p.x,rev.y-p.y)>2.5||!eligible(q.x,q.y)||Math.hypot(q.x-ex,q.y-ey)>12)q=null;else verifiedFlow=true;
          }
        }
        // Reacquire the very same feature template, not a random replacement dot.
        if(!q&&frame.validSky&&time-p.lastSeen<=ID_MEMORY_MS){q=templateMatch(p,frame,w,h,gx+px,gy+py,wasActive?7:10);if(q&&(!eligible(q.x,q.y)||Math.hypot(q.x-ex,q.y-ey)>10||(wasActive&&q.cost>9)||(time-p.lastSeen>30000&&(q.cost>5||feature(frame.gray,w,q.x,q.y)<9))))q=null;}
        if(q&&feature(frame.gray,w,q.x,q.y)<(frame.overcastAuto?4:6))q=null;
        if(q){
          const dx=q.x-expected.x,dy=q.y-expected.y;
          if(verifiedFlow&&wasActive&&p.age>=1&&!geometry?.suppressMotion)vectors.push({dx,dy,x:q.x,y:q.y});
          p.trail=wasActive&&!geometry?.changed?[...p.trail,{x:p.x,y:p.y}].slice(-18):[];
          p.x=q.x;p.y=q.y;p.age++;p.active=true;p.held=false;p.visible=true;p.lastSeen=time;
          const fresh=patchAt(frame.gray,w,q.x,q.y);p.patch=p.patch?p.patch.map((v,i)=>.35*v+.65*fresh[i]):fresh;
          used.add(q.y*w+q.x);
        }else{
          // Do not blink off at every failed patch match. Hold the same identity as an explicitly
          // unconfirmed point while current cloud evidence still exists at its last supported position.
          p.active=false;p.held=false;p.visible=false;
          let hx=ex,hy=ey;
          if(!geometry?.changed&&!eligible(hx,hy)&&eligible(p.x+px,p.y+py)){hx=p.x+px;hy=p.y+py;}
          if(time-p.lastSeen<=SUPPORTED_HOLD_MS&&eligible(hx,hy)){
            p.x=hx;p.y=hy;p.visible=true;p.held=true;used.add(hy*w+hx);
          }
        }
      }
    }else if(this.prev&&this.tracks.length){
      for(const p of this.tracks){p.active=false;p.held=Boolean(time-p.lastSeen<=SUPPORTED_HOLD_MS&&eligible(p.x,p.y));p.visible=p.held;if(p.visible)used.add(p.y*w+p.x);}
    }
    const motion=summarize(vectors,dt);
    if(motion&&motion.agreement>=.6){this.driftX+=motion.dx;this.driftY+=motion.dy;this.velocity.x=.65*this.velocity.x+.35*motion.dx/dt;this.velocity.y=.65*this.velocity.y+.35*motion.dy/dt;}
    else{this.velocity.x*=.8;this.velocity.y*=.8;}
    this.points=this.tracks.filter(p=>p.visible);
    const changed=maskChange(this.reference,frame,w,h,this.driftX,this.driftY);
    const retention=this.tracks.length?this.points.length/this.tracks.length:0;
    if(frame.validSky&&frame.coverage>0){
      if(this.generation===0&&frame.core.some(Boolean)){this.lock(frame,time);}
      else if(this.tracks.length===0&&time-this.lockTime>5000&&frame.core.some(Boolean)){this.lock(frame,time);}
      // The scene must really change and a substantial fraction of the existing dots must be unsupported.
      // Held cloud-supported dots remain part of the current identity cohort.
      else if(time-this.lastRefill>(retention<.5?1500:5000)&&!geometry?.changed){
        this.lastRefill=time;
        const retained=this.tracks.filter(p=>time-p.lastSeen<=ID_MEMORY_MS&&(p.visible||time-p.lastSeen<=15000));
        const fresh=seeds(frame,w,h,retained,this.limit);
        this.tracks=fresh.map(p=>p.id?p:{...p,id:this.nextID++,lastSeen:time,patch:patchAt(frame.gray,w,p.x,p.y),active:true,held:false,visible:true});
        this.points=this.tracks.filter(p=>p.visible);
      }else this.changeSince=null;
    }else this.changeSince=null;
    this.frames++;this.prev=frame;this.time=time;
    const heldCount=this.points.filter(p=>p.held).length,activeCount=this.points.length-heldCount;
    const regions=cloudRegions(frame,w,h),usedRegions=new Set(),before=this.regionHistory;
    for(const r of regions){const cx=r.x+r.w/2,cy=r.y+r.h/2;const overlap=q=>Math.max(0,Math.min(r.x+r.w,q.x+q.w)-Math.max(r.x,q.x))*Math.max(0,Math.min(r.y+r.h,q.y+q.h)-Math.max(r.y,q.y));
      const candidates=before.filter(q=>Math.min(r.area,q.area)/Math.max(r.area,q.area)>.2&&Math.hypot(cx-q.x-q.w/2,cy-q.y-q.h/2)<Math.max(16,Math.min(50,r.w/2))).sort((a,b)=>overlap(b)-overlap(a));
      const q=candidates.find(q=>!usedRegions.has(q.id));if(q)usedRegions.add(q.id);r.id=q?.id??this.regionID++;r.development=q?(candidates.filter(q=>overlap(q)>0).length>1?'Possible merged regions':r.area>q.area*1.25?'Expanding':r.area<q.area*.75?'Contracting':'Similar coverage'):candidates.length?'Possible fragmentation':'Newly resolved region';
    }
    const lostRegions=before.filter(q=>!usedRegions.has(q.id)).length;this.regionHistory=regions;

    return {points:this.points,matched:vectors.length,coverage:frame.coverage,brightness:frame.brightness,mask:frame.mask,core:frame.core,blue:frame.blue,skyEvidence:frame.skyEvidence,validSky:frame.validSky,reason:frame.reason,regions,lostRegions,motion,lockedCount:this.tracks.length,generation:this.generation,lockAge:this.lockTime===null?0:(time-this.lockTime)/1000,changed,retention,heldCount,activeCount};
  }
}
