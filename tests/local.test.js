import test from 'node:test';
import assert from 'node:assert/strict';
import {areaKey,areaBounds,viewport,projectGeo,visibleStats} from '../public/satellite-view.js';
import {mapURL,createSatelliteHandler} from '../satellite.js';
import {NightVision} from '../public/lowlight.js';
import {SkyTracker} from '../public/tracker.js';
const damascus={lat:33.5138,lon:36.2765};
test('Damascus local view is centered on selected location and far narrower than regional overview',()=>{
 const key=areaKey(damascus),b=areaBounds(key);assert.equal(key,'67:73');assert.equal(areaKey({lat:33.51,lon:36.28}),key);
 const v=viewport(b,damascus,'120'),p=projectGeo(damascus.lon,damascus.lat,b,v);assert.ok(Math.abs(p.x-.5)<.001&&Math.abs(p.y-.5)<.001);
 assert.ok(v.w<.35&&v.w>.30);assert.ok(viewport(b,damascus,'60').w<v.w);assert.equal(viewport(b,damascus,'context').w,1);
 assert.equal(areaBounds('33.5138:36.2765'),null);assert.equal(areaKey({lat:-25,lon:-100}),'regional');
 const u=new URL(mapURL('infrared',Date.parse('2026-12-28T19:00:00Z'),b));assert.equal(u.searchParams.get('bbox'),b.join(','));
 assert.ok(!u.toString().includes('33.5138'));
});
test('local cloud coverage and tracks use only pixels in displayed extent and ignore transparent data',()=>{
 const w=4,h=4,m=new Uint8ClampedArray(w*h*4);for(let i=0;i<16;i++)m.set(i<4?[255,255,255,255]:i<8?[0,192,0,255]:[255,255,255,0],i*4);
 const o={points:[{x:0,y:0,age:1,motion:{}},{x:2,y:3,age:0}]};const result=visibleStats(o,m,w,h,{x:0,y:0,w:1,h:.5});assert.equal(result.coverage,50);assert.equal(result.points.length,1);assert.equal(result.matched.length,1);
 assert.equal(visibleStats(o,m,w,h,{x:0,y:.5,w:1,h:.5}).coverage,null);
});
const pixels=(w,h,fn)=>{const a=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let k=(y*w+x)*4,v=fn(x,y);a[k]=a[k+1]=a[k+2]=v;a[k+3]=255;}return a;};
test('night enhancement finds faint coherent 4–14 DN clouds after stabilization and preserves IDs',()=>{
 const w=160,h=100,n=new NightVision(),t=new SkyTracker(w,h);t.setMode('night');
 const dim=pixels(w,h,(x,y)=>4+(((x-80)/58)**2+((y-48)/25)**2<1?6+2*Math.sin(x*.33)+2*Math.cos(y*.4):0)),results=[];
 for(let i=0;i<5;i++){const f=n.process(dim,w,h);assert.ok(f.usable);results.push(t.update(f.enhanced,1000+i*350,null,f.raw));}
 assert.equal(results[0].activeCount,0);assert.ok(results[1].activeCount>50);const ids=new Set(results[1].points.map(p=>p.id));assert.ok(results[4].points.filter(p=>ids.has(p.id)).length>50);assert.ok(results[4].points.every(p=>results[4].mask[p.y*w+p.x]));
});
test('night enhancement rejects darkness, uniform grey and uncorrelated random sensor noise',()=>{
 const w=160,h=100,n=new NightVision();let seed=123456;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
 for(const fn of [()=>0,()=>12,()=>12+(random()-.5)*18]){const r=n.process(pixels(w,h,fn),w,h,{reset:true});assert.equal(r.usable,false);}
});
test('local area API rejects arbitrary coordinates and separates regional and local caches',async()=>{
 const now=Date.parse('2026-12-28T20:01:00Z'),xml='<root>'+['ir108','vis006','clm','cth'].map(k=>'<Layer><Name>msg_iodc:'+k+'</Name><Dimension default="2026-12-28T19:00:00Z"/></Layer>').join('')+'</root>';
 const calls=[],buf=Buffer.alloc(100);Buffer.from([137,80,78,71,13,10,26,10]).copy(buf);buf.writeUInt32BE(480,16);buf.writeUInt32BE(368,20);
 const handler=createSatelliteHandler({now:()=>now,fetcher:async url=>{calls.push(url);return new Response(url.includes('GetCapabilities')?xml:buf);}});
 async function get(query){let data,status;await handler({method:'GET'},{writeHead(n){status=n;},end(v){data=v;}},new URL('http://local/api/satellite/status'+query));return {status,data:JSON.parse(data)};}
 assert.equal((await get('?area=33.5138:36.2765')).status,400);
 await get('?area=67:73');for(let i=0;i<25;i++){await new Promise(r=>setTimeout(r,5));const {data}=await get('?area=67:73');if(data.current){assert.deepEqual(data.current.bbox,areaBounds('67:73'));break;}if(i===24)assert.fail('local scan not loaded');}
 await handler.refresh();const reg=await get('');assert.deepEqual(reg.data.current.bbox,[31,29,44,39]);assert.ok(calls.some(s=>s.includes('bbox=34.55875')));assert.equal(calls.filter(s=>s.includes('GetCapabilities')).length,1);
});
