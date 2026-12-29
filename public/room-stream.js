// The transport works without cloud matches. Bound the encoded JPEG so the server
// accepts every frame, even a noisy high-detail camera image.
export function encodeJPEG(canvas){
 for(const quality of [.68,.50,.35,.22,.12]){
  const url=canvas.toDataURL('image/jpeg',quality);
  if(url.startsWith('data:image/jpeg;base64,')&&url.length-23>=100&&url.length-23<=140000)return url.slice(23);
 }
 throw Error('Camera image exceeds relay size limit');
}
export function observationFields(result){
 if(!result)return {points:[],regions:[],matched:0,locked:0,held:0,coverage:null,speed:null,agreement:null};
 return {points:result.points.slice(0,400).map(p=>[p.x,p.y,p.held?1:0,(p.trail||[]).slice(-8).filter(q=>result.mask[q.y*320+q.x]).map(q=>[q.x,q.y]),p.id]),regions:result.regions.slice(0,6).map(r=>[r.x,r.y,r.w,r.h,r.appearance]),matched:result.matched,locked:result.lockedCount,held:result.heldCount,coverage:result.coverage,speed:result.motion?.speed,agreement:result.motion?result.motion.agreement*100:null};
}
export function loadJPEG(jpeg){
 return new Promise((resolve,reject)=>{const img=new Image(),timer=setTimeout(()=>reject(Error('Frame decoding timed out')),4000);img.onload=()=>{clearTimeout(timer);resolve(img);};img.onerror=()=>{clearTimeout(timer);reject(Error('Frame decoding failed'));};img.src='data:image/jpeg;base64,'+jpeg;});
}
