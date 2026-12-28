const rad=x=>x*Math.PI/180;
const deg=x=>x*180/Math.PI;
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const direction=(bearing)=>['N','NE','E','SE','S','SW','W','NW'][Math.round(((bearing%360+360)%360)/45)%8];
export function rayGround(x,y,w,h,heading,elevation,fov,height){
  // Pinhole ray intersected with a horizontal plane of assumed cloud height above camera.
  const a=rad(heading),e=rad(elevation),f=w/(2*Math.tan(rad(fov)/2));
  const u=(x-w/2)/f,v=(h/2-y)/f;
  const east=Math.cos(e)*Math.sin(a)+u*Math.cos(a)-v*Math.sin(e)*Math.sin(a);
  const north=Math.cos(e)*Math.cos(a)-u*Math.sin(a)-v*Math.sin(e)*Math.cos(a);
  const up=Math.sin(e)+v*Math.cos(e);
  if(up/Math.hypot(east,north,up)<Math.sin(rad(15)))return null;
  return {east:height*east/up,north:height*north/up};
}
export function opticalProjection(m,w,h,settings){
  if(!m||m.count<12||m.agreement<.58||!settings.confirmed||m.dt<=0)return null;
  const {heading,elevation,fov,height,minutes}=settings;
  if(![heading,elevation,fov,height,minutes].every(Number.isFinite)||heading<0||heading>=360||elevation<15||elevation>90||fov<30||fov>120||height<100||height>15000)return null;
  if(m.speed<.25)return null;
  const p=rayGround(m.x-m.dx,m.y-m.dy,w,h,heading,elevation,fov,height);
  const q=rayGround(m.x,m.y,w,h,heading,elevation,fov,height);
  if(!p||!q)return null;
  const east=(q.east-p.east)/m.dt,north=(q.north-p.north)/m.dt,speed=Math.hypot(east,north)*3.6;
  if(speed>250||speed<.1)return null;
  return {start:q,end:{east:q.east+east*minutes*60,north:q.north+north*minutes*60},speed,bearing:(deg(Math.atan2(east,north))+360)%360,minutes};
}
export function mercator(lat,lon,z){
  const n=256*2**z,phi=rad(clamp(lat,-85.05112878,85.05112878));
  return {x:(lon+180)/360*n,y:(1-Math.asinh(Math.tan(phi))/Math.PI)/2*n};
}
export function offsetLocation(lat,lon,east,north){
  const newLat=lat+deg(north/6371000),newLon=lon+deg(east/(6371000*Math.max(.01,Math.cos(rad(lat)))));
  return {lat:clamp(newLat,-85,85),lon:((newLon+540)%360)-180};
}
export function imageDirection(m){if(!m||m.speed<.25)return 'Still / unclear';return ['Up','Up-right','Right','Down-right','Down','Down-left','Left','Up-left'][Math.round((Math.atan2(m.dx,-m.dy)*180/Math.PI+360)%360/45)%8];}
export function forecastIndex(data,now=Date.now()/1000){const times=data?.hourly?.time||[];if(!times.length)return -1;let i=times.findIndex(t=>t>now);return i===-1?times.length-1:Math.max(0,i-1)}
