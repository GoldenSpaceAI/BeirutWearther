import {SatelliteTracker,fusionCandidates,pixelGeo} from './satellite-track.js';
import {heightPalette} from './height-palette.js';
import {direction} from './science.js';
import {localFusion} from './instrument.js';
const $=id=>document.getElementById(id),set=(id,v)=>{$(id).textContent=v;},fmt=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):'—';
const w=240,h=184,canvas=$('satCanvas'),ctx=canvas.getContext('2d');
const dataCanvas=document.createElement('canvas');dataCanvas.width=w;dataCanvas.height=h;const dc=dataCanvas.getContext('2d',{willReadFrequently:true});dc.imageSmoothingEnabled=false;
let meta=null,scanMeta=null,observation=null,images={},heightData=null,busy=false,poll=null,active=false,worker=null,workerRequest=null,fallback=null,remote=null,lastFusion=null,historySink=()=>{};
function date(time){return new Date(time).toISOString().replace('T',' ').slice(0,16)+' UTC';}
function image(src){return new Promise((resolve,reject)=>{const a=new Image();a.onload=()=>resolve(a);a.onerror=()=>reject(Error('Satellite image unavailable'));a.src=src;});}
async function retrieve(o,kind){return image('/api/satellite/image?kind='+encodeURIComponent(kind)+'&time='+encodeURIComponent(o.time));}
function pixels(img){dc.clearRect(0,0,w,h);dc.drawImage(img,0,0,w,h);return dc.getImageData(0,0,w,h).data;}
function analyze(ir,mask,time,bbox){
 if(!worker&&typeof Worker!=='undefined')try{worker=new Worker(new URL('./satellite-worker.js',import.meta.url),{type:'module'});worker.onmessage=e=>{const req=workerRequest;if(!req)return;workerRequest=null;clearTimeout(req.timer);e.data.error?req.reject(Error(e.data.error)):req.resolve(e.data.result);};worker.onerror=()=>{worker?.terminate();worker=null;const req=workerRequest;workerRequest=null;if(req){clearTimeout(req.timer);req.reject(Error('Satellite worker failed'));}};}catch{}
 if(!worker){fallback??=new SatelliteTracker(w,h,bbox);return Promise.resolve(fallback.update(ir,mask,time));}
 return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{worker?.terminate();worker=null;workerRequest=null;reject(Error('Satellite matching timed out'));},45000);workerRequest={resolve,reject,timer};worker.postMessage({ir:ir.buffer,mask:mask.buffer,time,w,h,bbox},[ir.buffer,mask.buffer]);});
}
function heightAt(x,y){if(!heightData||x<0||y<0||x>=w||y>=h)return null;const p=(y*w+x)*4;if(heightData[p+3]<245)return null;const c=[...heightData.slice(p,p+3)],exact=heightPalette[c.join(',')];if(Number.isFinite(exact))return exact;let best=Infinity,alt=null;for(const [k,v] of Object.entries(heightPalette)){const q=k.split(',').map(Number),d=Math.hypot(...q.map((v,i)=>v-c[i]));if(d<best){best=d;alt=v;}}return best<=6?alt:null;}
function calcFusion(){
 const a=remote??localFusion(),o=a.orientation,p=a.location,f=a.fov;
 if(!observation||!p||a.mode==='simulation'||a.mode==='demo'||a.mode==='idle'){lastFusion={reason:'Requires an actual camera observation and permitted GPS',candidates:[]};}
 else lastFusion=fusionCandidates({lat:p.lat,lon:p.lon,basis:o,fov:f,satellite:observation,w,h,bbox:scanMeta.bbox,opticalConfidence:a.confidence,opticalVelocity:a.angularVelocity,heightAt,now:Date.now()});
 set('fusionStatus',lastFusion.reason);
 const box=$('fusionCandidates');box.replaceChildren();for(const r of lastFusion.candidates.slice(0,5)){const line=document.createElement('div');line.textContent='Satellite region S'+r.id+' · geometric evidence '+r.score+'/100 · '+(r.height?'CTH display estimate ≈ '+r.height+' m':'height unavailable')+' · '+(r.motionEvidence===null?'motion agreement unavailable':r.motionEvidence>.5?'motion direction broadly consistent':r.motionEvidence<-.5?'motion direction inconsistent':'mixed motion direction');box.append(line);}
 return lastFusion;
}
function draw(){
 ctx.fillStyle='#0a1524';ctx.fillRect(0,0,canvas.width,canvas.height);if(!observation||!scanMeta)return;
 const kind=$('satProduct').value,img=images[kind];
 if(!img){ctx.fillStyle='#b9ccdf';ctx.font='16px system-ui';ctx.textAlign='center';ctx.fillText('This product is unavailable for this scan',canvas.width/2,canvas.height/2);return;}
 ctx.drawImage(img,0,0,canvas.width,canvas.height);const sx=canvas.width/w,sy=canvas.height/h;
 if($('satRegions').checked){ctx.strokeStyle='#7ed6ff';ctx.fillStyle='#e2f5ff';ctx.font='bold 11px system-ui';ctx.lineWidth=1;for(const r of observation.regions){ctx.strokeRect(r.x*sx,r.y*sy,r.w*sx,r.h*sy);ctx.fillText('S'+r.id,r.x*sx+3,r.y*sy+12);}}
 if($('satPoints').checked){for(const p of observation.points){ctx.fillStyle=p.age?'#6bffb5':'#ffd39a';ctx.strokeStyle='#69ffb5a0';if(p.trail.length){ctx.beginPath();for(const [i,q] of [...p.trail,p].entries()){if(i)ctx.lineTo(q.x*sx,q.y*sy);else ctx.moveTo(q.x*sx,q.y*sy);}ctx.stroke();}ctx.beginPath();ctx.arc(p.x*sx,p.y*sy,1.8,0,2*Math.PI);ctx.fill();}}
 const a=remote??localFusion(),p=a.location,o=a.orientation;
 if(p&&a.mode!=='simulation'&&a.mode!=='demo'&&a.mode!=='idle'){
  const b=scanMeta.bbox,x=(p.lon-b[0])/(b[2]-b[0])*canvas.width,y=(b[3]-p.lat)/(b[3]-b[1])*canvas.height;
  if(x>=0&&x<=canvas.width&&y>=0&&y<=canvas.height){ctx.fillStyle='#60dfff';ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();if(Number.isFinite(o?.azimuth)&&o.absolute&&a.fov){const start=(o.azimuth-a.fov.horizontal/2-90)*Math.PI/180,end=(o.azimuth+a.fov.horizontal/2-90)*Math.PI/180;ctx.fillStyle='#5ad8ff25';ctx.strokeStyle='#5ad8ff';ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(x,y);ctx.arc(x,y,Math.max(canvas.width,canvas.height),start,end);ctx.closePath();ctx.fill();ctx.stroke();ctx.setLineDash([]);}}
 }
 for(const r of lastFusion?.candidates||[]){ctx.strokeStyle='#ffd778';ctx.lineWidth=2;ctx.strokeRect(r.x*sx,r.y*sy,r.w*sx,r.h*sy);}
}
function render(){
 if(!scanMeta){set('satTimestamp','No genuine observation received');return;}
 const o=scanMeta,age=(Date.now()-Date.parse(o.time))/60000;set('satTimestamp',date(o.time)+' · '+fmt(age,0)+' min old');set('satProvider',meta.provider+' · '+meta.source);set('satResolution',o.width+' × '+o.height+' display pixels · '+meta.nativeResolution+' · 31–44°E, 29–39°N');
 set('satCoverage',observation?fmt(observation.coverage)+'%':'—');set('satTrackCount',observation?observation.matched+' matched / '+observation.points.length+' retained':'—');set('satConfidence',observation&&observation.confidence!==null?observation.confidence+'% retained matches':'Waiting for another scan');set('satMotion',observation?.motion?fmt(observation.motion.speed)+' km/h · '+direction(observation.motion.bearing)+' (regional pattern displacement)':'Unavailable');set('satInterval',observation?.dt?fmt(observation.dt/60,0)+' min between observations':'—');
 const profiles=$('satProfiles');profiles.replaceChildren();for(const r of observation?.regions.slice(0,6)||[]){const geo=pixelGeo(r.cx,r.cy,w,h,o.bbox),height=heightAt(Math.round(r.cx),Math.round(r.cy));const row=document.createElement('div');row.textContent='S'+r.id+' · '+fmt(r.area*100)+'% area · '+fmt(geo.lat,2)+'°N '+fmt(geo.lon,2)+'°E · '+r.development+' · '+(height?'CTH ≈ '+height+' m (legend)':'CTH unavailable')+' · '+(r.motion?fmt(r.motion.speed)+' km/h '+direction(r.motion.bearing)+' regional estimate':'motion unresolved');profiles.append(row);}
 calcFusion();draw();
}
async function loadScan(o,keepImages){
 const [ir,mask]=await Promise.all([retrieve(o,'infrared'),retrieve(o,'mask')]);
 const result=await analyze(pixels(ir),pixels(mask),Date.parse(o.time),o.bbox);
 if(keepImages){
  const nextImages={infrared:ir,mask};let nextHeight=null;
  await Promise.all(['visible','height'].filter(k=>o.products.includes(k)).map(async k=>{try{nextImages[k]=await retrieve(o,k);if(k==='height')nextHeight=pixels(nextImages[k]);}catch{}}));images=nextImages;heightData=nextHeight;
 }
 return result;
}
async function refresh(){
 if(busy||!active)return;busy=true;
 try{
  const r=await fetch('/api/satellite/status',{signal:AbortSignal.timeout(10000),cache:'no-store'});if(!r.ok)throw Error('Satellite server HTTP '+r.status);const next=await r.json();meta=next;
  set('satStatus',next.status==='available'?'Connected · genuine observation':next.status==='synchronizing'?'Synchronizing satellite observations':next.status==='unavailable'?'Provider interrupted · retaining last observation if available':'Waiting for satellite data');
  if(next.current&&(!observation||Date.parse(next.current.time)>observation.time)){
   if(!observation&&next.previous)try{await loadScan(next.previous,false);}catch{}
   const result=await loadScan(next.current,true);if(result){observation=result;scanMeta=next.current;historySink({type:'satellite',time:new Date(result.time).toISOString(),coverage:result.coverage,confidence:result.confidence,points:result.points,regions:result.regions,motion:result.motion,source:next.provider});}
  }
  render();
 }catch(e){set('satStatus','Satellite connection interrupted · '+e.message);if(observation)draw();}
 finally{busy=false;}
}
export function setSatelliteActive(value){active=value;if(value&&!poll){refresh();poll=setInterval(refresh,20000);}else if(!value&&poll){clearInterval(poll);poll=null;}}
export function setRemoteFusion(value){remote=value;if(active&&observation)render();}
export function satelliteSnapshot(){return observation?{time:observation.time,coverage:observation.coverage,matched:observation.matched,confidence:observation.confidence,motion:observation.motion,fusion:lastFusion}:null;}
export function setupSatellite(sink){historySink=sink;$('satRefresh').onclick=refresh;for(const id of ['satProduct','satPoints','satRegions'])$(id).onchange=draw;
 setInterval(()=>{if(active&&observation&&!busy){calcFusion();draw();set('satTimestamp',date(scanMeta.time)+' · '+fmt((Date.now()-Date.parse(scanMeta.time))/60000,0)+' min old');}},5000);
 window.addEventListener('pagehide',()=>{setSatelliteActive(false);worker?.terminate();});}
