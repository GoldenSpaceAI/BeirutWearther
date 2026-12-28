import {SatelliteTracker,fusionCandidates,pixelGeo,consensus} from './satellite-track.js';
import {heightPalette} from './height-palette.js';
import {direction} from './science.js';
import {localFusion} from './instrument.js';
import {areaKey,viewport,projectGeo,visibleStats,KM_PER_DEG} from './satellite-view.js';
const $=id=>document.getElementById(id),set=(id,v)=>{$(id).textContent=v;},fmt=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):'—';
const canvas=$('satCanvas'),ctx=canvas.getContext('2d'),CW=canvas.width,CH=canvas.height;
let w=240,h=184,meta=null,scanMeta=null,observation=null,images={},heightData=null,maskData=null,busy=false,poll=null,active=false,worker=null,workerRequest=null,fallback=null,remote=null,selectedLocation=null,lastFusion=null,historySink=()=>{},loadedArea=null;
const dataCanvas=document.createElement('canvas'),dc=dataCanvas.getContext('2d',{willReadFrequently:true});
function location(){const p=remote?.location;return p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)?{...p,name:'Accessory observation area',device:true}:selectedLocation;}
function desiredArea(){return $('satScale').value==='regional'?'regional':areaKey(location());}
function date(time){return new Date(time).toISOString().replace('T',' ').slice(0,16)+' UTC';}
function image(src){return new Promise((resolve,reject)=>{const a=new Image();a.onload=()=>resolve(a);a.onerror=()=>reject(Error('Satellite image unavailable'));a.src=src;});}
async function retrieve(o,kind,area){return image('/api/satellite/image?kind='+encodeURIComponent(kind)+'&time='+encodeURIComponent(o.time)+'&area='+encodeURIComponent(area));}
function pixels(img){dataCanvas.width=w;dataCanvas.height=h;dc.imageSmoothingEnabled=false;dc.drawImage(img,0,0,w,h);return dc.getImageData(0,0,w,h).data;}
function analyze(ir,mask,time,bbox){
 if(!worker&&typeof Worker!=='undefined')try{worker=new Worker(new URL('./satellite-worker.js',import.meta.url),{type:'module'});worker.onmessage=e=>{const req=workerRequest;if(!req)return;workerRequest=null;clearTimeout(req.timer);e.data.error?req.reject(Error(e.data.error)):req.resolve(e.data.result);};worker.onerror=()=>{worker?.terminate();worker=null;const req=workerRequest;workerRequest=null;if(req){clearTimeout(req.timer);req.reject(Error('Satellite worker failed'));}};}catch{}
 if(!worker){if(!fallback||fallback.w!==w||fallback.h!==h||fallback.bbox.join()!==bbox.join())fallback=new SatelliteTracker(w,h,bbox);return Promise.resolve(fallback.update(ir,mask,time));}
 return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{worker?.terminate();worker=null;workerRequest=null;reject(Error('Satellite matching timed out'));},45000);workerRequest={resolve,reject,timer};worker.postMessage({ir:ir.buffer,mask:mask.buffer,time,w,h,bbox},[ir.buffer,mask.buffer]);});
}
function heightAt(x,y){if(!heightData||x<0||y<0||x>=w||y>=h)return null;const p=(y*w+x)*4;if(heightData[p+3]<245)return null;const c=[...heightData.slice(p,p+3)],exact=heightPalette[c.join(',')];if(Number.isFinite(exact))return exact;let best=Infinity,alt=null;for(const [k,v] of Object.entries(heightPalette)){const q=k.split(',').map(Number),d=Math.hypot(...q.map((v,i)=>v-c[i]));if(d<best){best=d;alt=v;}}return best<=6?alt:null;}
function calcFusion(){
 const a=remote??localFusion(),o=a.orientation,p=a.location,f=a.fov;
 if(!observation||!p||a.mode==='simulation'||a.mode==='demo'||a.mode==='idle')lastFusion={reason:'Requires an actual camera observation and permitted GPS',candidates:[]};
 else lastFusion=fusionCandidates({lat:p.lat,lon:p.lon,basis:o,fov:f,satellite:observation,w,h,bbox:scanMeta.bbox,opticalConfidence:a.confidence,opticalVelocity:a.angularVelocity,heightAt,now:Date.now()});
 set('fusionStatus',lastFusion.reason);const box=$('fusionCandidates');box.replaceChildren();
 for(const r of lastFusion.candidates.slice(0,5)){const line=document.createElement('div');line.textContent='Satellite region S'+r.id+' · geometric evidence '+r.score+'/100 · '+(r.height?'CTH display estimate ≈ '+r.height+' m':'height unavailable')+' · '+(r.motionEvidence===null?'motion agreement unavailable':r.motionEvidence>.5?'motion direction broadly consistent':r.motionEvidence<-.5?'motion direction inconsistent':'mixed motion direction');box.append(line);}return lastFusion;
}
function currentView(){return viewport(scanMeta?.bbox,location(),loadedArea==='regional'?'regional':$('satScale').value);}
function draw(){
 ctx.fillStyle='#0a1524';ctx.fillRect(0,0,CW,CH);if(!observation||!scanMeta||loadedArea!==desiredArea())return;
 const kind=$('satProduct').value,img=images[kind],v=currentView(),b=scanMeta.bbox;
 if(!img){ctx.fillStyle='#b9ccdf';ctx.font='16px system-ui';ctx.textAlign='center';ctx.fillText('This product is unavailable for this scan',CW/2,CH/2);return;}
 const point=(x,y)=>({x:((x+.5)/w-v.x)/v.w*CW,y:((y+.5)/h-v.y)/v.h*CH}),geo=(lon,lat)=>{const q=projectGeo(lon,lat,b,v);return {x:q.x*CW,y:q.y*CH};};
 ctx.drawImage(img,v.x*img.width,v.y*img.height,v.w*img.width,v.h*img.height,0,0,CW,CH);
 ctx.textAlign='left';ctx.lineWidth=1;ctx.font='10px system-ui';
 // Geo grid and scale are derived from the exact observation bbox.
 const degrees=(b[2]-b[0])*v.w,step=degrees>7?2:degrees>2?1:degrees>.7?.25:.1;
 ctx.strokeStyle='#c2e9ff35';ctx.fillStyle='#d5efff';for(let lon=Math.ceil((b[0]+v.x*(b[2]-b[0]))/step)*step;lon<b[0]+(v.x+v.w)*(b[2]-b[0]);lon+=step){const q=geo(lon,b[3]);ctx.beginPath();ctx.moveTo(q.x,0);ctx.lineTo(q.x,CH);ctx.stroke();ctx.fillText(lon.toFixed(1)+'°E',q.x+3,CH-4);}
 for(let lat=Math.ceil((b[3]-(v.y+v.h)*(b[3]-b[1]))/step)*step;lat<b[3]-v.y*(b[3]-b[1]);lat+=step){const q=geo(b[0],lat);ctx.beginPath();ctx.moveTo(0,q.y);ctx.lineTo(CW,q.y);ctx.stroke();ctx.fillText(lat.toFixed(1)+'°N',4,q.y-3);}
 if($('satRegions').checked){ctx.strokeStyle='#7ed6ff';ctx.fillStyle='#e2f5ff';ctx.font='bold 11px system-ui';for(const r of observation.regions){const a=point(r.x-.5,r.y-.5),z=point(r.x+r.w-.5,r.y+r.h-.5);ctx.strokeRect(a.x,a.y,z.x-a.x,z.y-a.y);ctx.fillText('S'+r.id,Math.max(3,a.x+3),Math.max(15,a.y+12));}}
 if($('satPoints').checked){for(const p of observation.points){const a=point(p.x,p.y);if(a.x<0||a.x>CW||a.y<0||a.y>CH)continue;ctx.fillStyle=p.age?'#6bffb5':'#ffd39a';ctx.strokeStyle='#69ffb5b0';if(p.trail.length){ctx.beginPath();for(const [i,t] of [...p.trail,p].entries()){const q=point(t.x,t.y);if(i)ctx.lineTo(q.x,q.y);else ctx.moveTo(q.x,q.y);}ctx.stroke();}ctx.beginPath();ctx.arc(a.x,a.y,1.9,0,2*Math.PI);ctx.fill();}}
 const loc=location(),a=remote??localFusion(),p=a.location,o=a.orientation;
 if(loc){const q=geo(loc.lon,loc.lat);if(q.x>=0&&q.x<=CW&&q.y>=0&&q.y<=CH){
  if(p&&Number.isFinite(o?.azimuth)&&o.absolute&&a.fov&&a.mode==='camera'){const origin=geo(p.lon,p.lat),angle=o.azimuth*Math.PI/180,half=a.fov.horizontal*Math.PI/360;
   ctx.fillStyle='#5ad8ff25';ctx.strokeStyle='#5ad8ff';ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(origin.x,origin.y);
   for(let i=0;i<=24;i++){const az=angle-half+2*half*i/24,d=400,far=geo(p.lon+d*Math.sin(az)/(KM_PER_DEG*Math.cos(p.lat*Math.PI/180)),p.lat+d*Math.cos(az)/KM_PER_DEG);ctx.lineTo(far.x,far.y);}ctx.closePath();ctx.fill();ctx.stroke();ctx.setLineDash([]);
  }
  ctx.strokeStyle='#62e5ff';ctx.lineWidth=2;ctx.beginPath();ctx.arc(q.x,q.y,9,0,Math.PI*2);ctx.stroke();ctx.fillStyle='#60dfff';ctx.beginPath();ctx.arc(q.x,q.y,4,0,Math.PI*2);ctx.fill();
  const label=loc.name||'Observation location';ctx.font='bold 11px system-ui';const width=Math.min(CW-12,ctx.measureText(label).width+14),lx=Math.max(6,Math.min(CW-width-6,q.x+12)),ly=Math.max(20,Math.min(CH-25,q.y-19));ctx.fillStyle='#08121fdf';ctx.fillRect(lx,ly,width,20);ctx.fillStyle='#ecfaff';ctx.fillText(label,lx+7,ly+14,width-12);
 }}
 for(const r of lastFusion?.candidates||[]){const a=point(r.x-.5,r.y-.5),z=point(r.x+r.w-.5,r.y+r.h-.5),q=geo(r.lon,r.lat);ctx.strokeStyle='#ffd778';ctx.lineWidth=2;ctx.strokeRect(a.x,a.y,z.x-a.x,z.y-a.y);ctx.beginPath();ctx.arc(q.x,q.y,5,0,Math.PI*2);ctx.stroke();}
 const midLat=loc?.lat??(b[1]+b[3])/2,widthKm=degrees*KM_PER_DEG*Math.cos(midLat*Math.PI/180),bar=widthKm>700?200:widthKm>260?100:widthKm>100?25:10,px=bar/widthKm*CW;
 ctx.fillStyle='#08121fdf';ctx.fillRect(CW-px-20,CH-29,px+14,21);ctx.fillStyle='#fff';ctx.fillRect(CW-px-13,CH-14,px,2);ctx.font='10px system-ui';ctx.fillText(bar+' km',CW-px-13,CH-18);
}
function areaLabel(){const p=location(),key=desiredArea(),local=key!=='regional';set('satLocation',(local?p?.name||'Device observation area':p&&$('satScale').value!=='regional'?'Outside local satellite coverage':'Regional overview'));set('satExtent',local?'Centered on observation area · GPS stays in this browser':p?'Wider Syria / Lebanon overview or unsupported local area':'Select a city or use GPS to focus nearby.');set('satScaleTag',local?($('satScale').value==='context'?'360 KM CONTEXT':$('satScale').value+' KM VIEW'):'REGIONAL');}
function render(){
 areaLabel();if(!scanMeta||loadedArea!==desiredArea()){set('satTimestamp','No genuine observation received for this area');for(const id of ['satCoverage','satTrackCount','satConfidence','satMotion','satInterval'])set(id,'—');$('satProfiles').replaceChildren();$('fusionCandidates').replaceChildren();set('fusionStatus','Waiting for satellite observation in this area');draw();return;}
 const o=scanMeta,age=(Date.now()-Date.parse(o.time))/60000,v=currentView(),s=visibleStats(observation,maskData,w,h,v),local=loadedArea!=='regional';
 const pixelKm=KM_PER_DEG*Math.min((o.bbox[2]-o.bbox[0])/w*Math.cos((o.bbox[1]+o.bbox[3])/2*Math.PI/180),(o.bbox[3]-o.bbox[1])/h),motion=s&&observation?consensus(s.matched.map(p=>p.motion),observation.dt,pixelKm):null;
 set('satTimestamp',date(o.time)+' · '+fmt(age,0)+' min old');set('satProvider',meta.provider+' · '+meta.source);
 set('satResolution',o.width+' × '+o.height+' display pixels · '+meta.nativeResolution+' · '+(local?'Local imagery, zoom is magnification not extra satellite detail.':'Regional coverage 31–44°E, 29–39°N.')+' · '+(s?.valid?'':'No usable cloud-mask pixels in this view.'));
 set('satCoverage',s&&Number.isFinite(s.coverage)?fmt(s.coverage)+'%':'Unavailable');set('satTrackCount',s?s.matched.length+' matched / '+s.points.length+' visible':'—');
 set('satConfidence',observation&&observation.confidence!==null?observation.confidence+'% retained (analysis area)':'Waiting for another scan');set('satMotion',motion?fmt(motion.speed)+' km/h · '+direction(motion.bearing)+' · '+motion.count+' agreeing tracks':'Not enough consistent local matches');set('satInterval',observation?.dt?fmt(observation.dt/60,0)+' min between observations':'—');
 const profiles=$('satProfiles');profiles.replaceChildren();for(const r of observation?.regions.filter(r=>(r.x+r.w)/w>=v.x&&r.x/w<=v.x+v.w&&(r.y+r.h)/h>=v.y&&r.y/h<=v.y+v.h).slice(0,6)||[]){const geo=pixelGeo(r.cx,r.cy,w,h,o.bbox),height=heightAt(Math.round(r.cx),Math.round(r.cy));const row=document.createElement('div');row.textContent='S'+r.id+' · '+fmt(r.area*100)+'% of analysis area · '+fmt(geo.lat,2)+'°N '+fmt(geo.lon,2)+'°E · '+r.development+' · '+(height?'CTH ≈ '+height+' m (legend)':'CTH unavailable')+' · '+(r.motion?fmt(r.motion.speed)+' km/h '+direction(r.motion.bearing)+' estimate':'motion unresolved');profiles.append(row);}
 calcFusion();draw();
}
async function loadScan(o,keepImages,area){
 const [ir,mask]=await Promise.all([retrieve(o,'infrared',area),retrieve(o,'mask',area)]),rawMask=pixels(mask),result=await analyze(pixels(ir),rawMask.slice(),Date.parse(o.time),o.bbox);
 if(keepImages){const nextImages={infrared:ir,mask};let nextHeight=null;await Promise.all(['visible','height'].filter(k=>o.products.includes(k)).map(async k=>{try{nextImages[k]=await retrieve(o,k,area);if(k==='height')nextHeight=pixels(nextImages[k]);}catch{}}));images=nextImages;heightData=nextHeight;maskData=rawMask;}return result;
}
function resetArea(area){loadedArea=area;observation=null;scanMeta=null;images={};heightData=null;maskData=null;lastFusion=null;worker?.terminate();worker=null;fallback=null;w=area==='regional'?240:96;h=area==='regional'?184:74;}
async function refresh(){
 if(busy||!active)return;busy=true;const area=desiredArea();
 try{if(loadedArea!==area){resetArea(area);set('satStatus','Loading genuine satellite imagery for selected area');render();}
  const r=await fetch('/api/satellite/status?area='+encodeURIComponent(area),{signal:AbortSignal.timeout(10000),cache:'no-store'});if(!r.ok)throw Error('Satellite server HTTP '+r.status);const next=await r.json();meta=next;
  set('satStatus',next.status==='available'?'Connected · genuine observation':next.status==='synchronizing'?'Synchronizing satellite observations':next.status==='unavailable'?'Provider interrupted · retaining last observation if available':'Waiting for satellite data');
  if(next.current&&(!observation||Date.parse(next.current.time)>observation.time)){if(!observation&&next.previous)try{await loadScan(next.previous,false,area);}catch{}
   const result=await loadScan(next.current,true,area);if(result){observation=result;scanMeta=next.current;if(area===desiredArea())historySink({type:'satellite',time:new Date(result.time).toISOString(),coverage:result.coverage,confidence:result.confidence,points:result.points,regions:result.regions,motion:result.motion,source:next.provider,grid:{w,h},bbox:next.current.bbox,area});}}
  if(area===desiredArea())render();
 }catch(e){if(area===desiredArea()){set('satStatus','Satellite connection interrupted · '+e.message);render();}}
 finally{busy=false;if(active&&area!==desiredArea())refresh();}
}
export function setSatelliteLocation(value){selectedLocation=value?{lat:value.lat,lon:value.lon,name:value.device?'Device observation area':value.name,device:value.device}:null;if(active){if(loadedArea!==desiredArea()){render();refresh();}else render();}}
export function setSatelliteActive(value){active=value;if(value&&!poll){refresh();poll=setInterval(refresh,12000);}else if(!value&&poll){clearInterval(poll);poll=null;}}
export function setRemoteFusion(value){remote=value;if(active){if(loadedArea!==desiredArea()){render();refresh();}}}
export function satelliteSnapshot(){return observation&&loadedArea===desiredArea()?{time:observation.time,coverage:observation.coverage,matched:observation.matched,confidence:observation.confidence,motion:observation.motion,fusion:lastFusion}:null;}
export function setupSatellite(sink){historySink=sink;$('satRefresh').onclick=refresh;for(const id of ['satProduct','satPoints','satRegions'])$(id).onchange=draw;$('satScale').onchange=()=>{if(loadedArea!==desiredArea()){render();refresh();}else render();};
 setInterval(()=>{if(active&&!busy){if(loadedArea!==desiredArea())refresh();else if(observation)render();}},5000);
 window.addEventListener('pagehide',()=>{setSatelliteActive(false);worker?.terminate();});}
