// Fixed coarse request cells, fine local centering happens only in the browser.
export const REGIONAL_BOUNDS=[31,29,44,39];
export const KM_PER_DEG=111.195;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export function areaKey(location){
 if(!location||!Number.isFinite(location.lat)||!Number.isFinite(location.lon)||location.lat<15||location.lat>50||location.lon<15||location.lon>60)return 'regional';
 return Math.round(location.lat*2)+':'+Math.round(location.lon*2);
}
export function areaBounds(key){
 if(key==='regional')return [...REGIONAL_BOUNDS];
 if(typeof key!=='string'||!/^\d{2,3}:\d{2,3}$/.test(key))return null;
 const [y,x]=key.split(':').map(Number);if(y<30||y>100||x<30||x>120||key!==y+':'+x)return null;
 const lat=y/2,lon=x/2,dx=180/(KM_PER_DEG*Math.cos(lat*Math.PI/180)),dy=138/(KM_PER_DEG);
 return [lon-dx,lat-dy,lon+dx,lat+dy].map(v=>Number(v.toFixed(5)));
}
export function viewport(bbox,location,scale='local'){
 if(!bbox||!location||scale==='regional'||scale==='context')return {x:0,y:0,w:1,h:1};
 const km=Number(scale)||120,lat=location.lat,lon=location.lon;
 const centerX=(lon-bbox[0])/(bbox[2]-bbox[0]),centerY=(bbox[3]-lat)/(bbox[3]-bbox[1]);
 const w=clamp(km/(KM_PER_DEG*Math.cos(lat*Math.PI/180)*(bbox[2]-bbox[0])),.01,1);
 const h=clamp(km*368/480/(KM_PER_DEG*(bbox[3]-bbox[1])),.01,1);
 return {x:clamp(centerX-w/2,0,1-w),y:clamp(centerY-h/2,0,1-h),w,h};
}
export function projectGeo(lon,lat,bbox,v={x:0,y:0,w:1,h:1}){
 return {x:((lon-bbox[0])/(bbox[2]-bbox[0])-v.x)/v.w,y:((bbox[3]-lat)/(bbox[3]-bbox[1])-v.y)/v.h};
}
export function visibleStats(observation,mask,w,h,v){
 if(!observation||!mask)return null;
 const contains=(x,y)=>(x+.5)/w>=v.x&&(x+.5)/w<=v.x+v.w&&(y+.5)/h>=v.y&&(y+.5)/h<=v.y+v.h;
 let clouds=0,valid=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(!contains(x,y))continue;const i=(y*w+x)*4;if(mask[i+3]<245)continue;valid++;if(mask[i]>247&&mask[i+1]>247&&mask[i+2]>247)clouds++;}
 const points=observation.points.filter(p=>contains(p.x,p.y)),matched=points.filter(p=>p.age>0&&p.motion);
 return {coverage:valid?100*clouds/valid:null,points,matched,valid};
}
