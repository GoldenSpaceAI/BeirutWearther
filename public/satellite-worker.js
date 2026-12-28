import {SatelliteTracker} from './satellite-track.js';
let tracker=null;
self.onmessage=e=>{const {ir,mask,time,w,h,bbox}=e.data;try{if(!tracker||tracker.w!==w||tracker.h!==h||tracker.bbox.join()!==bbox.join())tracker=new SatelliteTracker(w,h,bbox);const result=tracker.update(new Uint8ClampedArray(ir),new Uint8ClampedArray(mask),time);self.postMessage({time,result});}catch(e){self.postMessage({time,error:e.message});}};
