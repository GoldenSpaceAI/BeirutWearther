import {median} from './tracker.js';
import {angularPoint,deltaAngle} from './observation.js';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function satelliteMask(rgba){const n=rgba.length/4,m=new Uint8Array(n);for(let i=0;i<n;i++){const j=i*4;m[i]=rgba[j+3]>245&&rgba[j]>247&&rgba[j+1]>247&&rgba[j+2]>247?1:0;}return m;}
export function satFrame(ir,mask,w,h){
 const gray=new Uint8Array(w*h),cloud=satelliteMask(mask),core=new Uint8Array(w*h);let cover=0;
 for(let i=0;i<gray.length;i++){gray[i]=ir[i*4];if(ir[i*4+3]<240)cloud[i]=0;cover+=cloud[i];}
 for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){const i=y*w+x;core[i]=cloud[i]&&cloud[i-1]&&cloud[i+1]&&cloud[i-w]&&cloud[i+w]?1:0;}
 return {gray,mask:cloud,core,coverage:100*cover/(w*h)};
}
function template(g,w,x,y){const a=[];for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++)a.push(g[(y+j)*w+x+i]);const m=a.reduce((s,v)=>s+v,0)/a.length;const v=a.map(x=>x-m),std=Math.hypot(...v);return {v,std};}
function corr(a,b){if(a.std<18||b.std<18)return -1;let d=0;for(let i=0;i<a.v.length;i++)d+=a.v[i]*b.v[i];return d/(a.std*b.std);}
function search(p,frame,w,h,cx,cy,r){
 let best=null,alternatives=[];const a=p.patch;
 // Sparse search followed by local refinement. Candidate patch must be a cloud-mask pixel.
 const visit=(x,y)=>{if(x<4||y<4||x>=w-4||y>=h-4||!frame.core[y*w+x])return;const score=corr(a,template(frame.gray,w,x,y));if(score<.78)return;const q={x,y,score};alternatives.push(q);if(!best||score>best.score)best=q;};
 const step=r>12?3:r>6?2:1,seen=new Set();const once=(x,y)=>{const k=y*w+x;if(seen.has(k))return;seen.add(k);visit(x,y);};
 for(let dy=-r;dy<=r;dy+=step)for(let dx=-r;dx<=r;dx+=step)once(Math.round(cx+dx),Math.round(cy+dy));
 once(Math.round(cx),Math.round(cy));if(!best)return null;
 const x=best.x,y=best.y;for(let dy=-step;dy<=step;dy++)for(let dx=-step;dx<=step;dx++)once(x+dx,y+dy);
 const second=alternatives.filter(q=>Math.hypot(q.x-best.x,q.y-best.y)>3).reduce((s,q)=>Math.max(s,q.score),-1);
 return best.score>=.84&&best.score-second>=.035?best:null;
}
export function pixelGeo(x,y,w,h,bbox){return {lon:bbox[0]+(x+.5)/w*(bbox[2]-bbox[0]),lat:bbox[3]-(y+.5)/h*(bbox[3]-bbox[1])};}
export function displacement(a,b,dt){if(dt<=0)return null;const east=(b.lon-a.lon)*111195*Math.cos((a.lat+b.lat)/2*Math.PI/180),north=(b.lat-a.lat)*111195;return {east,north,speed:Math.hypot(east,north)/dt*3.6,bearing:(Math.atan2(east,north)*180/Math.PI+360)%360};}
function regions(mask,w,h){const seen=new Uint8Array(mask.length),out=[];for(let i=0;i<mask.length;i++){if(!mask[i]||seen[i])continue;let q=[i],x0=w,y0=h,x1=0,y1=0,sx=0,sy=0;seen[i]=1;for(let j=0;j<q.length;j++){let p=q[j],x=p%w,y=Math.floor(p/w);x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);sx+=x;sy+=y;for(const z of [x>0?p-1:-1,x<w-1?p+1:-1,y>0?p-w:-1,y<h-1?p+w:-1])if(z>=0&&mask[z]&&!seen[z]){seen[z]=1;q.push(z);}}if(q.length>=12)out.push({x:x0,y:y0,w:x1-x0+1,h:y1-y0+1,cx:sx/q.length,cy:sy/q.length,area:q.length/(w*h),count:q.length,samples:q.filter((_,i)=>i%Math.max(1,Math.floor(q.length/96))===0).slice(0,100).map(p=>({x:p%w,y:Math.floor(p/w)}))});}return out.sort((a,b)=>b.count-a.count).slice(0,20);}
export function consensus(vectors,dt,pixelKm){
 if(!dt||vectors.length<5)return null;const east=median(vectors.map(v=>v.east)),north=median(vectors.map(v=>v.north)),tolerance=Math.max(pixelKm*2000,Math.hypot(east,north)*.45),inliers=vectors.filter(v=>Math.hypot(v.east-east,v.north-north)<=tolerance);
 if(inliers.length<5||inliers.length/vectors.length<.55)return null;
 const e=median(inliers.map(v=>v.east)),n=median(inliers.map(v=>v.north)),spread=median(inliers.map(v=>Math.hypot(v.east-e,v.north-n)));
 return {east:e,north:n,speed:Math.hypot(e,n)/dt*3.6,bearing:(Math.atan2(e,n)*180/Math.PI+360)%360,spreadKm:spread/1000,agreement:inliers.length/vectors.length,count:inliers.length};
}
export class SatelliteTracker{
 constructor(w,h,bbox,limit=400){Object.assign(this,{w,h,bbox,limit,time:null,frame:null,points:[],next:1,regionNext:1,regions:[]});}
 update(ir,mask,time){
  if(!Number.isFinite(time)||this.time!==null&&time<=this.time)return null;
  const {w,h,bbox}=this,frame=satFrame(ir,mask,w,h),dt=this.time===null?null:(time-this.time)/1000,kept=[],vectors=[],used=new Set();
  const spacing=Math.max(3,Math.floor(Math.min(w,h)/42));
  if(this.frame&&dt>0&&dt<=4*3600){
   const kmPerPixel=111.195*Math.min((bbox[2]-bbox[0])/w*Math.cos((bbox[1]+bbox[3])/2*Math.PI/180),(bbox[3]-bbox[1])/h),radius=clamp(Math.ceil(140*dt/3600/kmPerPixel),3,44);
   for(const p of this.points){
    const q=search(p,frame,w,h,p.x,p.y,radius);if(!q||used.has(q.y*w+q.x))continue;
    const rev=search({patch:template(frame.gray,w,q.x,q.y)},this.frame,w,h,p.x,p.y,Math.min(radius,8));
    if(!rev||Math.hypot(rev.x-p.x,rev.y-p.y)>2)continue;
    const motion=displacement(pixelGeo(p.x,p.y,w,h,bbox),pixelGeo(q.x,q.y,w,h,bbox),dt);if(!motion||motion.speed>180)continue;
    kept.push({...q,id:p.id,patch:template(frame.gray,w,q.x,q.y),trail:[...p.trail,{x:p.x,y:p.y}].slice(-8),motion,age:p.age+1});vectors.push(motion);used.add(q.y*w+q.x);
   }
  }
  const matches=kept.length,oldCount=this.points.length,candidates=[];
  for(let y=5;y<h-5;y+=spacing)for(let x=5;x<w-5;x+=spacing){if(!frame.core[y*w+x])continue;const patch=template(frame.gray,w,x,y);if(patch.std>=27)candidates.push({x,y,patch});}
  candidates.sort((a,b)=>b.patch.std-a.patch.std);
  for(const p of candidates){if(kept.length>=this.limit)break;if(kept.some(q=>Math.hypot(p.x-q.x,p.y-q.y)<spacing))continue;kept.push({...p,id:this.next++,trail:[],age:0,motion:null});}
  const comps=regions(frame.mask,w,h),oldRegions=this.regions,usedRegions=new Set();
  this.regions=comps.map(r=>{const candidates=oldRegions.filter(q=>!usedRegions.has(q.id)&&Math.hypot(q.cx-r.cx,q.cy-r.cy)<Math.max(8,Math.min(40,dt?dt/180:8))&&Math.min(q.count,r.count)/Math.max(q.count,r.count)>.25).sort((a,b)=>Math.hypot(a.cx-r.cx,a.cy-r.cy)-Math.hypot(b.cx-r.cx,b.cy-r.cy));const q=candidates[0];if(q)usedRegions.add(q.id);return {...r,id:q?.id??this.regionNext++,development:!q?'New / newly resolved region':r.count>q.count*1.25?'Expanding':r.count<q.count*.75?'Contracting':'Similar coverage'};});
  this.points=kept;this.frame=frame;this.time=time;
  const pixelKm=111.195*Math.min((bbox[2]-bbox[0])/w*Math.cos((bbox[1]+bbox[3])/2*Math.PI/180),(bbox[3]-bbox[1])/h),motion=consensus(vectors,dt,pixelKm);
  for(const r of this.regions){const tracks=kept.filter(p=>p.x>=r.x&&p.x<r.x+r.w&&p.y>=r.y&&p.y<r.y+r.h&&p.motion);r.matched=tracks.length;r.motion=consensus(tracks.map(p=>p.motion),dt,pixelKm);}
  return {time,dt,coverage:frame.coverage,points:kept.map(({patch,...p})=>p),regions:this.regions,lost:oldCount-matches,matched:matches,confidence:oldCount?Math.round(100*matches/oldCount):null,motion};
 }
}
// Angular intersection with plausible cloud heights, not point correspondence or a measured cloud range.
export function fusionCandidates({lat,lon,basis,fov,satellite,w,h,bbox,opticalConfidence,opticalVelocity=null,now=Date.now(),heightAt=null}){
 if(![lat,lon].every(Number.isFinite)||!basis?.absolute||!basis.forward||!fov||!satellite||!Number.isFinite(opticalConfidence)||opticalConfidence<=0)return {reason:'Requires reliable optical tracks, GPS, absolute orientation and calibrated FOV',candidates:[]};
 if(now-satellite.time>4*3600000||now<satellite.time-60000)return {reason:'Satellite observation too old or invalid',candidates:[]};
 const possible=[];for(const r of satellite.regions){
  let best=0,loc=null,d=null,dist=null,bearing=null,height=null;
  const samples=r.samples?.length?r.samples:[{x:r.cx,y:r.cy}];
  for(const sample of samples){
   const q=pixelGeo(sample.x,sample.y,w,h,bbox),offset=displacement({lat,lon},q,1),distance=Math.hypot(offset.east,offset.north),azimuth=offset.bearing;
   const candidateHeight=heightAt?.(Math.round(sample.x),Math.round(sample.y));
   const heights=Number.isFinite(candidateHeight)?[Math.max(350,candidateHeight-1200),candidateHeight,candidateHeight+1200]:[500,1500,3000,6000,10000,15000];
   for(const altitude of heights){const el=Math.atan2(altitude,Math.max(100,distance))*180/Math.PI,az=azimuth*Math.PI/180,e=el*Math.PI/180,ray=[Math.sin(az)*Math.cos(e),Math.cos(az)*Math.cos(e),Math.sin(e)];
    const proj=axis=>ray.reduce((s,v,i)=>s+v*axis[i],0),z=proj(basis.forward);if(z<=0)continue;const dx=Math.abs(Math.atan2(proj(basis.right),z)*180/Math.PI),dy=Math.abs(Math.atan2(proj(basis.up),z)*180/Math.PI);
    if(dx>fov.horizontal/2+6||dy>fov.vertical/2+6)continue;
    const evidence=(1-Math.max(dx/(fov.horizontal/2+6),dy/(fov.vertical/2+6))*.65)*(candidateHeight?1:.86);
    if(evidence>best){best=evidence;loc=q;d=offset;dist=distance;bearing=azimuth;height=candidateHeight??null;}
   }
  }
  if(best>0){
    let motionEvidence=null;
    // Compare regional displacement against recent continuous optical angular velocity using the approximate cloud-top height.
    // These are different views/heights and times, so never claim a physical identity from this comparison.
    if(height&&r.motion&&satellite.dt&&dist>500&&opticalVelocity&&now-opticalVelocity.time<15000){
      const seconds=20,e=d.east+r.motion.east/satellite.dt*seconds,n=d.north+r.motion.north/satellite.dt*seconds;
      const az2=(Math.atan2(e,n)*180/Math.PI+360)%360,el1=Math.atan2(height,dist)*180/Math.PI,el2=Math.atan2(height,Math.hypot(e,n))*180/Math.PI;
      const vx=deltaAngle(az2,bearing)*Math.cos(el1*Math.PI/180)/seconds,vy=(el2-el1)/seconds,den=Math.hypot(vx,vy)*Math.hypot(opticalVelocity.az,opticalVelocity.el);
      if(den>1e-8)motionEvidence=clamp((vx*opticalVelocity.az+vy*opticalVelocity.el)/den,-1,1);
    }
    const weight=motionEvidence===null?1:clamp(.85+.15*motionEvidence,.65,1);
    possible.push({...r,lat:loc.lat,lon:loc.lon,height:height??null,motionEvidence,score:Math.round(100*best*Math.min(.8,opticalConfidence/100)*Math.max(.15,1-(now-satellite.time)/14400000)*(height?1:.65)*weight)});
  }
 }
 return {reason:possible.length===0?'No supported angular overlap':possible.length>1?'Several possible cloud regions; identity unresolved':'One geometric candidate; correspondence unverified',candidates:possible.sort((a,b)=>b.score-a.score)};
}
