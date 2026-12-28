// Public EUMETView WMS products. Only coarse 0.5-degree area cells reach the server.
import {areaBounds} from "./public/satellite-view.js";
const BASE='https://view.eumetsat.int/geoserver/wms';
export const BBOX=[31,29,44,39], WIDTH=480,HEIGHT=368;
const LAYERS={infrared:'msg_iodc:ir108',visible:'msg_iodc:vis006',mask:'msg_iodc:clm',height:'msg_iodc:cth'};
const defaultTimes=xml=>Object.fromEntries(Object.entries(LAYERS).map(([k,name])=>{
 const index=xml.indexOf('<Name>'+name+'</Name>');if(index<0)return [k,null];const part=xml.slice(index,xml.indexOf('</Layer>',index));const d=part.match(/<Dimension\b[^>]*\bdefault="([^"]+)"/);const time=d&&Date.parse(d[1]);return [k,Number.isFinite(time)?time:null];
}));
export {defaultTimes};
export function mapURL(kind,time,bbox=BBOX){if(!LAYERS[kind]||!Number.isFinite(time))throw Error('Invalid product');return BASE+'?'+new URLSearchParams({service:'WMS',version:'1.3.0',request:'GetMap',layers:LAYERS[kind],styles:'',crs:'CRS:84',bbox:bbox.join(','),width:String(WIDTH),height:String(HEIGHT),format:'image/png',transparent:'true',time:new Date(time).toISOString()});}
async function boundedFetch(url,fetcher,limit){const r=await fetcher(url,{signal:AbortSignal.timeout(22000),redirect:'error'});if(!r.ok)throw Error('Provider HTTP '+r.status);const n=Number(r.headers.get('content-length'));if(n>limit)throw Error('Provider response too large');const reader=r.body.getReader(),parts=[];let total=0;try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>limit)throw Error('Provider response too large');parts.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}return Buffer.concat(parts);}
function pngOK(b){return b.length>80&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&b.readUInt32BE(16)===WIDTH&&b.readUInt32BE(20)===HEIGHT;}
function areaHandler({fetcher=fetch,now=Date.now,interval=180000,bbox=BBOX,onStart=()=>true,onFinish=()=>{}}={}){
 let current=null,previous=null,inflight=null,lastAttempt=-Infinity,error=null;
 async function refresh(){
  if(inflight)return inflight;
  if(now()-lastAttempt<interval)return;
  if(!onStart())return;lastAttempt=now();inflight=(async()=>{try{
   const xml=(await boundedFetch(BASE+'?service=WMS&request=GetCapabilities&version=1.3.0',fetcher,1500000)).toString('utf8');
   const dates=defaultTimes(xml);if(!dates.infrared||!dates.mask)throw Error('Satellite timestamp unavailable');
   // Public hourly imagery has unrestricted catalogue entry. Pair matching products at the same declared hourly scan.
   const latest=Math.floor(Math.min(dates.infrared,dates.mask)/3600000)*3600000;
   if(latest>now()+60000)throw Error('Future satellite timestamp');
   if(current?.time===latest){error=null;return;}
   if(current&&latest<current.time)throw Error('Provider timestamp went backwards');
   const retrieve=async(time)=>{
    const images={};
    // Required matching cloud mask + IR. Optional images only if catalogue publishes that timestamp.
    for(const k of ['infrared','mask','visible','height']){
     if(!dates[k]||dates[k]<time)continue;
     try{const b=await boundedFetch(mapURL(k,time,bbox),fetcher,1800000);if(!pngOK(b))throw Error('Not a valid regional PNG');images[k]=b;}catch(e){if(k==='infrared'||k==='mask')throw e;}
    }
    if(!images.infrared||!images.mask)throw Error('Matching mask and IR unavailable');
    return {time,images};
   };
   const fresh=await retrieve(latest);if(current&&fresh.images.infrared.equals(current.images.infrared))throw Error("Provider returned duplicate infrared pixels for a new timestamp");
   if(current)previous=current;else{try{previous=await retrieve(latest-3600000);}catch{}}
   current=fresh;error=null;
  }catch(e){error=e.message; }finally{inflight=null;onFinish();}})();return inflight;
 }
 const meta=f=>f&&({time:new Date(f.time).toISOString(),products:Object.keys(f.images),width:WIDTH,height:HEIGHT,bbox});
 async function handler(req,res,u){
  if(!u.pathname.startsWith('/api/satellite/'))return false;
  const json=(code,x)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(x));};
  if(req.method!=='GET'){json(405,{error:'GET only'});return true;}
  if(u.pathname==='/api/satellite/status'){
   // Return quickly on first load, while one shared request is running.
   if(!inflight&&now()-lastAttempt>=interval)refresh();
   json(200,{provider:'EUMETSAT EUMETView · MSG IODC SEVIRI',source:'Public WMS hourly visual products',status:inflight?'synchronizing':error?'unavailable':current?'available':'waiting',error,current:meta(current),previous:meta(previous),nativeResolution:'SEVIRI 3 km at nadir; coarser away from nadir',attribution:'Contains modified EUMETSAT Meteosat data',checkedAt:Number.isFinite(lastAttempt)?new Date(lastAttempt).toISOString():null});return true;
  }
  if(u.pathname==='/api/satellite/image'){
   const t=Date.parse(u.searchParams.get('time')||''),k=u.searchParams.get('kind'),f=[current,previous].find(a=>a?.time===t);
   if(!Object.hasOwn(LAYERS,k)||!f?.images[k]){json(404,{error:'Observation unavailable'});return true;}
   res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public, max-age=300','Content-Length':f.images[k].length});res.end(f.images[k]);return true;
  }
  json(404,{error:'Unknown satellite endpoint'});return true;
 }
 handler.refresh=refresh;handler.busy=()=>!!inflight;return handler;
}

// Bounded cache and concurrency; all users viewing a coarse cell share one retrieval.
export function createSatelliteHandler(options={}){
 const areas=new Map();let concurrent=0,catalogue=null,catalogueTime=0;
 const source=options.fetcher||fetch,now=options.now||Date.now;
 const fetcher=async(url,init)=>{
  if(!url.includes('GetCapabilities'))return source(url,init);
  if(!catalogue||now()-catalogueTime>=(options.interval??180000)){catalogueTime=now();catalogue=boundedFetch(url,source,1500000).catch(e=>{catalogue=null;throw e;});}
  return new Response(await catalogue);
 };
 function get(key){
  const bbox=areaBounds(key);if(!bbox)return null;
  let entry=areas.get(key);
  if(entry){areas.delete(key);areas.set(key,entry);return entry;}
  if(areas.size>=8){const old=[...areas].find(([k,h])=>k!=='regional'&&!h.busy());if(!old)return null;areas.delete(old[0]);}
  entry=areaHandler({...options,fetcher,bbox,onStart:()=>{if(concurrent>=2)return false;concurrent++;return true;},onFinish:()=>{concurrent=Math.max(0,concurrent-1);}});
  areas.set(key,entry);return entry;
 }
 async function handler(req,res,u){
  if(!u.pathname.startsWith('/api/satellite/'))return false;
  const key=u.searchParams.get('area')||'regional';
  if(!areaBounds(key)){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Invalid satellite area'}));return true;}
  const entry=get(key);if(!entry){res.writeHead(503,{'Content-Type':'application/json','Retry-After':'20'});res.end(JSON.stringify({error:'Satellite area cache busy; retry shortly'}));return true;}
  return entry(req,res,u);
 }
 handler.refresh=()=>get('regional')?.refresh();return handler;
}
