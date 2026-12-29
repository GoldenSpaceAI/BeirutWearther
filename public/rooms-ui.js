import {encodeJPEG,observationFields,loadJPEG} from './room-stream.js';
import {drawQR} from './qr.js';
import {instrumentTelemetry,setZoom,applyHardware} from './instrument.js';
import {setRemoteFusion} from './satellite-ui.js';
import {direction} from './science.js';
import {recordObservation} from './replay.js';
const $=id=>document.getElementById(id),set=(id,v)=>{$(id).textContent=v;};
let room=null,role=null,approved=false,sharing=false,source='idle',poll=null,epoch=0,busy=false,frameBusy=false,lastFrame=0,lastTelemetry=0,localConsent=false,selected=null,devices=new Map(),commandBusy=false,lastCommand=0,callbacks={},active=false;
let streamEpoch=null,revision=0,transitioning=false,snapshot=null,snapshotAt=0,lastSent=0,transferError='',lastViewed=0;
const snapshotCanvas=document.createElement('canvas');snapshotCanvas.width=480;snapshotCanvas.height=270;const sx=snapshotCanvas.getContext('2d');
const frameCanvas=document.createElement('canvas');frameCanvas.width=480;frameCanvas.height=270;const fx=frameCanvas.getContext('2d');
const headers=(s=room)=>s?{'Authorization':'Bearer '+s.token,'X-Room-Id':s.roomId,...(s.deviceId?{'X-Device-Id':s.deviceId}:{})}:{};
async function request(op,{method='GET',data,device,after,s=room,timeout=6000}={}){
 const q=new URLSearchParams();if(device)q.set('device',device);if(after!==undefined)q.set('after',String(after));
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{const r=await fetch('/api/rooms/'+op+(q.toString()?'?'+q:''),{method,headers:{...headers(s),...(data!==undefined?{'Content-Type':'application/json'}:{})},body:data===undefined?undefined:JSON.stringify(data),signal:controller.signal,cache:'no-store'});
 if(r.status===204)return null;const res=await r.json();if(!r.ok)throw Object.assign(Error(res.error||'Room request failed'),{status:r.status});return res;}finally{clearTimeout(timer);}
}
function status(s){set('roomStatus',s);}
function updateUI(){
 $('roomCreate').hidden=!!room||role==='accessory';$('roomJoinBox').hidden=!!room||role==='host';$('roomCodeBox').hidden=!room||room.role!=='host';$('roomLeave').hidden=!room;
 $('accessoryOptions').hidden=role!=='accessory';$('roomShare').disabled=!room||!approved||sharing||transitioning;$('roomShare').textContent=source==='idle'?'Start camera & share':'Start sharing sky view';$('roomStopShare').disabled=!sharing;
 $('roomCards').hidden=role!=='host';$('remoteControls2').hidden=role!=='host'||!selected;
 $('roomShareIndicator').hidden=!sharing;$('roomShareIndicator').textContent=lastViewed?'● HOST RECEIVING':'● SHARING AUTHORIZED';
 $('roomTransferStatus').hidden=role!=='accessory';if(role==='accessory')set('roomTransferStatus',transferError||(!sharing?'Camera stream not shared':lastViewed?'Host displayed frame #'+lastViewed+' · latest sent #'+lastSent:lastSent?'Sent frame #'+lastSent+' · waiting for host display':'Waiting to send first camera image…'));
}
function renderCode(){
 if(!room?.code)return;set('roomCode',room.code);set('roomExpiry','Expires '+new Date(room.codeExpires).toLocaleTimeString());
 try{drawQR($('roomQR'),location.origin+'/#room='+room.code);}catch{set('roomExpiry','QR unavailable; use the room code.');}
}
function startPoll(){clearInterval(poll);poll=setInterval(tick,850);tick();}
function reset(message){epoch++;revision++;transitioning=false;streamEpoch=null;snapshot=null;lastSent=lastViewed=0;transferError='';clearInterval(poll);poll=null;room=null;approved=false;sharing=false;localConsent=false;busy=false;frameBusy=false;lastCommand=0;lastFrame=0;lastTelemetry=0;selected=null;devices.clear();$('roomCards').replaceChildren();setRemoteFusion(null);status(message);updateUI();}
async function leave(message='Disconnected'){
 const s=room;reset(message);if(s)try{await request('close',{method:'POST',data:{},s});}catch{}
}
async function create(){
 if(room||busy)return;busy=true;status('Creating private room…');try{const next=await request('create',{method:'POST',data:{},s:null});room=next;role='host';renderCode();updateUI();status('Room created. Waiting for accessory devices to request connection.');startPoll();}catch(e){status(e.message);}finally{busy=false;}
}
async function join(){
 if(room||busy)return;const code=$('roomCodeInput').value.replace(/\s|-/g,'').toUpperCase();if(!/^[A-Z2-9]{8}$/.test(code)){status('Enter the eight-character room code.');return;}
 busy=true;status('Requesting connection…');try{room=await request('join',{method:'POST',data:{code},s:null});role='accessory';updateUI();status('Request submitted. Wait for host approval.');startPoll();}catch(e){status(e.message);}finally{busy=false;}
}
function telemetry(){return instrumentTelemetry({shareLocation:$('roomLocation').checked,controls:$('roomControlConsent').checked&&localConsent});}
async function share(remote=false){
 if(!room||role!=='accessory'||!approved||sharing||transitioning||document.hidden)return;
 if(remote===true&&(source==='idle'||!localConsent))return;
 const e=epoch,r=++revision;transitioning=true;localConsent=true;transferError='';updateUI();
 try{
  if(source==='idle'){status('Requesting camera permission…');await callbacks.startCamera?.();}
  if(e!==epoch||r!==revision||!localConsent||document.hidden)return;
  if(source==='idle')throw Error('Camera did not start. Grant camera permission and try again.');
  const next=await request('start',{method:'POST',data:{}});
  if(e!==epoch||r!==revision||document.hidden){if(e===epoch)await request('stop',{method:'POST',data:{}}).catch(()=>{});return;}
  streamEpoch=next.streamEpoch;sharing=true;lastSent=lastViewed=0;lastFrame=0;snapshot=null;transferError='';status('Sharing authorized · waiting for first image');pumpFrame();
 }catch(err){if(e===epoch&&r===revision){localConsent=false;transferError=err.message;status(err.message);}}
 finally{if(e===epoch&&r===revision){transitioning=false;updateUI();}}
}
async function stopShare(message='Sharing stopped',keepConsent=false){
 revision++;transitioning=false;sharing=false;streamEpoch=null;snapshot=null;lastSent=lastViewed=0;transferError='';if(!keepConsent)localConsent=false;updateUI();status(message);if(room&&approved)try{await request('stop',{method:'POST',data:{}});}catch{}
}
function card(d){
 const el=document.createElement('article');el.className='device-card';const h=document.createElement('div');h.className='device-head';const title=document.createElement('strong');title.textContent='Accessory '+(devices.size+1);const tag=document.createElement('span');tag.className='pill';h.append(title,tag);
 const c=document.createElement('canvas');c.width=640;c.height=360;c.setAttribute('aria-label','Remote sky observation');const info=document.createElement('p');info.className='muted small';const actions=document.createElement('div');actions.className='button-row';
 const approve=document.createElement('button');approve.className='button primary';approve.textContent='Approve';approve.onclick=()=>request('approve',{method:'POST',data:{},device:d.id}).catch(e=>status(e.message));
 const choose=document.createElement('button');choose.className='button';choose.textContent='Select camera';choose.onclick=()=>{selected=d.id;updateRemoteControls();setRemoteFusion(devices.get(d.id)?.data?.telemetry??null);};
 const remove=document.createElement('button');remove.className='button danger';remove.textContent='Disconnect';remove.onclick=()=>request('remove',{method:'POST',data:{},device:d.id}).catch(e=>status(e.message));
 actions.append(approve,choose,remove);el.append(h,c,info,actions);$('roomCards').append(el);
 const obj={el,tag,c,info,approve,choose,remove,seq:0,data:d,frame:null,reading:false,image:null};devices.set(d.id,obj);drawDevice(obj);return obj;
}
function drawDevice(o){
 const g=o.c.getContext('2d'),f=o.frame;g.fillStyle='#0a1524';g.fillRect(0,0,640,360);
 if(!f||!o.image){g.fillStyle='#a5b8ca';g.font='16px system-ui';g.textAlign='center';g.fillText('Awaiting fresh camera frames',320,180);return;}
 g.filter='brightness('+Number($('hostBrightness').value)/100+')';g.drawImage(o.image,0,0,640,360);g.filter='none';
 if($('hostPoints').checked)for(const p of f.points){if($('hostTrails').checked&&p[3].length){g.strokeStyle='#6bffb5a0';g.beginPath();for(const [i,t] of [...p[3],p].entries())i?g.lineTo(t[0]*2,t[1]*2):g.moveTo(t[0]*2,t[1]*2);g.stroke();}g.fillStyle=p[2]?'#ffcb79':'#69ffb5';g.beginPath();g.arc(p[0]*2,p[1]*2,2,0,Math.PI*2);g.fill();}
 if($('hostRegions').checked){g.strokeStyle='#c3e8ff';for(const r of f.regions)g.strokeRect(r[0]*2,r[1]*2,r[2]*2,r[3]*2);}
 g.font='bold 13px system-ui';g.textAlign='left';g.fillStyle='#081521dd';g.fillRect(8,8,Math.min(624,340),26);g.fillStyle='#fff';const o1=f.telemetry?.orientation;g.fillText((f.source==='simulation'?'SIMULATED SKY':'ACCESSORY SKY')+'  ·  '+(Number.isFinite(o1?.azimuth)?Math.round(o1.azimuth)+'° '+direction(o1.azimuth):'Heading unavailable')+'  '+(Number.isFinite(o1?.elevation)?'EL '+Math.round(o1.elevation)+'°':''),14,25);
}
async function readFrame(id,obj){
 if(obj.reading)return;obj.reading=true;const e=epoch;
 try{const f=await request('frame',{device:id,after:obj.seq,timeout:5000});if(!f||e!==epoch)return;const img=await loadJPEG(f.jpeg);if(e!==epoch||!devices.has(id)||!obj.data.publishing||f.streamEpoch!==obj.data.streamEpoch)return;obj.seq=f.sequence;obj.frame=f;obj.image=img;obj.error='';drawDevice(obj);obj.tag.textContent='RECEIVING';await request('viewed',{method:'POST',device:id,data:{streamEpoch:f.streamEpoch,sequence:f.sequence}});
 if(Date.now()-(obj.lastRecord||0)>10000){obj.lastRecord=Date.now();recordObservation({type:'remote optical',source:f.source,time:new Date(f.received).toISOString(),device:id,points:f.points.map(p=>({id:p[4],x:p[0],y:p[1],held:!!p[2],trail:p[3].map(q=>({x:q[0],y:q[1]}))})),coverage:f.coverage,confidence:f.telemetry?.confidence,matched:f.matched,motion:{speed:f.speed},orientation:f.telemetry?.orientation});}}
 catch(err){if(e===epoch){if(err.status===401)reset('Room expired or disconnected.');else if(err.status!==409)obj.error='Frame interrupted · retrying';}}finally{obj.reading=false;}
}
function updateRemoteControls(){
 const d=devices.get(selected)?.data,tele=d?.telemetry;updateUI();set('selectedAccessory',d?'Selected camera · '+(d.sharing?'Receiving observations':'Not streaming'):'No camera selected');
 set('remoteDiagnostics',tele?'Zoom '+(tele.zoom??'—')+'× · Battery '+(tele.battery??'—')+'% · '+(tele.orientation?.reliability??'orientation unavailable')+' · '+(tele.controls?'Host controls allowed':'Host controls not enabled'):'No hardware diagnostics available');
 const group=$('hostHardwareControls');const keys=Object.keys(tele?.capabilities||{}),signature=selected+':'+keys.join(',')+':'+!!tele?.controls;
 if(group.dataset.signature!==signature){group.dataset.signature=signature;group.replaceChildren();if(tele?.controls)for(const key of keys){const c=tele.capabilities[key],label=document.createElement('label'),input=document.createElement('input');label.textContent=key;input.type='range';input.min=c.min;input.max=c.max;input.step=c.step||.1;input.value=key==='zoom'?tele.zoom??c.min:(c.min+c.max)/2;input.onchange=()=>command(key,Number(input.value));label.append(input);group.append(label);}}
 for(const b of $('remoteControls2').querySelectorAll('[data-command]'))b.disabled=!d?.approved||(b.dataset.command!=='stop'&&!tele?.controls);
 set('commandStatus',d?.commandStatus?'Accessory: '+(d.commandStatus.ok?'confirmed · ':'rejected · ')+d.commandStatus.message:'No command result yet');
}
async function command(key,value){if(!selected)return;try{await request('command',{method:'POST',device:selected,data:{key,value}});set('commandStatus','Command queued · waiting for accessory acknowledgement');}catch(e){set('commandStatus',e.message);}}
async function execute(c){
 if(c.key==='stop'){await stopShare('Host paused remote observations. Local camera stays on until you stop it.',localConsent&&$('roomControlConsent').checked);return true;}
 if(!localConsent||!$('roomControlConsent').checked)return false;
 if(c.key==='start'){if(source==='idle')return false;if(!sharing)await share(true);return sharing;}
 if(c.key==='zoom'){$('autoZoom').checked=false;return setZoom(c.value);}
 if(c.key==='reset'){callbacks.reset?.();return true;}
 if(c.key==='detection'){$('detectionMode').value=c.value;$('detectionMode').dispatchEvent(new Event('change'));return true;}
 if(['autoZoom','autoExposure','trails','regions','mask','raw'].includes(c.key)){const e=$(c.key==='raw'?'rawFeed':c.key);e.checked=c.value;e.dispatchEvent(new Event('change'));return true;}
 return applyHardware(c.key,c.value);
}
async function tick(){
 if(!room||busy)return;busy=true;const e=epoch,r=revision;
 try{
  const data=await request('state');if(e!==epoch)return;
  if(role==='host'){
   const present=new Set(data.devices.map(d=>d.id));
   for(const [id,obj] of devices)if(!present.has(id)){obj.el.remove();devices.delete(id);if(selected===id)selected=null;}
   for(const d of data.devices){
    const obj=devices.get(d.id)||card(d);if(obj.data.streamEpoch!==d.streamEpoch||!d.publishing||!d.sharing){if(obj.frame){obj.frame=null;obj.image=null;drawDevice(obj);}}obj.data=d;obj.approve.hidden=d.approved;obj.choose.disabled=!d.approved;obj.tag.textContent=d.age>12000?'INTERRUPTED':d.sharing&&obj.frame?'RECEIVING':obj.error&&d.publishing?'RETRYING FRAME':d.publishing?'AWAITING FRAME':d.approved?'APPROVED · AWAITING STREAM':'REQUESTED';
    const t=d.telemetry,o=t?.orientation;obj.info.textContent=(d.sharing&&obj.frame?obj.frame.matched+' matches · '+obj.frame.locked+' locked · ':'')+(Number.isFinite(o?.azimuth)?Math.round(o.azimuth)+'° '+direction(o.azimuth)+' · ':'')+(Number.isFinite(o?.elevation)?'Elevation '+Math.round(o.elevation)+'° · ':'')+(Number.isFinite(t?.battery)?'Battery '+t.battery+'% · ':'')+(t?.state||'Awaiting accessory')+(d.sharing?'':' · No current stream');
    if(d.publishing){readFrame(d.id,obj);}else if(obj.frame){obj.frame=null;obj.image=null;drawDevice(obj);}
    if(!selected&&d.approved)selected=d.id;
   }
   status(data.devices.length?'Room active · '+[...devices.values()].filter(o=>o.data.sharing&&o.frame).length+' receiving / '+data.devices.length+' accessories':'Room active · waiting for accessory');
   updateRemoteControls();setRemoteFusion(devices.get(selected)?.data?.telemetry??{mode:'idle'});if(Date.now()>room.codeExpires)set('roomExpiry','Code expired · renew to add devices.');
  }else{
   approved=data.approved;if(r===revision&&!transitioning&&sharing&&!data.sharing){sharing=false;localConsent=false;status('Stream paused during interruption. Start sharing again locally.');}
   else if(r===revision&&!transitioning){if(sharing)lastViewed=data.viewedAge!==null&&data.viewedAge<8000?data.viewedSeq:0;status(!approved?'Waiting for host approval':!data.hostOnline?'Host temporarily interrupted':sharing?(lastViewed?'Host receiving camera images':'Sharing authorized · awaiting host image confirmation'):'Approved · press Start camera & share (or share your active camera)');}
   if(approved&&Date.now()-lastTelemetry>3000){lastTelemetry=Date.now();await request('telemetry',{method:'POST',data:telemetry()});}
   if(!commandBusy&&approved){const c=data.commands?.find(c=>c.id>lastCommand);if(c){commandBusy=true;let ok=false;try{if(Date.now()-c.at<30000)ok=await execute(c);}catch{}lastCommand=c.id;commandBusy=false;await request('ack',{method:'POST',data:{id:c.id,ok,message:ok?c.key+' applied':c.key+' unavailable, stale or not permitted'}});}}
  }
  updateUI();
 }catch(err){if(e===epoch){if(err.status===401)reset('Room expired or disconnected. Rejoin using a new code.');else {status('Connection interrupted · retrying automatically');if(role==='host')for(const obj of devices.values()){obj.tag.textContent='INTERRUPTED';obj.frame=null;obj.image=null;drawDevice(obj);}}}}
 finally{if(e===epoch)busy=false;}
}
// Save a paired image/overlay snapshot when the tracker runs. An independent
// pump sends fresh camera images even if segmentation fails or tracking stalls.
export function attachRoomFrame(canvas,result,mode){
 if(!sharing||document.hidden||Date.now()-snapshotAt<450)return;
 try{sx.drawImage(canvas,0,0,480,270);snapshot=observationFields(result);snapshotAt=Date.now();}catch{snapshot=null;}
}
async function pumpFrame(){
 if(!room||role!=='accessory'||!sharing||frameBusy||document.hidden||Date.now()-lastFrame<500)return;
 frameBusy=true;lastFrame=Date.now();const e=epoch,r=revision;
 try{
  let fields;
  if(snapshot&&Date.now()-snapshotAt<1500){fx.drawImage(snapshotCanvas,0,0,480,270);fields=snapshot;}
  else if(source==='camera'){
   const v=$('video');if(v.readyState<2||!v.srcObject||!v.videoWidth)throw Error('Waiting for camera image');
   const scale=Math.min(v.videoWidth/480,v.videoHeight/270),w=480*scale,h=270*scale;fx.drawImage(v,(v.videoWidth-w)/2,(v.videoHeight-h)/2,w,h,0,0,480,270);fields=observationFields(null);
  }else throw Error('Waiting for observation image');
  const payload={...fields,jpeg:encodeJPEG(frameCanvas),streamEpoch,source:source==='demo'?'simulation':'camera',telemetry:telemetry()};
  const sent=await request('frame',{method:'POST',data:payload,timeout:6500});
  if(e===epoch&&r===revision){lastSent=sent.sequence;transferError='';}
 }catch(err){if(e===epoch&&r===revision){if(err.status===401)reset('Room expired or disconnected.');else if(err.status===409){sharing=false;localConsent=false;transferError='Sharing paused; restart locally.';}else if(err.status!==429)transferError=(err.message||'Frame upload interrupted')+' · retrying';}}
 finally{if(e===epoch){frameBusy=false;updateUI();}}
}
export function setRoomSource(next){source=next;if(next==='idle'&&(sharing||localConsent))stopShare('Camera stopped · sharing ended');updateUI();}
export function setRoomRole(next){if(room&&room.role!==next){leave('Mode changed · room closed');}role=next;active=true;updateUI();if(!room)status(next==='host'?'Create a private room to connect up to three cameras.':'Enter a host room code, or scan the host QR.');}
export function deactivateRooms(){if(room)leave('Observation mode changed · disconnected');active=false;}
export function setupRooms(opts){
 callbacks=opts;setInterval(pumpFrame,600);$('roomCreate').onclick=create;$('roomJoin').onclick=join;$('roomLeave').onclick=()=>leave();$('roomShare').onclick=share;$('roomStopShare').onclick=()=>stopShare();
 $('roomRenew').onclick=async()=>{try{Object.assign(room,await request('renew',{method:'POST',data:{}}));renderCode();}catch(e){status(e.message);}};
 $('roomCopy').onclick=async()=>{try{await navigator.clipboard.writeText(room.code);status('Code copied');}catch{status('Select and copy the code manually');}};
 for(const id of ['hostPoints','hostTrails','hostRegions','hostBrightness'])$(id).oninput=()=>{for(const obj of devices.values())drawDevice(obj);};
 for(const b of $('remoteControls2').querySelectorAll('[data-command]'))b.onclick=()=>command(b.dataset.command,b.dataset.value==='true'?true:b.dataset.value==='false'?false:b.dataset.value||true);
 window.addEventListener('visibilitychange',()=>{if(document.hidden&&role==='accessory'&&(sharing||localConsent))stopShare('Sharing stopped because the accessory tab was hidden.');});
 window.addEventListener('pagehide',()=>{if(room){fetch('/api/rooms/close',{method:'POST',headers:{...headers(),'Content-Type':'application/json'},body:'{}',keepalive:true}).catch(()=>{});}});
 const m=location.hash.match(/^#room=([A-Za-z2-9]{8})$/);if(m){history.replaceState(null,'',location.pathname+location.search);opts.mode('accessory');$('roomCodeInput').value=m[1].toUpperCase();status('QR recognized. Request a connection; camera remains off until you start it.');}
 updateUI();
}
