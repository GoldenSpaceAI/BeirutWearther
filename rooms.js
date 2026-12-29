import {randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
import {sanitizeFrame} from './pairing.js';
const secret=()=>randomBytes(32).toString('base64url'),alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const num=(v,a,b)=>typeof v==='number'&&Number.isFinite(v)?Math.max(a,Math.min(b,v)):null;
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const json=(res,s,d)=>{res.writeHead(s,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(d===undefined?undefined:JSON.stringify(d));};
const fail=(code,message)=>Object.assign(Error(message),{code});
async function body(req,limit=235000){let n=0,p=[];if(+req.headers['content-length']>limit)throw fail(413,'Request too large');for await(const c of req){n+=c.length;if(n>limit)throw fail(413,'Request too large');p.push(c);}try{return JSON.parse(Buffer.concat(p).toString()||'{}');}catch{throw fail(400,'Invalid JSON');}}
const range=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
function basis(v){return Array.isArray(v)&&v.length===3&&v.every(x=>range(x,-1,1))&&Math.abs(Math.hypot(...v)-1)<.05?v:null;}
export function telemetry(d={}){
 const o=d.orientation||{},x=d.location||{},f=d.fov||{},c=d.capabilities||{};
 const axes=[basis(o.forward),basis(o.right),basis(o.up)];
 const orientation=axes.every(Boolean)?{forward:axes[0],right:axes[1],up:axes[2],absolute:o.absolute===true,azimuth:num(o.azimuth,0,360),elevation:num(o.elevation,-90,90),roll:num(o.roll,-180,180),accuracy:num(o.accuracy,0,180),reliability:['provisional','limited','moving'].includes(o.reliability)?o.reliability:'limited',reference:o.reference==='Manually corrected north'?'Manually corrected north':'OS absolute north · reference unverified',time:num(o.time,0,9e15)}:null;
 const capabilities={};for(const k of ['zoom','exposureCompensation','brightness','contrast','focusDistance','colorTemperature','sharpness','iso']){const a=c[k];if(a&&Number.isFinite(a.min)&&Number.isFinite(a.max)&&a.max>=a.min)capabilities[k]={min:num(a.min,-100000,100000),max:num(a.max,-100000,100000),step:num(a.step,0,100000)};}
 return {orientation,location:range(x.lat,-90,90)&&range(x.lon,-180,180)?{lat:Math.round(x.lat*100)/100,lon:Math.round(x.lon*100)/100,accuracy:Math.max(1000,num(x.accuracy,0,100000)??1000)}:null,fov:range(f.horizontal,1,160)&&range(f.vertical,1,160)?{horizontal:f.horizontal,vertical:f.vertical}:null,angularVelocity:d.angularVelocity&&range(d.angularVelocity.az,-50,50)&&range(d.angularVelocity.el,-50,50)&&Number.isFinite(d.angularVelocity.time)?{az:d.angularVelocity.az,el:d.angularVelocity.el,time:d.angularVelocity.time}:null,zoom:num(d.zoom,.1,100),battery:num(d.battery,0,100),capabilities,controls:d.controls===true,confidence:num(d.confidence,0,100),mode:['camera','simulation','idle'].includes(d.mode)?d.mode:'idle',state:String(d.state||'').slice(0,100)};
}
export function normalizeCommand(d){
 if(!d||typeof d!=='object')return null;
 const {key,value}=d;
 if(['stop','start','reset'].includes(key))return {key,value:true};
 if(['autoZoom','autoExposure','trails','regions','mask','raw'].includes(key)&&typeof value==='boolean')return {key,value};
 if(key==='detection'&&['strict','overcast','night'].includes(value))return {key,value};
 if(key==='zoom'&&range(value,.1,100))return {key,value};
 if(['exposureCompensation','brightness','contrast','focusDistance','colorTemperature','sharpness','iso'].includes(key)&&range(value,-100000,100000))return {key,value};
 return null;
}
export function createRoomHandler({now=Date.now,maxRooms=24,maxDevices=3}={}){
 const rooms=new Map(),codes=new Map(),limits=new Map(),rate=(req,key,limit)=>{const ip=(req.socket.remoteAddress||'unknown')+'|'+String(req.headers['x-forwarded-for']||'').split(',').at(-1)?.trim().slice(0,64),id=key+ip,t=now();let a=limits.get(id);if(!a||t-a.t>60000){if(limits.size>5000)return false;a={t,n:0};limits.set(id,a);}return ++a.n<=limit;};
 const clearStream=d=>{d.sharing=false;d.frame=null;d.frameAt=0;d.viewedSeq=0;d.viewedAt=0;d.streamEpoch++;};
 const cleanup=()=>{const t=now();for(const [id,r] of rooms){if(t>=r.expires||t-r.hostSeen>120000){rooms.delete(id);codes.delete(r.code);continue;}for(const [i,d] of r.devices){if(t-d.seen>120000){r.devices.delete(i);}else if(t-d.seen>12000){if(d.sharing)clearStream(d);}}if(t>=r.codeExpires)codes.delete(r.code);}for(const [k,v] of limits)if(t-v.t>60000)limits.delete(k);};
 const timer=setInterval(cleanup,10000);timer.unref?.();
 const state=(r,role,d)=>({role,expiresAt:r.expires,codeExpires:r.codeExpires,devices:role==='host'?[...r.devices.values()].map(x=>({id:x.id,approved:x.approved,publishing:x.sharing,streamEpoch:x.streamEpoch,sharing:x.sharing&&!!x.frame&&now()-x.frameAt<8000,frameAge:x.frame?now()-x.frameAt:null,age:now()-x.seen,sequence:x.seq,telemetry:x.telemetry,commandStatus:x.commandStatus})):undefined,approved:d?.approved??null,sharing:d?.sharing??false,streamEpoch:d?.streamEpoch??null,sequence:d?.seq??0,viewedSeq:d?.viewedSeq??0,viewedAge:d?.viewedAt?now()-d.viewedAt:null,hostOnline:now()-r.hostSeen<12000,commands:role==='accessory'?d.commands:undefined});
 async function handler(req,res,u){
  if(!u.pathname.startsWith('/api/rooms/'))return false;cleanup();
  const op=u.pathname.slice(11),method=req.method,origin=req.headers.origin;
  try{
   if(origin&&new URL(origin).host!==req.headers.host)throw fail(403,'Origin not allowed');
   if(op==='create'&&method==='POST'){
    if(rooms.size>=maxRooms||!rate(req,'create',8))throw fail(429,'Too many rooms; try again shortly');
    let code;do{code=Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');}while(codes.has(code));
    const r={id:secret(),token:secret(),code,codeExpires:now()+300000,expires:now()+7200000,hostSeen:now(),devices:new Map()};rooms.set(r.id,r);codes.set(code,r.id);json(res,201,{roomId:r.id,token:r.token,code,role:'host',expiresAt:r.expires,codeExpires:r.codeExpires});return true;
   }
   if(op==='join'&&method==='POST'){
    if(!rate(req,'join',25))throw fail(429,'Too many attempts');
    const data=await body(req,1024),code=String(data.code||'').replace(/\s|-/g,'').toUpperCase(),r=rooms.get(codes.get(code));
    if(!r||now()>=r.codeExpires)throw fail(404,'Room code invalid or expired');
    if(r.devices.size>=maxDevices)throw fail(409,'Room is full');
    const d={id:secret().slice(0,12),token:secret(),seen:now(),approved:false,sharing:false,frame:null,seq:0,frameAt:0,lastUpload:0,streamEpoch:0,viewedSeq:0,viewedAt:0,commands:[],commandSeq:0,commandStatus:null,telemetry:null};r.devices.set(d.id,d);
    json(res,200,{roomId:r.id,deviceId:d.id,token:d.token,role:'accessory',expiresAt:r.expires});return true;
   }
   const r=rooms.get(req.headers['x-room-id']),token=String(req.headers.authorization||'').replace(/^Bearer /,'');
   const d=r?.devices.get(req.headers['x-device-id']),role=r&&eq(token,r.token)?'host':d&&eq(token,d.token)?'accessory':null;
   if(!role)throw fail(401,'Room expired or disconnected');
   if(role==='host')r.hostSeen=now();else d.seen=now();
   if(op==='state'&&method==='GET'){json(res,200,state(r,role,d));return true;}
   if(op==='close'&&method==='POST'){if(role==='host'){rooms.delete(r.id);codes.delete(r.code);}else r.devices.delete(d.id);json(res,200,{closed:true});return true;}
   if(role==='host'){
    if(op==='renew'&&method==='POST'){codes.delete(r.code);let code;do{code=Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');}while(codes.has(code));r.code=code;r.codeExpires=now()+300000;codes.set(code,r.id);json(res,200,{code,codeExpires:r.codeExpires});return true;}
    const target=r.devices.get(u.searchParams.get('device'));if(!target)throw fail(404,'Accessory not found');
    if(op==='approve'&&method==='POST'){target.approved=true;json(res,200,{approved:true});return true;}
    if(op==='remove'&&method==='POST'){r.devices.delete(target.id);json(res,200,{removed:true});return true;}
    if(!target.approved)throw fail(403,'Accessory not approved');
    if(op==='frame'&&method==='GET'){if(!target.sharing||!target.frame||now()-target.frameAt>8000||Number(u.searchParams.get('after')||0)>=target.seq)json(res,204);else json(res,200,{...target.frame,sequence:target.seq,streamEpoch:target.streamEpoch,telemetry:target.telemetry});return true;}
    if(op==='viewed'&&method==='POST'){const a=await body(req,1024);if(!target.sharing||a.streamEpoch!==target.streamEpoch||!Number.isInteger(a.sequence)||a.sequence<1||a.sequence>target.seq)throw fail(409,'Frame no longer current');target.viewedSeq=Math.max(target.viewedSeq,a.sequence);target.viewedAt=now();json(res,200,{ok:true});return true;}
    if(op==='command'&&method==='POST'){const command=normalizeCommand(await body(req,1024));if(!command)throw fail(400,'Unsupported command');if(command.key!=='stop'&&!target.telemetry?.controls)throw fail(403,'Accessory has not enabled host controls');if(target.commands.length>=12)throw fail(429,'Accessory command queue full');const id=++target.commandSeq;target.commands.push({...command,id,at:now()});json(res,202,{id});return true;}
   }else{
    if(!d.approved)throw fail(403,'Waiting for host approval');
    if(op==='start'&&method==='POST'){clearStream(d);d.sharing=true;d.lastUpload=0;json(res,200,{sharing:true,streamEpoch:d.streamEpoch});return true;}
    if(op==='stop'&&method==='POST'){clearStream(d);json(res,200,{sharing:false});return true;}
    if(op==='telemetry'&&method==='POST'){d.telemetry=telemetry(await body(req,15000));json(res,200,{ok:true});return true;}
    if(op==='ack'&&method==='POST'){const a=await body(req,1024);if(!Number.isInteger(a.id)||!d.commands.some(c=>c.id===a.id))throw fail(400,'Unknown command');d.commands=d.commands.filter(c=>c.id!==a.id);d.commandStatus={id:a.id,ok:a.ok===true,message:String(a.message||'').slice(0,100)};json(res,200,{ok:true});return true;}
    if(op==='frame'&&method==='POST'){
     if(!d.sharing)throw fail(409,'Sharing not active');if(d.lastUpload&&now()-d.lastUpload<280)throw fail(429,'Frame rate limited');const streamEpoch=d.streamEpoch,data=await body(req);
     if(!rooms.has(r.id)||!r.devices.has(d.id)||!d.sharing||streamEpoch!==d.streamEpoch||(data.streamEpoch!==undefined&&data.streamEpoch!==d.streamEpoch))throw fail(409,'Session ended');
     d.frame=sanitizeFrame(data);d.frameAt=now();d.lastUpload=now();d.seq++;d.telemetry=telemetry(data.telemetry);json(res,200,{sequence:d.seq});return true;
    }
   }
   throw fail(403,'Action unavailable');
  }catch(e){if(!res.headersSent)json(res,e.code||e.status||500,{error:e.code||e.status?e.message:'Room request failed'});return true;}
 }
 handler.close=()=>{clearInterval(timer);rooms.clear();codes.clear();limits.clear();};return handler;
}
