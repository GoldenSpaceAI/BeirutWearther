import {Acquisition,OrientationMonitor,cameraFov,reproject,rotationDegrees,frameSharpness,confidence,angularPoint} from './observation.js';
import {direction} from './science.js';
const $=id=>document.getElementById(id),set=(id,v)=>{const e=$(id);if(e)e.textContent=v;},fmt=(v,n=1)=>Number.isFinite(v)?v.toFixed(n):'—';
const raw=document.createElement('canvas');raw.width=640;raw.height=360;const rx=raw.getContext('2d',{willReadFrequently:true});const smallRaw=document.createElement('canvas');smallRaw.width=320;smallRaw.height=180;const sm=smallRaw.getContext('2d',{willReadFrequently:true});
const acq=new Acquisition();
let track=null,cap={},zoom=1,digital=1,minimum=1,maximum=3,hardware=false,busy=false,previous=null,zoomChanged=false,mode='idle',lastResult=null,lastQuality=0,currentFov=null,gps=null,battery=null,angularHistory=[];
const monitor=new OrientationMonitor(updateCompass);
const allowed=['zoom','exposureCompensation','brightness','contrast','focusDistance','colorTemperature','sharpness','iso'];
function caps(t){try{return t?.getCapabilities?.()||{};}catch{return {};}}
function settings(t){try{return t?.getSettings?.()||{};}catch{return {};}}
function validRange(c){return c&&Number.isFinite(c.min)&&Number.isFinite(c.max)&&c.max>c.min;}
function fov(){const base=$('fovVerified')?.checked?Number($('baseFov').value):null;return cameraFov(base,hardware?zoom/minimum:digital);}
function updateCompass(o=monitor.recent()){
 const e=$('compassOverlay');if(!e)return;const h=o?.azimuth;
 set('compassHeading',Number.isFinite(h)?fmt(h,0)+'° '+direction(h):'Heading unavailable');set('compassElevation',Number.isFinite(o?.elevation)?'EL '+fmt(o.elevation)+'°':'EL —');set('compassRoll',Number.isFinite(o?.roll)?'ROLL '+fmt(o.roll)+'°':'ROLL —');
 $('compassNeedle').style.transform='rotate('+ (Number.isFinite(h)?-h:0)+'deg)';set('orientationState',o?o.reliability+' · '+o.reference:'Orientation unavailable or not enabled');set('orientationDetail',o?'OS sensor fusion · compass accuracy '+fmt(o.accuracy,0)+'° · gyro '+fmt(o.rotation)+'°/s · gravity '+fmt(o.gravity)+' m/s² · screen '+o.screen+'°':'No fresh orientation sample');
}
export async function enableOrientation(){
 monitor.declination=$('declinationConfirmed').checked?Number($('declination').value):null;
 if(!await monitor.start()){set('orientationState','Orientation permission denied or unsupported');return false;}
 set('orientationState','Calibrating · move device slowly; stay away from magnetic interference');return true;
}
export function updateGPS(p){gps=p&&p.device?{lat:p.lat,lon:p.lon,accuracy:p.accuracy,time:Date.now()}:null;set('instrumentLocation',gps?'Local GPS '+fmt(gps.lat,4)+'°, '+fmt(gps.lon,4)+'° · reported accuracy ±'+fmt(gps.accuracy,0)+' m':'GPS unavailable');}
export async function attachInstrument(t){
 track=t;cap=caps(t);hardware=validRange(cap.zoom)&&typeof t.applyConstraints==='function';minimum=hardware?Math.max(.1,cap.zoom.min):1;maximum=hardware?cap.zoom.max:3;zoom=minimum;digital=1;previous=null;acq.reset();mode='camera';monitor.front=settings(t).facingMode==='user'||$('cameraFacing').value==='user';
 if(hardware){try{await t.applyConstraints({advanced:[{zoom:minimum}]});const reported=settings(t).zoom;if(!Number.isFinite(reported))throw Error('Zoom not confirmed');zoom=reported;}catch{hardware=false;minimum=1;maximum=3;zoom=1;}}
 if(track!==t)return;
 $('zoomRange').min=minimum;$('zoomRange').max=maximum;$('zoomRange').step=hardware?Math.max(.01,cap.zoom.step||.1):.05;$('zoomRange').value=zoom;
 set('zoomInfo',fmt(zoom,2)+'× · '+(hardware?'camera-reported zoom; optical mechanism not exposed':'digital crop (no added resolution)'));
 const list=$('hardwareControls');list.replaceChildren();let count=0;
 for(const k of allowed.slice(1)){if(!validRange(cap[k]))continue;count++;const label=document.createElement('label'),input=document.createElement('input');label.textContent=k.replace(/([A-Z])/g,' $1');input.type='range';input.min=cap[k].min;input.max=cap[k].max;input.step=cap[k].step||Math.max(.01,(cap[k].max-cap[k].min)/100);input.value=settings(t)[k]??((cap[k].min+cap[k].max)/2);input.onchange=()=>applyHardware(k,Number(input.value));label.append(input);list.append(label);}
 if(!count)list.textContent='No manual camera controls exposed by this browser.';
 try{if(navigator.getBattery)navigator.getBattery().then(b=>{if(track===t)battery=b;}).catch(()=>{});}catch{}
}
export function stopInstrument(){track=null;cap={};mode='idle';digital=1;zoom=1;busy=false;previous=null;lastResult=null;lastQuality=0;currentFov=null;angularHistory=[];monitor.stop();acq.reset();set('zoomInfo','Camera not started');set('autoState','Standby');set('fovInfo','FOV unavailable');set('hardwareStatus','Camera stopped');$('hardwareControls')?.replaceChildren();}
export function simulationInstrument(){mode='demo';previous=null;lastResult=null;currentFov=null;}
export async function applyHardware(key,value){
 const t=track;if(!t||!validRange(cap[key])||!Number.isFinite(value)||value<cap[key].min||value>cap[key].max){set('hardwareStatus','Unsupported camera setting: '+key);return false;}
 try{const a={[key]:value};if(key==='focusDistance'&&cap.focusMode?.includes('manual'))a.focusMode='manual';if(key==='colorTemperature'&&cap.whiteBalanceMode?.includes('manual'))a.whiteBalanceMode='manual';await t.applyConstraints({advanced:[a]});const actual=settings(t)[key];if(!Number.isFinite(actual)||Math.abs(actual-value)>Math.max(.1,cap[key].step||.1)){set('hardwareStatus',key+' request was not confirmed by hardware');return false;}set('hardwareStatus',key+' confirmed: '+fmt(actual,2));return track===t;}catch{set('hardwareStatus','Camera rejected '+key);return false;}
}
export async function setZoom(v){
 if(mode!=='camera'||busy)return false;
 const t=track;v=Math.max(minimum,Math.min(maximum,Number(v)));if(!Number.isFinite(v))return false;
 if(hardware){busy=true;const step=cap.zoom.step||.01,target=Math.max(minimum,Math.min(maximum,minimum+Math.round((v-minimum)/step)*step));let ok=false;try{await t.applyConstraints({advanced:[{zoom:target}]});const actual=settings(t).zoom;if(track===t&&Number.isFinite(actual)){zoomChanged=Math.abs(actual-zoom)>.005;zoom=actual;ok=true;}}catch{}finally{busy=false;}
  if(!ok){set('zoomInfo','Hardware did not confirm zoom; keeping last setting');return false;}
 }else{zoomChanged=Math.abs(v-digital)>.005;digital=v;zoom=v;}
 $('zoomRange').value=zoom;set('zoomInfo',fmt(zoom,2)+'× · '+(hardware?'camera-reported zoom':'digital crop'));return true;
}
export function drawInstrument(ctx,v){const ratio=640/360,sw=Math.min(v.videoWidth,v.videoHeight*ratio)/digital,sh=sw/ratio;ctx.drawImage(v,(v.videoWidth-sw)/2,(v.videoHeight-sh)/2,sw,sh,0,0,640,360);rx.drawImage(ctx.canvas,0,0); // Save original before any processing.
}
export function originalTrackingPixels(){sm.drawImage(raw,0,0,320,180);return sm.getImageData(0,0,320,180).data;}
export function skyPointing(){const o=monitor.recent();return !o||!Number.isFinite(o.elevation)||o.elevation>-15;}
export function rawDisplay(ctx){if(mode==='camera'){if($('rawFeed').checked)ctx.drawImage(raw,0,0);if($('rawPreviewDetails').open)$('rawPreview').getContext('2d').drawImage(raw,0,0,320,180);}}
export function geometry(){
 const o=monitor.recent(),f=fov(),p=previous;currentFov=f;previous={o,f,zoom};const changed=zoomChanged;zoomChanged=false;
 updateCompass(o);set('fovInfo',f?'Estimated FOV '+fmt(f.horizontal)+'° × '+fmt(f.vertical)+'° (user calibration)':'FOV unavailable · enter and confirm widest camera calibration');
 if(!p)return null;
 const rotation=rotationDegrees(p.o,o),moved=rotation!==null&&rotation>.35;
 const usable=p.o&&o&&p.f&&f&&rotation!==null&&rotation<18;
 const project=usable?(x,y)=>reproject(x,y,320,180,p.o,o,p.f,f):changed?(x,y)=>({x:160+(x-160)*zoom/p.zoom,y:90+(y-90)*zoom/p.zoom}):null;
 const suppress=changed||!!o?.moving||moved&&!usable||rotation!==null&&rotation>=18;
 if(suppress&&$('calibrated').checked)$('calibrated').checked=false;
 return {changed:changed||moved,project,suppressMotion:suppress};
}
export function observeInstrument(result,rgba,exposureInfo,t,source){
 lastResult=result;
 if(source==='camera'){
  const sharp=frameSharpness(rgba,320,180),q=Math.min(1,(result.activeCount/80)*.6+Math.min(1,sharp/10)*.25+(result.coverage>1?.15:0));lastQuality=q;
  if($('autoZoom').checked&&!busy&&skyPointing()&&!exposureInfo?.tooDark&&!result.validSky){if(zoom>minimum+.03)setZoom(Math.max(minimum,zoom*.85));acq.state='Searching · point camera at unobstructed sky';}
  else if($('autoZoom').checked&&!busy){const target=acq.next({now:t,zoom,min:minimum,max:maximum,quality:q,active:result.matched,visible:!exposureInfo?.tooDark});if(Math.abs(target-zoom)>.03)setZoom(target);}
  set('autoState',exposureInfo?.tooDark?'Insufficient visibility':$('autoZoom').checked?acq.state:result.activeCount?'Tracking · manual zoom':'Searching for clouds');
 }else set('autoState','Simulation · synthetic sky');
 set('opticalConfidence',confidence(result)+'% · verified flow / locked features');set('cloudDevelopment',result.lostRegions?'Region no longer resolved · '+result.lostRegions:result.changed>.5?'Cloud-like mask changed substantially':result.changed>.22?'Changing cloud-like coverage':'Similar cloud-like coverage');
 const o=monitor.recent(),f=currentFov,m=result.motion;let angle=null;
 if(source==='camera'&&m&&o&&f&&m.agreement>.6){const a=angularPoint(m.x-m.dx,m.y-m.dy,320,180,o,f),b=angularPoint(m.x,m.y,320,180,o,f);if(a&&b&&Number.isFinite(a.azimuth)&&Number.isFinite(b.azimuth)){const da=((b.azimuth-a.azimuth+540)%360-180)*Math.cos(b.elevation*Math.PI/180);angle=Math.hypot(da,b.elevation-a.elevation)/m.dt;if(o.absolute&&!o.moving){angularHistory.push({az:da/m.dt,el:(b.elevation-a.elevation)/m.dt,time:Date.now()});angularHistory=angularHistory.filter(v=>Date.now()-v.time<15000).slice(-30);}}}
 set('angularSpeed',Number.isFinite(angle)?fmt(angle,3)+'°/s (approx.)':'Unavailable');
}
function angularVelocity(){const arr=angularHistory.filter(v=>Date.now()-v.time<10000);if(arr.length<3)return null;const med=k=>arr.map(x=>x[k]).sort((a,b)=>a-b)[Math.floor(arr.length/2)];return {az:med('az'),el:med('el'),time:arr.at(-1).time};}
export function instrumentTelemetry({shareLocation=false,controls=false}={}){
 const c={};for(const k of allowed){if(validRange(cap[k]))c[k]={min:cap[k].min,max:cap[k].max,step:cap[k].step||.01};}
 if(!hardware&&mode==='camera')c.zoom={min:1,max:3,step:.05};
 return {orientation:monitor.recent(),angularVelocity:angularVelocity(),location:shareLocation&&gps?gps:null,fov:currentFov,zoom:mode==='camera'?zoom:null,battery:battery?Math.round(battery.level*100):null,capabilities:c,controls,confidence:confidence(lastResult),mode:mode==='demo'?'simulation':mode,state:$('autoState').textContent};
}
export function localFusion(){return {orientation:monitor.recent(),angularVelocity:angularVelocity(),location:gps,fov:currentFov,confidence:confidence(lastResult),mode};}
export function setupInstrument(){
 $('enableSensors').onclick=enableOrientation;$('zoomRange').onchange=e=>{$('autoZoom').checked=false;setZoom(Number(e.target.value));};
 $('autoZoom').onchange=()=>acq.reset();
 $('declinationConfirmed').onchange=()=>{monitor.declination=$('declinationConfirmed').checked?Number($('declination').value):null;};
 $('declination').onchange=$('declinationConfirmed').onchange;
 $('baseFov').onchange=()=>{$('fovVerified').checked=false;};
 window.addEventListener('visibilitychange',()=>{if(document.hidden){previous=null;}});
}
