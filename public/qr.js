// Fixed QR Model 2, version 4, error correction L, byte mode. Local generation; no external QR service.
const N=33,DATA=80,ECC=20;
function mul(a,b){let r=0;while(b){if(b&1)r^=a;b>>=1;a<<=1;if(a&256)a^=0x11d;}return r;}
function ecc(data){
  let g=[1],power=1;for(let i=0;i<ECC;i++){const n=new Array(g.length+1).fill(0);for(let j=0;j<g.length;j++){n[j]^=g[j];n[j+1]^=mul(g[j],power);}g=n;power=mul(power,2);}
  const rem=[...data,...new Array(ECC).fill(0)];for(let i=0;i<data.length;i++){const v=rem[i];if(v)for(let j=0;j<g.length;j++)rem[i+j]^=mul(g[j],v);}return rem.slice(data.length);
}
export function qrMatrix(text){
  const payload=new TextEncoder().encode(text);if(payload.length>78)throw Error('QR link is too long');
  const bits=[];function add(n,size){for(let i=size-1;i>=0;i--)bits.push((n>>i)&1);}
  add(4,4);add(payload.length,8);for(const n of payload)add(n,8);add(0,Math.min(4,DATA*8-bits.length));while(bits.length%8)bits.push(0);
  const bytes=[];for(let i=0;i<bits.length;i+=8)bytes.push(bits.slice(i,i+8).reduce((a,b)=>a*2+b,0));for(let i=0;bytes.length<DATA;i++)bytes.push(i%2?0x11:0xec);
  const code=[...bytes,...ecc(bytes)],stream=[];for(const b of code)for(let i=7;i>=0;i--)stream.push((b>>i)&1);
  const m=Array.from({length:N},()=>Array(N).fill(0)),reserved=Array.from({length:N},()=>Array(N).fill(false));
  function put(x,y,v){if(x>=0&&y>=0&&x<N&&y<N){m[y][x]=v?1:0;reserved[y][x]=true;}}
  function finder(cx,cy){for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));put(cx+dx,cy+dy,d!==2&&d!==4);}}
  finder(3,3);finder(N-4,3);finder(3,N-4);
  for(let i=8;i<N-8;i++){put(6,i,i%2===0);put(i,6,i%2===0);}
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)put(26+dx,26+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
  // L + mask pattern 0: BCH format word 0x77c4.
  const fmt=0x77c4,bit=i=>(fmt>>i)&1;
  for(let i=0;i<=5;i++)put(8,i,bit(i));put(8,7,bit(6));put(8,8,bit(7));put(7,8,bit(8));for(let i=9;i<15;i++)put(14-i,8,bit(i));
  for(let i=0;i<8;i++)put(N-1-i,8,bit(i));for(let i=8;i<15;i++)put(8,N-15+i,bit(i));put(8,N-8,1);
  let k=0,up=true;for(let right=N-1;right>=1;right-=2){if(right===6)right--;for(let j=0;j<N;j++){const y=up?N-1-j:j;for(let off=0;off<2;off++){const x=right-off;if(!reserved[y][x]){const data=stream[k++]||0;m[y][x]=data^(((x+y)&1)===0?1:0);}}}up=!up;}
  if(k!==807)throw Error('QR layout invalid');return m;
}
export function drawQR(canvas,text){const m=qrMatrix(text),q=4,s=6;canvas.width=(N+q*2)*s;canvas.height=canvas.width;const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);c.fillStyle='#000';for(let y=0;y<N;y++)for(let x=0;x<N;x++)if(m[y][x])c.fillRect((x+q)*s,(y+q)*s,s,s);}
