import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createPairingHandler} from '../pairing.js';
import {AutoExposure,luminanceStats} from '../public/lowlight.js';
import {qrMatrix} from '../public/qr.js';
import {SkyTracker} from '../public/tracker.js';
const pixels=(w,h,fn)=>{const a=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let k=(y*w+x)*4,v=fn(x,y);a[k]=a[k+1]=a[k+2]=v;a[k+3]=255;}return a;};
test('auto low light increases visible detail and never invents brightness in black',()=>{let a={data:pixels(64,48,(x,y)=>10+((x+y)%30))},e=new AutoExposure(),before=luminanceStats(a.data).p50;for(let i=0;i<5;i++){a={data:pixels(64,48,(x,y)=>10+((x+y)%30))};e.enhance(a,true);}assert.ok(luminanceStats(a.data).p50>before);const black={data:pixels(32,32,()=>0)},stats=e.enhance(black,true);assert.equal(stats.tooDark,true);assert.equal(luminanceStats(black.data).p98,0);});
test('night sky mode detects illuminated irregular regions but not total darkness',()=>{const t=new SkyTracker(120,80,400);t.setMode('night');let view=pixels(120,80,(x,y)=>((x-55)/41)**2+((y-39)/25)**2<1?110+Math.round(20*Math.sin(x*.71)+16*Math.sin(y*.82)):15);let r=t.update(view,1000);assert.equal(r.lockedCount,0);r=t.update(view,1350);assert.ok(r.validSky);assert.ok(r.lockedCount>10);assert.ok(r.points.every(p=>r.core[p.y*120+p.x]));r=t.update(pixels(120,80,()=>0),1700);assert.equal(r.validSky,false);assert.equal(r.points.length,0);});
test('local QR encodes the complete pairing link, including the code',()=>{const link='https://beirut-weather.onrender.com/#pair=ABCD2345',m=qrMatrix(link),n=m.length;assert.equal(n,33);assert.deepEqual(m[0].slice(0,7),[1,1,1,1,1,1,1]);assert.equal(m[25][8],1);
  // Read QR data places independently, undo mask zero and decode first byte-mode segment.
  const reserved=(x,y)=>(x<=8&&y<=8)||(x>=25&&y<=8)||(x<=8&&y>=25)||x===6||y===6||(x>=24&&x<=28&&y>=24&&y<=28);
  const bits=[];let up=true;for(let right=n-1;right>=1;right-=2){if(right===6)right--;for(let j=0;j<n;j++){let y=up?n-1-j:j;for(let off=0;off<2;off++){const x=right-off;if(!reserved(x,y))bits.push(m[y][x]^(((x+y)&1)===0?1:0));}}up=!up;}
  let offset=0;const take=k=>{let v=0;while(k--)v=v*2+bits[offset++];return v;};assert.equal(take(4),4);const length=take(8);const decoded=new TextDecoder().decode(new Uint8Array(Array.from({length},()=>take(8))));assert.equal(decoded,link);
});
test('pairing handshake, one-time code, private frame relay, and disconnect',async(t)=>{
  const handler=createPairingHandler();const server=http.createServer(async(req,res)=>{if(!await handler(req,res,new URL(req.url,'http://localhost'))){res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{handler.close();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api/pair/';
  async function req(op,method='GET',auth=null,data){const headers=auth?{'X-Session-Id':auth.sessionId,Authorization:'Bearer '+auth.token}:{};if(data!==undefined)headers['Content-Type']='application/json';const r=await fetch(base+op,{method,headers,body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,data:r.status===204?null:await r.json()};}
  const create=await req('create','POST',null,{});assert.equal(create.status,201);const viewer=create.data;assert.match(viewer.code,/^[A-Z2-9]{8}$/);
  assert.equal((await req('state')).status,401);const host=(await req('join','POST',null,{code:viewer.code})).data;assert.equal(host.role,'camera');assert.equal((await req('join','POST',null,{code:viewer.code})).status,404);
  assert.equal((await req('start','POST',host,{})).status,403);assert.equal((await req('accept','POST',host,{})).status,403);
  assert.equal((await req('accept','POST',viewer,{})).data.state,'paired');assert.equal((await req('start','POST',viewer,{})).status,403);
  assert.equal((await req('start','POST',host,{})).data.state,'streaming');
  const bytes=Buffer.alloc(100);bytes[0]=255;bytes[1]=216;bytes[98]=255;bytes[99]=217;
  const frame={jpeg:bytes.toString('base64'),points:[[12,15,0,[[10,14]]]],[1]:42,source:'simulation',locked:400,latitude:33.9,longitude:35.5};
  assert.equal((await req('frame','POST',viewer,frame)).status,403);assert.equal((await req('frame','POST',host,frame)).status,200);
  assert.equal((await req('frame','GET',host)).status,403);const f=await req('frame?after=0','GET',viewer);assert.equal(f.status,200);assert.equal(f.data.points[0][0],12);assert.equal(f.data.source,'simulation');assert.equal(f.data.latitude,undefined);
  assert.equal((await req('frame?after='+f.data.sequence,'GET',viewer)).status,204);
  assert.equal((await req('close','POST',host,{})).status,200);assert.equal((await req('state','GET',viewer)).status,401);assert.equal((await req('frame','GET',viewer)).status,401);
});
test('expired or abandoned pairing codes are rejected',async(t)=>{
  let now=1000000;const handler=createPairingHandler({now:()=>now});const server=http.createServer(async(req,res)=>{if(!await handler(req,res,new URL(req.url,'http://localhost'))){res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{handler.close();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/api/pair/';
  const r=await fetch(base+'create',{method:'POST'}),s=await r.json();now+=36000;
  const join=await fetch(base+'join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:s.code})});assert.equal(join.status,404);
  const old=await fetch(base+'state',{headers:{'X-Session-Id':s.sessionId,Authorization:'Bearer '+s.token}});assert.equal(old.status,401);
});
