import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createRoomHandler} from '../rooms.js';
import {encodeJPEG,observationFields} from '../public/room-stream.js';
const jpeg='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBaKKK9Y80//9k='; // Synthetic camera thumbnail, genuine JPEG encoding.
test('encoder falls back to bounded JPEG quality and sends images without any cloud points',()=>{
 const prefix='data:image/jpeg;base64,';let attempts=0;const canvas={toDataURL(){return prefix+(++attempts===1?'A'.repeat(145001):jpeg);}};
 assert.equal(encodeJPEG(canvas),jpeg);assert.equal(attempts,2);assert.deepEqual(observationFields(null).points,[]);
 assert.throws(()=>encodeJPEG({toDataURL:()=>prefix+'A'.repeat(145001)}),/size limit/);
});
test('host receives camera JPEG with zero points, acknowledges display and rejects old stream frames',async t=>{
 let clock=1000000;const handler=createRoomHandler({now:()=>clock});
 const server=http.createServer((req,res)=>handler(req,res,new URL(req.url,'http://local')));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{handler.close();server.close();});
 const endpoint='http://127.0.0.1:'+server.address().port+'/api/rooms/';
 async function call(op,session=null,body){const headers=session?{'X-Room-Id':session.roomId,'X-Device-Id':session.deviceId||'',Authorization:'Bearer '+session.token}:{};if(body!==undefined)headers['Content-Type']='application/json';const r=await fetch(endpoint+op,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:r.status===204?null:await r.json()};}
 const host=(await call('create',null,{})).data,a=(await call('join',null,{code:host.code})).data,target='?device='+a.deviceId;
 assert.equal((await call('start',a,{})).status,403);await call('approve'+target,host,{});
 const start=(await call('start',a,{})).data;let state=(await call('state',host)).data.devices[0];
 assert.equal(state.publishing,true);assert.equal(state.sharing,false);assert.equal((await call('frame'+target,host)).status,204);
 const payload={...observationFields(null),jpeg,streamEpoch:start.streamEpoch,source:'camera',telemetry:{mode:'camera'}};
 assert.equal((await call('frame',a,{...payload,jpeg:'bad'})).status,400);
 const sent=(await call('frame',a,payload)).data;assert.ok(sent.sequence);
 const image=(await call('frame'+target,host)).data;assert.equal(image.jpeg,jpeg);assert.equal(image.source,'camera');assert.equal(image.points.length,0);
 assert.equal((await call('state',a)).data.viewedSeq,0);assert.equal((await call('viewed'+target,a,{sequence:sent.sequence,streamEpoch:start.streamEpoch})).status,403);
 assert.equal((await call('viewed'+target,host,{sequence:sent.sequence,streamEpoch:start.streamEpoch})).status,200);
 assert.equal((await call('state',a)).data.viewedSeq,sent.sequence);
 await call('stop',a,{});assert.equal((await call('frame'+target,host)).status,204);
 const restarted=(await call('start',a,{})).data;assert.notEqual(restarted.streamEpoch,start.streamEpoch);
 clock+=1000;assert.equal((await call('frame',a,payload)).status,409);
 assert.equal((await call('frame',a,{...payload,streamEpoch:restarted.streamEpoch})).status,200);
 assert.equal((await call('state',a)).data.viewedSeq,0);assert.equal((await call('viewed'+target,host,{sequence:sent.sequence,streamEpoch:start.streamEpoch})).status,409);
});
