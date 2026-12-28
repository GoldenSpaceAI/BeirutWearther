/* Development-only Chromium test. Uses synthetic simulation/virtual camera, never a real camera. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const url=process.env.TEST_URL||'http://127.0.0.1:3219';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-fake-device-for-media-stream']});
const errors=[];
try{
 const host=await browser.newContext({viewport:{width:1280,height:850}}),accessory=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const p=await host.newPage(),q=await accessory.newPage();
 for(const x of [p,q])x.on('pageerror',e=>errors.push(e.message));
 await p.goto(url);await q.goto(url);await q.locator('#demo').click();await q.waitForFunction(()=>document.querySelector('#trackBadge').textContent.includes('tracked'),{},{timeout:20000});
 console.log('Optical simulation:',await q.locator('#trackBadge').innerText());
 const overflow=await q.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2);assert.equal(overflow,false,'mobile page horizontal overflow');
 await p.getByRole('button',{name:'Host station',exact:true}).click();await p.locator('#roomCreate').click();await p.waitForFunction(()=>/^[A-Z2-9]{8}$/.test(document.querySelector('#roomCode').textContent));const code=await p.locator('#roomCode').innerText();assert.ok(await p.locator('#roomQR').isVisible());
 await q.getByRole('button',{name:'Accessory camera',exact:true}).click();await q.locator('#roomCodeInput').fill(code);await q.locator('#roomJoin').click();
 await p.getByRole('button',{name:'Approve',exact:true}).click({timeout:15000});
 await q.locator('#roomShare').waitFor({state:'visible'});await q.locator('#roomControlConsent').check();
 await q.locator('#roomShare').click({timeout:15000});
 await p.waitForFunction(()=>[...document.querySelectorAll('.device-card .pill')].some(e=>e.textContent==='RECEIVING'),{},{timeout:20000});
 await p.waitForFunction(()=>document.querySelector('.device-card .small')?.textContent.includes('matches'),{},{timeout:20000});
 console.log('Host stream:',await p.locator('.device-card .small').innerText());
 await p.locator('[data-command="reset"]').click();await p.waitForFunction(()=>document.querySelector('#commandStatus').textContent.includes('confirmed'),{},{timeout:10000});
 await p.locator('[data-command="stop"]').click();await p.waitForFunction(()=>document.querySelector('#commandStatus').textContent.includes('stop applied'),{},{timeout:10000});
 await p.locator('[data-command="start"]').click();await p.waitForFunction(()=>document.querySelector('#commandStatus').textContent.includes('start applied'),{},{timeout:10000});
 await q.locator('#roomLeave').click();await p.waitForFunction(()=>document.querySelectorAll('.device-card').length===0,{},{timeout:10000});
 await p.locator('#roomLeave').click();
 // Genuine satellite endpoint may take time. Do not treat unavailable provider as a successful data test.
 await p.getByRole('button',{name:'Satellite',exact:true}).click();
 await p.waitForFunction(()=>document.querySelector('#satTimestamp').textContent.includes('UTC'),{},{timeout:120000});
 console.log('Genuine satellite:',await p.locator('#satTimestamp').innerText(),await p.locator('#satTrackCount').innerText(),await p.locator('#satConfidence').innerText());
 assert.ok(await p.locator('#satCanvas').isVisible());await p.locator('#satProduct').selectOption('mask');
 await p.getByRole('button',{name:'Combined analysis',exact:true}).click();assert.ok(await p.locator('#sky').isVisible());assert.ok(await p.locator('#satCanvas').isVisible());
 await q.getByRole('button',{name:'Optical',exact:true}).click();await q.locator('#stopCamera').click();
 // Virtual camera, not real hardware. First denied; then grant test page virtual-camera permission.
 await q.locator('#startCamera').click();await q.waitForFunction(()=>document.querySelector('#cameraStatus').textContent.includes('permission denied')||document.querySelector('#cameraStatus').textContent.includes('could not start'),{},{timeout:15000});console.log('Camera denial handled');
 await accessory.grantPermissions(['camera']);await q.locator('#startCamera').click();await q.waitForFunction(()=>document.querySelector('#cameraMode').textContent==='CAMERA LIVE',{},{timeout:15000});
 await q.locator('#stopCamera').click();await q.waitForFunction(()=>document.querySelector('#cameraMode').textContent==='STANDBY');assert.equal(await q.evaluate(()=>document.querySelector('#video').srcObject===null),true);
 assert.deepEqual(errors,[]);console.log('Browser smoke passed: mobile layout, host approval, sharing, commands, disconnect, satellite, virtual camera permission + cleanup');
}finally{await browser.close();}
