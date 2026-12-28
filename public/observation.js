// Device geometry and quality helpers. Angles are degrees; OS orientation is not a calibrated compass.
const rad=d=>d*Math.PI/180,deg=r=>r*180/Math.PI,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const wrap=a=>(a%360+360)%360;
export const deltaAngle=(a,b)=>((a-b+540)%360)-180;
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),add=(a,b,k)=>a.map((v,i)=>v+b[i]*k),norm=a=>Math.hypot(...a);
export function cameraBasis(alpha,beta,gamma,{front=false,screen=0,declination=0}={}){
 if(![alpha,beta,gamma,screen,declination].every(Number.isFinite))return null;
 const a=rad(alpha-declination),b=rad(beta),c=rad(gamma),s=rad(screen),ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b),cc=Math.cos(c),sc=Math.sin(c);
 // W3C intrinsic Z-X'-Y''; device x right, y top, z out of display.
 const X=[ca*cc-sa*sb*sc,sa*cc+ca*sb*sc,-cb*sc],Y=[-sa*cb,ca*cb,sb],Z=[ca*sc+sa*sb*cc,sa*sc-ca*sb*cc,cb*cc];
 const forward=Z.map(v=>v*(front?1:-1)),right=add(X.map(v=>v*Math.cos(s)),Y,Math.sin(s)).map(v=>v*(front?-1:1)),up=add(Y.map(v=>v*Math.cos(s)),X,-Math.sin(s));
 const azimuth=Math.hypot(forward[0],forward[1])<.025?null:wrap(deg(Math.atan2(forward[0],forward[1])));
 const elevation=deg(Math.asin(clamp(forward[2],-1,1)));
 const roll=Math.abs(elevation)>88.5?null:deg(Math.atan2(right[2],up[2]));
 return {forward,right,up,azimuth,elevation,roll};
}
export function cameraFov(baseHorizontal,zoom,aspect=16/9){
 if(!Number.isFinite(baseHorizontal)||baseHorizontal<15||baseHorizontal>150||!Number.isFinite(zoom)||zoom<1||aspect<=0)return null;
 const h=2*Math.atan(Math.tan(rad(baseHorizontal)/2)/zoom),v=2*Math.atan(Math.tan(h/2)/aspect);
 return {horizontal:deg(h),vertical:deg(v)};
}
export function skyRay(x,y,w,h,basis,fov){
 if(!basis||!fov)return null;
 const u=(x/w*2-1)*Math.tan(rad(fov.horizontal)/2),v=(1-y/h*2)*Math.tan(rad(fov.vertical)/2);
 const r=add(add(basis.forward,basis.right,u),basis.up,v),n=norm(r);
 return r.map(v=>v/n);
}
export function angularPoint(x,y,w,h,basis,fov){
 const r=skyRay(x,y,w,h,basis,fov);if(!r)return null;
 return {azimuth:Math.hypot(r[0],r[1])<1e-5?null:wrap(deg(Math.atan2(r[0],r[1]))),elevation:deg(Math.asin(clamp(r[2],-1,1)))};
}
export function reproject(x,y,w,h,oldBasis,newBasis,oldFov,newFov){
 const r=skyRay(x,y,w,h,oldBasis,oldFov);if(!r||!newBasis||!newFov)return null;const z=dot(r,newBasis.forward);if(z<=.1)return null;
 return {x:w/2*(1+dot(r,newBasis.right)/z/Math.tan(rad(newFov.horizontal)/2)),y:h/2*(1-dot(r,newBasis.up)/z/Math.tan(rad(newFov.vertical)/2))};
}
export function rotationDegrees(a,b){if(!a||!b)return null;return Math.max(deg(Math.acos(clamp(dot(a.forward,b.forward),-1,1))),deg(Math.acos(clamp(dot(a.up,b.up),-1,1))));}
export class Acquisition {
 constructor(){this.reset();}
 reset(){this.last=0;this.best=null;this.bad=0;this.good=0;this.state='Searching for clouds';this.direction=1;}
 next({now,zoom,min=1,max=4,quality=0,active=0,visible=true}){
  if(now-this.last<1500)return zoom;this.last=now;
  if(!visible){this.state='Insufficient visibility';return zoom;}
  if(!this.best||quality>this.best.quality+.04)this.best={zoom,quality};
  const good=active>=30&&quality>=.35;this.good=good?this.good+1:0;this.bad=good?0:this.bad+1;
  if(this.good>=2){this.state='Tracking · zoom stabilized';return zoom;}
  if(this.bad<2)return zoom;
  if(this.best&&zoom>this.best.zoom+.1&&quality<this.best.quality*.58){this.direction=-1;this.state='Recovering last useful zoom';return this.best.zoom;}
  if(zoom>=max-.01)this.direction=-1;if(zoom<=min+.01&&this.direction<0){this.direction=1;this.best=null;}
  this.state=this.direction>0?'Automatically zooming':'Recovering tracking · widening';
  return clamp(zoom+this.direction*Math.max(.08,zoom*.14),min,max);
 }
}
export function frameSharpness(data,w,h){let sum=0,n=0;for(let y=2;y<h-2;y+=3)for(let x=2;x<w-2;x+=3){let i=(y*w+x)*4;sum+=Math.abs(4*data[i]-data[i-4]-data[i+4]-data[i-w*4]-data[i+w*4]);n++;}return n?sum/n:0;}
export function confidence(result){if(!result?.validSky||!result.lockedCount)return 0;return Math.round(100*Math.min(1,result.matched/Math.max(12,result.lockedCount))*(result.motion?.agreement??0));}
export class OrientationMonitor {
 constructor(onChange=()=>{}){this.onChange=onChange;this.enabled=false;this.value=null;this.motion=null;this.screen=0;this.declination=null;this.front=false;this.lastAbsolute=0;this.generation=0;this.orientation=this.orientation.bind(this);this.motionEvent=this.motionEvent.bind(this);}
 async start(){
  if(this.enabled)return true;
  if(typeof DeviceOrientationEvent==='undefined')return false;const generation=++this.generation;
  try{if(typeof DeviceOrientationEvent.requestPermission==='function'&&await DeviceOrientationEvent.requestPermission()!=='granted')return false;}catch{return false;}
  if(generation!==this.generation)return false;this.enabled=true;window.addEventListener('deviceorientationabsolute',this.orientation);window.addEventListener('deviceorientation',this.orientation);
  try{if(typeof DeviceMotionEvent!=='undefined'&&(typeof DeviceMotionEvent.requestPermission!=='function'||await DeviceMotionEvent.requestPermission()==='granted')&&generation===this.generation)window.addEventListener('devicemotion',this.motionEvent);}catch{}
  return true;
 }
 stop(){this.generation++;if(this.enabled){window.removeEventListener('deviceorientationabsolute',this.orientation);window.removeEventListener('deviceorientation',this.orientation);window.removeEventListener('devicemotion',this.motionEvent);}this.enabled=false;this.value=null;this.motion=null;this.lastAbsolute=0;this.onChange(null);}
 motionEvent(e){const g=e.accelerationIncludingGravity,r=e.rotationRate;this.motion={time:Date.now(),gravity:g&&[g.x,g.y,g.z].every(Number.isFinite)?Math.hypot(g.x,g.y,g.z):null,rotation:r&&[r.alpha,r.beta,r.gamma].every(Number.isFinite)?Math.hypot(r.alpha,r.beta,r.gamma):null};}
 orientation(e){
  const absolute=e.absolute===true||Number.isFinite(e.webkitCompassHeading);const t=Date.now();
  if(absolute)this.lastAbsolute=t;else if(t-this.lastAbsolute<1500)return;
  // iOS top-edge heading is not a full calibrated world-frame rotation; only absolute alpha is trusted for optical azimuth.
  if(![e.alpha,e.beta,e.gamma].every(Number.isFinite))return;
  const screen=globalThis.screen?.orientation?.angle??window.orientation??0;
  const b=cameraBasis(e.alpha,e.beta,e.gamma,{front:this.front,screen,declination:this.declination??0});
  const accuracy=Number.isFinite(e.webkitCompassAccuracy)&&e.webkitCompassAccuracy>=0?e.webkitCompassAccuracy:null;
  const moving=this.motion&&t-this.motion.time<1200&&(this.motion.rotation>12||Math.abs((this.motion.gravity??9.81)-9.81)>2);
  const georef=e.absolute===true;this.value={...b,azimuth:georef?b.azimuth:null,time:t,absolute:georef,reference:georef?(this.declination===null?'OS absolute north · reference unverified':'Manually corrected north'):'Relative orientation only',accuracy,reliability:moving?'moving':georef&&!(accuracy!==null&&accuracy>30)?'provisional':'limited',moving:!!moving,rotation:this.motion?.rotation??null,gravity:this.motion?.gravity??null,screen};
  this.onChange(this.value);
 }
 recent(){return this.value&&Date.now()-this.value.time<2500?this.value:null;}
}
