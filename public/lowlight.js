const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export function luminanceStats(data){
  const hist=new Uint32Array(256);let count=0,saturated=0;
  for(let i=0;i<data.length;i+=16){const v=Math.round(.299*data[i]+.587*data[i+1]+.114*data[i+2]);hist[v]++;count++;if(v>245)saturated++;}
  const quantile=q=>{const target=Math.max(1,count*q);let total=0;for(let i=0;i<256;i++){total+=hist[i];if(total>=target)return i;}return 0;};
  const p10=quantile(.10),p50=quantile(.50),p90=quantile(.90),p98=quantile(.98);
  return {p10,p50,p90,p98,spread:p90-p10,usable:p98>=13&&p90-p10>=5,saturated:count?saturated/count:0};
}
export class AutoExposure{
  constructor(){this.gamma=1;this.gain=1;this.last=null;}
  reset(){this.gamma=1;this.gain=1;this.last=null;}
  enhance(image,enabled=true){
    const data=image.data,stats=luminanceStats(data),dark=stats.p90<115&&stats.p50<65,tooDark=!stats.usable&&stats.p98<24;
    let desiredGain=1,desiredGamma=1;
    if(enabled&&dark&&!tooDark){desiredGain=clamp(125/Math.max(stats.p90,15),1,3.8);desiredGamma=clamp(.62+stats.p90/350,.63,.95);}
    if(enabled){const blend=(this.last?.dark===dark)?0.24:0.42;this.gain+=(desiredGain-this.gain)*blend;this.gamma+=(desiredGamma-this.gamma)*blend;}else{this.gain=1;this.gamma=1;}
    // Bounded monotonic lookup table: no fabricated detail and no false brightness when black.
    const lut=new Uint8ClampedArray(256);
    for(let i=0;i<256;i++){const x=i/255;lut[i]=Math.round(255*Math.pow(clamp(x*this.gain,0,1),this.gamma));}
    if(enabled&&!tooDark&&(Math.abs(this.gain-1)>.02||Math.abs(this.gamma-1)>.02))for(let i=0;i<data.length;i+=4){data[i]=lut[data[i]];data[i+1]=lut[data[i+1]];data[i+2]=lut[data[i+2]];}
    this.last={...stats,dark,tooDark,gain:tooDark?1:this.gain,gamma:this.gamma,enhanced:enabled&&dark&&!tooDark};
    return this.last;
  }
}
export async function enableHardwareExposure(track){
  if(!track?.getCapabilities||!track.applyConstraints)return false;
  try{const caps=track.getCapabilities(),a={};if(caps.exposureMode?.includes?.('continuous'))a.exposureMode='continuous';if(caps.whiteBalanceMode?.includes?.('continuous'))a.whiteBalanceMode='continuous';if(Object.keys(a).length){await track.applyConstraints({advanced:[a]});return true;}}catch{}
  return false;
}
