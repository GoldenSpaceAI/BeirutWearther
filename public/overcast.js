// Daylight cloud-sheet detection. Uses spatially coherent, low-chroma sky evidence,
// not a neutral-pixel threshold alone. Conservatively rejects sharp foreground edges.
export function detectOvercast(image,gray,w,h,previous=null){
 const n=w*h,plausible=new Uint8Array(n),clear=new Uint8Array(n);
 const step=Math.max(3,Math.floor(Math.min(w,h)/36)),cols=Math.ceil(w/step),rows=Math.ceil(h/step),total=cols*rows;
 let light=0,strongBlue=0,prior=0,overlap=0;
 for(let i=0;i<n;i++){
  const r=image[i*4],g=image[i*4+1],b=image[i*4+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b),l=gray[i];
  if(l>80&&b-r>b*.30&&g>r+6){clear[i]=1;strongBlue++;}
  if(previous?.[i])prior++;
  if(l>=72&&(hi-lo)/Math.max(1,hi)<.31&&r<=g+12&&b>=r-12&&!clear[i]){plausible[i]=1;light++;if(previous?.[i])overlap++;}
 }
 // Blue gaps are handled by the regular detector. A broad grey/blue-grey sheet
 // only qualifies if it dominates the visible scene.
 const continuity=prior/n>.30&&overlap/prior>.78;
 if(light/n<(continuity?.35:.43)||strongBlue/n>.09)return null;
 const ok=new Uint8Array(total),mean=new Float32Array(total),rough=new Float32Array(total);
 for(let cy=0;cy<rows;cy++)for(let cx=0;cx<cols;cx++){
  let count=0,support=0,sum=0,edges=0,texture=0,samples=0;
  for(let y=cy*step;y<Math.min(h,(cy+1)*step);y++)for(let x=cx*step;x<Math.min(w,(cx+1)*step);x++){
   const i=y*w+x;count++;if(!plausible[i])continue;support++;sum+=gray[i];
   if(x>0&&x<w-1&&y>0&&y<h-1){
    const edge=Math.max(Math.abs(gray[i]-gray[i-1]),Math.abs(gray[i]-gray[i+1]),Math.abs(gray[i]-gray[i-w]),Math.abs(gray[i]-gray[i+w]));
    if(edge>18)edges++;
    texture+=Math.abs(gray[i]-(gray[i-1]+gray[i+1]+gray[i-w]+gray[i+w])/4);samples++;
   }
  }
  const i=cy*cols+cx;mean[i]=support?sum/support:0;rough[i]=samples?texture/samples:0;
  if(support/count>=.78&&edges/Math.max(1,support)<=.13&&rough[i]<5.5)ok[i]=1;
 }
 const connected=new Uint8Array(total),queue=[];
 const add=i=>{if(i>=0&&i<total&&ok[i]&&!connected[i]){connected[i]=1;queue.push(i);}};
 for(let x=0;x<cols;x++)add(x);
 for(let y=0;y<Math.ceil(rows*.21);y++){add(y*cols);add(y*cols+cols-1);}
 for(let j=0;j<queue.length;j++){const i=queue[j],x=i%cols,y=Math.floor(i/cols);if(x>0)add(i-1);if(x<cols-1)add(i+1);if(y>0)add(i-cols);if(y<rows-1)add(i+cols);}
 if(queue.length<total*(continuity?.33:.38))return null;
 const levels=[],curvatures=[],roughness=[];
 // Compare brightness on larger scales, away from sharp boundaries. Flat
 // walls, smooth blue gradients and pixel noise do not establish cloud texture.
 for(const i of queue){
  const x=i%cols,y=Math.floor(i/cols);
  if(x<2||y<2||x>=cols-2||y>=rows-2||![i-2,i+2,i-2*cols,i+2*cols].every(p=>connected[p]))continue;
  levels.push(mean[i]);roughness.push(rough[i]);
  curvatures.push(Math.max(Math.abs(mean[i]-(mean[i-2]+mean[i+2])/2),Math.abs(mean[i]-(mean[i-2*cols]+mean[i+2*cols])/2)));
 }
 if(levels.length<Math.max(8,total*.10))return null;
 const quantile=(a,q)=>{a.sort((x,y)=>x-y);return a[Math.floor((a.length-1)*q)];};
 const range=quantile(levels,.9)-quantile(levels,.1),noise=quantile(roughness,.5),curvature=quantile(curvatures,.65);
 // Coherent low-frequency texture can be much fainter than the old thresholds.
 // Still refuse flat/linear skies and fine random noise, including during continuity.
 if(range<(continuity?3.5:5)||curvature<Math.max(continuity?.65:1.05,noise*1.50))return null;
 const mask=new Uint8Array(n),candidate=new Uint8Array(n);
 let cover=0,sum=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,k=Math.floor(y/step)*cols+Math.floor(x/step);
  if(plausible[i]&&connected[k]&&!clear[i]){mask[i]=candidate[i]=1;cover++;sum+=gray[i];}
 }
 return {mode:'strict',overcastAuto:true,gray,mask,candidate,blue:clear,coverage:100*cover/n,brightness:sum/Math.max(1,cover),skyEvidence:cover/n,validSky:true,reason:'Overcast sky detected automatically · cloud-sheet tracking'};
}

// Improve coherent, faint cloud texture for matching only. Segmentation remains
// based on original pixels. Smooth one pixel of random noise, then apply bounded gain.
export function cloudTexture(gray,mask,w,h){
 const out=new Uint8Array(gray.length),hist=new Uint32Array(256);let count=0;
 for(let i=0;i<gray.length;i++)if(mask[i]){hist[gray[i]]++;count++;}
 const q=f=>{let s=0;for(let i=0;i<256;i++){s+=hist[i];if(s>=count*f)return i;}return 0;};
 const mid=q(.5),spread=q(.9)-q(.1),gain=Math.max(1.4,Math.min(3.2,75/Math.max(12,spread)));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,v=gray[i],g=x>0&&x<w-1&&y>0&&y<h-1?(4*v+gray[i-1]+gray[i+1]+gray[i-w]+gray[i+w])/8:v;
  out[i]=Math.max(0,Math.min(255,128+(g-mid)*gain));
 }
 return out;
}
