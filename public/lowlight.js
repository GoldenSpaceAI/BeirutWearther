const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export function luminanceStats(data){
  const hist=new Uint32Array(256);let count=0,saturated=0;
  for(let i=0;i<data.length;i+=16){const v=Math.round(.299*data[i]+.587*data[i+1]+.114*data[i+2]);hist[v]++;count++;if(v>245)saturated++;}
  const quantile=q=>{const target=Math.max(1,count*q);let total=0;for(let i=0;i<256;i++){total+=hist[i];if(total>=target)return i;}return 0;};
  const p10=quantile(.10),p50=quantile(.50),p90=quantile(.90),p98=quantile(.98);
  return {p10,p50,p90,p98,spread:p90-p10,usable:p98>=13&&p90-p10>=5,saturated:count?saturated/count:0};
}
export class AutoExposure{
  constructor(){this.gamma=1;this.gain=1;this.contrast=1;this.last=null;}
  reset(){this.gamma=1;this.gain=1;this.contrast=1;this.last=null;}
  enhance(image,enabled=true,manual=null){
    const data=image.data,stats=luminanceStats(data),dark=stats.p90<115&&stats.p50<65,tooDark=!stats.usable&&stats.p98<24;
    let desiredGain=1,desiredGamma=1,desiredContrast=1;
    if(enabled&&dark&&!tooDark){desiredGain=clamp(125/Math.max(stats.p90,15),1,3.8);desiredGamma=clamp(.62+stats.p90/350,.63,.95);}
    if(enabled&&!tooDark&&!dark&&stats.spread>10&&stats.spread<70&&stats.saturated<.07)desiredContrast=clamp(72/stats.spread,1,1.22);
    if(enabled){const blend=(this.last?.dark===dark)?0.24:0.42;this.gain+=(desiredGain-this.gain)*blend;this.gamma+=(desiredGamma-this.gamma)*blend;this.contrast+=(desiredContrast-this.contrast)*.2;}else{this.gain=1;this.gamma=1;this.contrast=1;}
    // Bounded monotonic lookup table: no fabricated detail and no false brightness when black.
    const lut=new Uint8ClampedArray(256);
    for(let i=0;i<256;i++){const x=i/255;const z=255*Math.pow(clamp(x*this.gain,0,1),this.gamma);lut[i]=Math.round(clamp((z-stats.p50)*this.contrast+stats.p50,0,255));}
    if(!enabled&&manual&&!tooDark){const gain=clamp(Number(manual.gain)||1,.75,1.6),contrast=clamp(Number(manual.contrast)||1,.8,1.3);for(let i=0;i<data.length;i+=4)for(let k=0;k<3;k++)data[i+k]=clamp((data[i+k]*gain-128)*contrast+128,0,255);}
    if(enabled&&!tooDark&&(Math.abs(this.gain-1)>.02||Math.abs(this.gamma-1)>.02||Math.abs(this.contrast-1)>.02))for(let i=0;i<data.length;i+=4){data[i]=lut[data[i]];data[i+1]=lut[data[i+1]];data[i+2]=lut[data[i+2]];}
    // Reduce amplified random noise using a bounded, edge-preserving luminance smoother.
    if(enabled&&dark&&!tooDark&&this.gain>1.5&&image.width&&image.height){const w=image.width,h=image.height,copy=new Uint8ClampedArray(data);for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=(y*w+x)*4,v=copy[i];let d=0,n=0;for(const j of [i-4,i+4,i-w*4,i+w*4]){const e=copy[j]-v;if(Math.abs(e)<12){d+=e;n++;}}const adjustment=n?d/n*.30:0;for(let k=0;k<3;k++)data[i+k]=copy[i+k]+adjustment;}}
    this.last={...stats,dark,tooDark,gain:tooDark?1:this.gain,gamma:this.gamma,contrast:this.contrast,enhanced:(!enabled&&manual&&!tooDark&&(Number(manual.gain)!==1||Number(manual.contrast)!==1))||enabled&&!tooDark&&(dark||Math.abs(this.contrast-1)>.02||Math.abs(this.gain-1)>.02)};
    return this.last;
  }
}
export async function enableHardwareExposure(track){
  if(!track?.getCapabilities||!track.applyConstraints)return false;
  try{const caps=track.getCapabilities(),a={};if(caps.exposureMode?.includes?.('continuous'))a.exposureMode='continuous';if(caps.whiteBalanceMode?.includes?.('continuous'))a.whiteBalanceMode='continuous';if(caps.focusMode?.includes?.('continuous'))a.focusMode='continuous';if(Object.keys(a).length){await track.applyConstraints({advanced:[a]});return true;}}catch{}
  return false;
}
