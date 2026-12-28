import {randomBytes,randomInt,timingSafeEqual} from 'node:crypto';
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_TTL=5*60_000,SESSION_TTL=30*60_000,HEARTBEAT_TTL=35_000,MAX_ROOMS=35,MAX_BODY=190_000;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const secret=()=>randomBytes(32).toString('base64url');
function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;return timingSafeEqual(Buffer.from(a),Buffer.from(b));}
function codeGen(){return Array.from({length:8},()=>alphabet[randomInt(alphabet.length)]).join('');}
function out(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(data===undefined?undefined:JSON.stringify(data));}
async function body(req,limit=MAX_BODY){let bytes=0,parts=[];if(Number(req.headers['content-length']||0)>limit)throw Object.assign(Error('Payload too large'),{status:413});for await(const chunk of req){bytes+=chunk.length;if(bytes>limit)throw Object.assign(Error('Payload too large'),{status:413});parts.push(chunk);}try{return JSON.parse(Buffer.concat(parts).toString('utf8')||'{}');}catch{throw Object.assign(Error('Invalid JSON'),{status:400});}}
function point(x,y){return Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&x<320&&y>=0&&y<180}
export function sanitizeFrame(data){
  if(typeof data?.jpeg!=='string'||data.jpeg.length>145000||data.jpeg.length<100||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.jpeg))throw Object.assign(Error('Invalid camera JPEG'),{status:400});
  const b=Buffer.from(data.jpeg,'base64');if(b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217)throw Object.assign(Error('Invalid camera JPEG'),{status:400});
  const p=Array.isArray(data.points)?data.points.slice(0,400).filter(p=>Array.isArray(p)&&point(p[0],p[1])).map(p=>[p[0],p[1],p[2]===1?1:0,(Array.isArray(p[3])?p[3].slice(-8):[]).filter(q=>Array.isArray(q)&&point(q[0],q[1])).map(q=>[q[0],q[1]]),Number.isSafeInteger(p[4])&&p[4]>0?p[4]:null]):[];
  const regions=Array.isArray(data.regions)?data.regions.slice(0,6).filter(r=>Array.isArray(r)&&point(r[0],r[1])&&Number.isInteger(r[2])&&Number.isInteger(r[3])&&r[2]>0&&r[3]>0).map(r=>[r[0],r[1],clamp(r[2],0,320-r[0]),clamp(r[3],0,180-r[1]),['Darker','Mixed','Bright'].includes(r[4])?r[4]:'Mixed']):[];
  const n=(v,min,max)=>Number.isFinite(v)?clamp(v,min,max):null;
  return {jpeg:data.jpeg,points:p,regions,source:data.source==='simulation'?'simulation':'camera',matched:n(data.matched,0,400),locked:n(data.locked,0,400),held:n(data.held,0,400),coverage:n(data.coverage,0,100),speed:n(data.speed,0,1000),agreement:n(data.agreement,0,100),lowLight:data.lowLight===true,received:Date.now()};
}
export function createPairingHandler({now=Date.now}={}){
  const rooms=new Map(),codes=new Map(),limits=new Map();
  function remove(r){codes.delete(r.code);r.frame=null;rooms.delete(r.id);}
  function cleanup(){const t=now();for(const r of rooms.values()){if(t>=r.expires||t-r.viewerSeen>HEARTBEAT_TTL||(r.host&&t-r.hostSeen>HEARTBEAT_TTL)){remove(r);}}for(const [k,v] of limits)if(t-v.since>60_000)limits.delete(k);}
  const timer=setInterval(cleanup,10_000);timer.unref?.();
  function rate(req,kind,max){const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').split(',')[0].trim().slice(0,80),k=kind+':'+ip,t=now();let v=limits.get(k);if(!v||t-v.since>60_000){v={since:t,n:0};limits.set(k,v);}return ++v.n<=max;}
  function auth(req){const room=rooms.get(req.headers['x-session-id']),token=String(req.headers.authorization||'').replace(/^Bearer /,'');if(!room)return null;const role=same(token,room.viewer)?'viewer':same(token,room.host)?'camera':null;if(!role)return null;if(role==='viewer')room.viewerSeen=now();else room.hostSeen=now();return {room,role};}
  function state(r,role){return {role,state:r.state,expiresAt:r.expires,paired:r.state==='paired'||r.state==='streaming',streaming:r.state==='streaming',source:r.frame?.source||null,sequence:r.seq,age:r.frame?Math.max(0,now()-r.frameAt):null};}
  async function handle(req,res,u){
    if(!u.pathname.startsWith('/api/pair/'))return false;
    res.setHeader('Cache-Control','no-store');cleanup();
    // Same-origin browser API; tokens never appear in URLs.
    const origin=req.headers.origin;if(origin){try{if(new URL(origin).host!==req.headers.host){out(res,403,{error:'Origin not allowed'});return true;}}catch{out(res,403,{error:'Origin not allowed'});return true;}}
    const op=u.pathname.slice('/api/pair/'.length),method=req.method;
    try{
      if(op==='create'&&method==='POST'){
        if(!rate(req,'create',8)||rooms.size>=MAX_ROOMS){out(res,429,{error:'Too many pairing sessions; try again shortly.'});return true;}
        let code;do{code=codeGen();}while(codes.has(code));
        const r={id:secret(),viewer:secret(),host:null,code,state:'waiting',viewerSeen:now(),hostSeen:0,expires:now()+CODE_TTL,seq:0,frame:null,frameAt:0,lastUpload:0};rooms.set(r.id,r);codes.set(code,r.id);out(res,201,{sessionId:r.id,token:r.viewer,code,role:'viewer',expiresAt:r.expires});return true;
      }
      if(op==='join'&&method==='POST'){
        if(!rate(req,'join',25)){out(res,429,{error:'Too many attempts. Wait a minute.'});return true;}
        const data=await body(req,1024),code=String(data.code||'').replace(/\s|-/g,'').toUpperCase(),r=rooms.get(codes.get(code));
        if(!r||r.state!=='waiting'){out(res,404,{error:'Code is invalid, expired or already used.'});return true;}
        r.host=secret();r.hostSeen=now();r.state='requested';codes.delete(code);
        out(res,200,{sessionId:r.id,token:r.host,role:'camera',expiresAt:r.expires});return true;
      }
      const a=auth(req);if(!a){out(res,401,{error:'Pairing disconnected or expired.'});return true;}
      const {room:r,role}=a;
      if(op==='state'&&method==='GET'){out(res,200,state(r,role));return true;}
      if(op==='accept'&&method==='POST'&&role==='viewer'&&r.state==='requested'){
        r.state='paired';r.expires=now()+SESSION_TTL;out(res,200,state(r,role));return true;
      }
      if(op==='start'&&method==='POST'&&role==='camera'&&r.state==='paired'){
        r.state='streaming';r.frame=null;r.frameAt=0;out(res,200,state(r,role));return true;
      }
      if(op==='close'&&method==='POST'){remove(r);out(res,200,{closed:true});return true;}
      if(op==='frame'&&method==='POST'&&role==='camera'&&r.state==='streaming'){
        if(r.lastUpload&&now()-r.lastUpload<230){out(res,429,{error:'Frame rate too high'});return true;}
        const data=await body(req);if(!rooms.has(r.id)||r.state!=='streaming'){out(res,409,{error:'Session closed'});return true;}
        r.frame=sanitizeFrame(data);r.frameAt=now();r.lastUpload=now();r.seq++;out(res,200,{sequence:r.seq});return true;
      }
      if(op==='frame'&&method==='GET'&&role==='viewer'&&r.state==='streaming'){
        if(!r.frame||now()-r.frameAt>8000||Number(u.searchParams.get('after')||0)>=r.seq){out(res,204);return true;}
        out(res,200,{...r.frame,sequence:r.seq});return true;
      }
      out(res,403,{error:'Action unavailable for this device or session state.'});return true;
    }catch(e){if(!res.headersSent)out(res,e.status||500,{error:e.status?e.message:'Pairing request failed.'});return true;}
  }
  handle.close=()=>{clearInterval(timer);rooms.clear();codes.clear();limits.clear();};return handle;
}
