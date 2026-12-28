import {drawQR} from './qr.js';
const $=id=>document.getElementById(id);
const set=(id,v)=>{$(id).textContent=v;};
const show=(id,v)=>{$(id).hidden=!v;};
const canvas=$('remoteCanvas'),ctx=canvas.getContext('2d');
const shareCanvas=document.createElement('canvas');shareCanvas.width=480;shareCanvas.height=270;const shareCtx=shareCanvas.getContext('2d');
let session=null,state='idle',role=null,source='idle',timer=0,sendBusy=false,lastSend=0,lastSeq=0,lastFrameAt=0,viewerImage=null,viewerFrame=null,renderVersion=0,networkFailures=0,version=0,connecting=false,frameBusy=false,frameTimer=0;
function placeholder(text='Waiting for camera'){ctx.fillStyle='#0a1623';ctx.fillRect(0,0,640,360);ctx.fillStyle='#9bb3c6';ctx.font='16px system-ui';ctx.textAlign='center';ctx.fillText(text,320,180);set('remoteLabel',text);}
placeholder();
function authHeaders(s=session){return s?{'Authorization':'Bearer '+s.token,'X-Session-Id':s.sessionId}:{};}
async function request(op,{method='GET',data,auth=true,query='',keepalive=false,sessionOverride,timeout=6500}={}){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),timeout);
  const headers={...(auth?authHeaders(sessionOverride||session):{})};if(data!==undefined)headers['Content-Type']='application/json';
  try{const r=await fetch('/api/pair/'+op+query,{method,headers,body:data===undefined?undefined:JSON.stringify(data),signal:c.signal,cache:'no-store',keepalive});if(r.status===204)return null;let j;try{j=await r.json();}catch{j={};}if(!r.ok){const e=new Error(j.error||'Connection failed ('+r.status+')');e.status=r.status;throw e;}return j;}finally{clearTimeout(t);}
}
function open(){show('pairPanel',true);$('pairPanel').scrollIntoView({behavior:'smooth',block:'start'});}
function updateUI(message){
  const isConnected=!!session,viewer=role==='viewer',camera=role==='camera';
  show('pairChoices',!isConnected&&!connecting);show('joinBox',!isConnected&&camera&&!connecting);
  show('pairCodeBox',viewer&&state==='waiting');show('remoteView',viewer&&isConnected);
  show('acceptPair',viewer&&state==='requested');show('startShare',camera&&state==='paired');show('endPair',isConnected);
  $('startShare').disabled=source!=='camera'&&source!=='demo';
  if(camera&&state==='paired'&&source==='idle')message=message||'Viewer approved. Start the sky camera on this device before sharing.';
  if(message)set('pairStatus',message);
  else if(state==='waiting')set('pairStatus','Waiting for the camera device. Share this one-time code or scan the QR.');
  else if(state==='requested')set('pairStatus',viewer?'A camera device requested connection. Approve only if you recognize it.':'Waiting for the viewer to approve this device.');
  else if(state==='paired')set('pairStatus',viewer?'Camera paired. The camera operator must start sharing.':'Viewer approved. Press Start sharing sky view when ready.');
  else if(state==='streaming')set('pairStatus',viewer?'Connected to the camera device. Frames and points are received through the private session.':'Sharing sky view with your paired viewer. Disconnect at any time.');
  else set('pairStatus',camera?'Enter the viewer pairing code.':'Choose a device role.');
  if(session?.expiresAt){const seconds=Math.max(0,Math.ceil((session.expiresAt-Date.now())/1000));set('pairExpiry','Code expires in '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'));}
  $('pairOpen').textContent=state==='streaming'&&camera?'● Sharing camera':isConnected?'Connected device':'Connect device';
}
function clearTimers(){clearTimeout(timer);clearTimeout(frameTimer);timer=frameTimer=0;}
function reset(message='Disconnected. Create a new code to reconnect.'){
  version++;clearTimers();session=null;state='idle';connecting=false;role=null;lastSeq=0;lastFrameAt=0;viewerImage=viewerFrame=null;sendBusy=frameBusy=false;renderVersion++;networkFailures=0;placeholder();set('remoteMetrics','No camera data yet.');updateUI(message);
}
async function disconnect(message='Disconnected. Camera sharing has stopped.'){
  const prior=session;reset(message);if(prior)try{await request('close',{method:'POST',data:{},sessionOverride:prior,keepalive:true,timeout:3000});}catch{}
}
function begin(s){
  session=s;role=s.role;state=role==='viewer'?'waiting':'requested';networkFailures=0;lastSeq=0;lastFrameAt=0;viewerImage=viewerFrame=null;version++;updateUI();schedulePoll(0);
}
function schedulePoll(ms=850){clearTimeout(timer);timer=setTimeout(poll,ms);}
async function poll(){
  if(!session)return;const v=version;
  try{const j=await request('state');if(v!==version||!session)return;networkFailures=0;const prev=state;state=j.state;session.expiresAt=j.expiresAt;updateUI();if(role==='viewer'&&state==='streaming'&&prev!=='streaming'){lastFrameAt=Date.now();scheduleFrame(0);}
    if(role==='viewer'&&state==='streaming'&&lastFrameAt&&Date.now()-lastFrameAt>4000){viewerFrame=viewerImage=null;placeholder('Waiting for fresh camera frames');set('remoteMetrics','Camera feed delayed. Reconnecting…');}
  }catch(e){if(v!==version)return;if(e.status===401){reset('Session disconnected or expired. Create a new pairing code.');return;}networkFailures++;set('pairStatus','Connection interrupted. Retrying…');if(networkFailures>=6){disconnect('Connection lost. Create a new pairing code.');return;}}
  if(v===version&&session)schedulePoll();
}
function scheduleFrame(ms=350){clearTimeout(frameTimer);frameTimer=setTimeout(fetchFrame,ms);}
async function fetchFrame(){
  if(!session||role!=='viewer'||state!=='streaming'||frameBusy)return;
  frameBusy=true;const v=version;
  try{const frame=await request('frame',{query:'?after='+lastSeq,timeout:4000});if(v!==version||!session)return;if(frame&&frame.sequence>lastSeq){lastSeq=frame.sequence;lastFrameAt=Date.now();const img=new Image(),rv=++renderVersion;img.onload=()=>{if(v!==version||rv!==renderVersion)return;viewerImage=img;viewerFrame=frame;drawViewer();};img.onerror=()=>{if(v===version)placeholder('Camera frame could not be decoded');};img.src='data:image/jpeg;base64,'+frame.jpeg;}}
  catch(e){if(v===version&&e.status===401){reset('Session disconnected or expired.');return;}}
  finally{if(v===version){frameBusy=false;if(session&&state==='streaming')scheduleFrame();}}
}
function drawViewer(){
  if(!viewerImage||!viewerFrame){placeholder();return;}const f=viewerFrame,brightness=Number($('remoteBright').value)/100;
  ctx.clearRect(0,0,640,360);ctx.filter='brightness('+brightness+')';ctx.drawImage(viewerImage,0,0,640,360);ctx.filter='none';
  if($('remotePoints').checked)for(const p of f.points){const x=p[0]*2,y=p[1]*2;const held=p[2]===1;
    if($('remoteTrails').checked&&!held&&p[3]?.length){ctx.strokeStyle='#65ffbfa0';ctx.lineWidth=1.1;ctx.beginPath();ctx.moveTo(p[3][0][0]*2,p[3][0][1]*2);for(const q of p[3])ctx.lineTo(q[0]*2,q[1]*2);ctx.lineTo(x,y);ctx.stroke();}
    ctx.beginPath();ctx.arc(x,y,held?2.2:1.9,0,Math.PI*2);if(held){ctx.strokeStyle='#ffcb79';ctx.lineWidth=1;ctx.stroke();}else{ctx.fillStyle='#77ffc3';ctx.fill();}
  }
  if($('remoteRegions').checked)for(const [i,r] of f.regions.entries()){ctx.strokeStyle=r[4]==='Darker'?'#ffcd8b':'#c3e8ff';ctx.setLineDash([4,4]);ctx.strokeRect(r[0]*2,r[1]*2,r[2]*2,r[3]*2);ctx.setLineDash([]);ctx.font='bold 10px system-ui';ctx.fillStyle='#0a1524ce';ctx.fillRect(r[0]*2,Math.max(0,r[1]*2-15),75,15);ctx.fillStyle='#d2eefc';ctx.fillText('R'+(i+1)+' · '+r[4],r[0]*2+4,Math.max(11,r[1]*2-4));}
  set('remoteLabel',f.source==='simulation'?'REMOTE SIMULATION — NOT LIVE SKY':'LIVE SKY · '+(f.lowLight?'LOW LIGHT':'CAMERA'));
  set('remoteMetrics',f.points.length+' visible / '+(f.locked??'—')+' locked · '+(f.held??'—')+' held · '+(f.speed==null?'—':Number(f.speed).toFixed(1)+' px/s')+' · '+(f.coverage==null?'—':Number(f.coverage).toFixed(0)+'% cloud-like area'));
}
$('pairOpen').onclick=open;
$('pairHide').onclick=()=>{if(state==='streaming'&&role==='camera'){open();set('pairStatus','Camera is sharing. Disconnect before hiding the panel.');return;}show('pairPanel',false);};
$('createViewer').onclick=async()=>{if(connecting||session)return;connecting=true;role='viewer';updateUI('Creating a private viewer session…');try{const s=await request('create',{method:'POST',data:{},auth:false});set('pairCode',s.code);const link=location.origin+'/#pair='+s.code;try{drawQR($('pairQR'),link);show('pairQR',true);}catch{show('pairQR',false);}connecting=false;begin(s);}catch(e){connecting=false;reset(e.message);}};
$('cameraRole').onclick=()=>{role='camera';updateUI();$('pairCodeInput').focus();};
$('joinPair').onclick=async()=>{const code=$('pairCodeInput').value.replace(/\s|-/g,'').toUpperCase();if(!/^[A-Z2-9]{8}$/.test(code)){set('pairStatus','Enter the viewer’s 8-character pairing code.');return;}if(connecting||session)return;connecting=true;updateUI('Requesting connection…');try{const s=await request('join',{method:'POST',data:{code},auth:false});connecting=false;begin(s);}catch(e){connecting=false;role='camera';updateUI(e.message);}};
$('pairCodeInput').addEventListener('keydown',e=>{if(e.key==='Enter')$('joinPair').click();});
$('copyCode').onclick=async()=>{try{await navigator.clipboard.writeText($('pairCode').textContent);set('pairStatus','Pairing code copied. Send only to your intended camera device.');}catch{set('pairStatus','Copy the visible code manually.');}};
$('acceptPair').onclick=async()=>{if(!session||state!=='requested')return;try{const j=await request('accept',{method:'POST',data:{}});state=j.state;session.expiresAt=j.expiresAt;updateUI();}catch(e){updateUI(e.message);}};
$('startShare').onclick=async()=>{if(!session||state!=='paired'||!['camera','demo'].includes(source))return;try{const j=await request('start',{method:'POST',data:{}});state=j.state;updateUI();lastSend=0;}catch(e){updateUI(e.message);}};
$('endPair').onclick=()=>disconnect();
for(const id of ['remotePoints','remoteTrails','remoteRegions','remoteBright'])$(id).addEventListener('input',drawViewer);
$('remoteFullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await canvas.parentElement.requestFullscreen();}catch{set('remoteLabel','Fullscreen unavailable on this device');}};
window.addEventListener('visibilitychange',()=>{if(document.hidden&&role==='camera'&&session&&state==='streaming')disconnect('Sharing stopped because the camera tab was hidden.');});
window.addEventListener('pagehide',()=>{if(session){const s=session;session=null;fetch('/api/pair/close',{method:'POST',headers:{...authHeaders(s),'Content-Type':'application/json'},body:'{}',keepalive:true}).catch(()=>{});}});
const hashCode=location.hash.match(/^#pair=([A-Za-z2-9]{8})$/);if(hashCode){history.replaceState(null,'',location.pathname+location.search);open();role='camera';$('pairCodeInput').value=hashCode[1].toUpperCase();updateUI('QR recognized. Request a connection, then wait for viewer approval.');}
export function setPairSource(next){source=next;if(session&&role==='camera'&&state==='streaming'&&next==='idle'){disconnect('Sharing stopped because the sky camera was stopped.');return;}updateUI();}
export function prepareShareFrame(base){if(!session||role!=='camera'||state!=='streaming'||sendBusy||Date.now()-lastSend<400||document.hidden)return false;shareCtx.drawImage(base,0,0,480,270);return true;}
export async function offerShareFrame(result,mode,lowLight){
  if(!session||role!=='camera'||state!=='streaming'||sendBusy||Date.now()-lastSend<400||document.hidden)return;
  sendBusy=true;lastSend=Date.now();const v=version;
  try{
    const jpeg=shareCanvas.toDataURL('image/jpeg',.65).split(',')[1];const payload={jpeg,points:result.points.map(p=>[p.x,p.y,p.held?1:0,(p.trail||[]).slice(-8).filter(q=>result.mask[q.y*320+q.x]).map(q=>[q.x,q.y])]),regions:result.regions.map(r=>[r.x,r.y,r.w,r.h,r.appearance]),source:mode==='demo'?'simulation':'camera',matched:result.matched,locked:result.lockedCount,held:result.heldCount,coverage:result.coverage,speed:result.motion?.speed,agreement:result.motion?result.motion.agreement*100:null,lowLight:!!lowLight};
    await request('frame',{method:'POST',data:payload,timeout:5000});
  }catch(e){if(v===version&&e.status===401)reset('Viewer disconnected. Sharing stopped.');else if(v===version&&e.status!==429)set('pairStatus','Frame upload interrupted. Retrying while connected.');}
  finally{if(v===version)sendBusy=false;}
}
