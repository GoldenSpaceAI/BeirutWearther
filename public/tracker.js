export const MAX_POINTS=400;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function median(a){if(!a.length)return null;const b=[...a].sort((x,y)=>x-y),i=b.length>>1;return b.length%2?b[i]:(b[i-1]+b[i])/2;}
export function analyzeFrame(image,w,h){
  const g=new Uint8Array(w*h),cloud=new Uint8Array(w*h);let cover=0,bright=0,usable=0;
  for(let i=0;i<g.length;i++){
    const r=image[i*4],gg=image[i*4+1],b=image[i*4+2],max=Math.max(r,gg,b),min=Math.min(r,gg,b),l=.299*r+.587*gg+.114*b;
    g[i]=l; if(l>38)usable++;
    // Deliberately only a daylight cloud-like pixel heuristic, not cloud segmentation AI.
    const neutral=(max-min)/Math.max(max,1)<.27;
    if(l>62&&neutral&&!(r>gg*1.25&&r>b*1.25)){cloud[i]=1;cover++;bright+=l;}
  }
  return {gray:g,mask:cloud,coverage:usable/g.length>.55?100*cover/g.length:null,brightness:cover?bright/cover:null};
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
  const result=[...points];const cell=8;let candidates=[];
  for(let y=9;y<h-9;y+=cell)for(let x=9;x<w-9;x+=cell){
    let best=null,score=45;
    for(let j=0;j<cell&&y+j<h-9;j+=2)for(let i=0;i<cell&&x+i<w-9;i+=2){
      const xx=x+i,yy=y+j,k=yy*w+xx;
      if(!frame.mask[k]&&!frame.mask[k-3]&&!frame.mask[k+3])continue;
      const s=feature(frame.gray,w,xx,yy);if(s>score){score=s;best={x:xx,y:yy,trail:[],age:0};}
    }
    if(best)candidates.push({score,p:best});
  }
  candidates.sort((a,b)=>b.score-a.score);
  for(const {p} of candidates){if(result.length>=limit)break;if(!result.some(q=>(q.x-p.x)**2+(q.y-p.y)**2<45))result.push(p);}
  return result;
}
function error(a,b,w,x,y,u,v){
  let diff=0,meanA=0,meanB=0;
  for(let j=-3;j<=3;j+=2)for(let i=-3;i<=3;i+=2){meanA+=a[(y+j)*w+x+i];meanB+=b[(v+j)*w+u+i];}
  const offset=(meanA-meanB)/16;
  for(let j=-3;j<=3;j+=2)for(let i=-3;i<=3;i+=2)diff+=Math.abs(a[(y+j)*w+x+i]-b[(v+j)*w+u+i]-offset);
  return diff/16+Math.abs(offset)*.12;
}
function match(a,b,w,h,x,y,radius){
  const cx=Math.round(x),cy=Math.round(y);let best=Infinity,bx=cx,by=cy;
  if(cx<4||cy<4||cx>=w-4||cy>=h-4)return null;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
    const u=cx+dx,v=cy+dy;if(u<4||v<4||u>=w-4||v>=h-4)continue;
    const cost=error(a,b,w,cx,cy,u,v)+.025*Math.hypot(dx,dy);if(cost<best){best=cost;bx=u;by=v;}
  }
  if(best>16)return null;
  return {x:bx,y:by,cost:best};
}
export function summarize(vectors,dt){
  if(vectors.length<8||dt<=0)return null;
  const dx=median(vectors.map(v=>v.dx)),dy=median(vectors.map(v=>v.dy)),spread=median(vectors.map(v=>Math.hypot(v.dx-dx,v.dy-dy)));
  const tolerance=Math.max(1.4,Math.hypot(dx,dy)*.65),inliers=vectors.filter(v=>Math.hypot(v.dx-dx,v.dy-dy)<=tolerance);
  const x=median(inliers.map(v=>v.x)),y=median(inliers.map(v=>v.y));
  return {dx,dy,x,y,speed:Math.hypot(dx,dy)/dt,dt,agreement:inliers.length/vectors.length,spread,count:vectors.length};
}
export class SkyTracker{
  constructor(w=320,h=180,limit=MAX_POINTS){this.w=w;this.h=h;this.limit=limit;this.reset();}
  reset(){this.prev=null;this.points=[];this.time=0;this.frames=0;}
  update(rgba,time){
    const w=this.w,h=this.h,frame=analyzeFrame(rgba,w,h);let vectors=[],next=[];
    const dt=(time-this.time)/1000;
    if(this.prev&&dt>0&&dt<2.5){
      for(const p of this.points){
        const q=match(this.prev.gray,frame.gray,w,h,p.x,p.y,5);if(!q)continue;
        const rev=match(frame.gray,this.prev.gray,w,h,q.x,q.y,5);if(!rev||Math.hypot(rev.x-p.x,rev.y-p.y)>1.5)continue;
        const k=q.y*w+q.x;if(!frame.mask[k]&&!frame.mask[k-3]&&!frame.mask[k+3])continue;
        if(Math.hypot(q.x-p.x,q.y-p.y)>=7)continue;
        const trail=[...p.trail,{x:p.x,y:p.y}].slice(-10);
        next.push({x:q.x,y:q.y,age:p.age+1,trail});
        if(p.age>=1)vectors.push({dx:q.x-p.x,dy:q.y-p.y,x:q.x,y:q.y});
      }
    }
    this.frames++;this.points=seeds(frame,w,h,next,this.limit);this.prev=frame;this.time=time;
    return {points:this.points,matched:vectors.length,coverage:frame.coverage,brightness:frame.brightness,mask:frame.mask,regions:cloudRegions(frame,w,h),motion:summarize(vectors,dt)};
  }
}
