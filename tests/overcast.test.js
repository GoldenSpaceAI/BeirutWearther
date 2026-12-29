import test from 'node:test';
import assert from 'node:assert/strict';
import {SkyTracker,analyzeFrame} from '../public/tracker.js';
const w=320,h=180;
function image(fn){const a=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let k=(y*w+x)*4;a.set([...fn(x,y),255],k);}return a;}
// Synthetic, deliberately modelled after a blue-grey, low-contrast layered sky;
// a dark diagonal roof and lower obstructions must not be seeded.
function layered(shift=0){
 return image((x,y)=>{
  if(x>180&&y<(x-180)*.48)return [20,21,24];
  if(x>300&&y>95)return [23,22,25];
  if(y>145&&x<55&&y>168-(x%17))return [45,62,43];
  const u=x-shift;
  let v=184+7*Math.sin((u+2*y)*.047)+9*Math.cos(y*.11+u*.012)+5*Math.sin(u*.055-y*.035)+3*Math.sin(u*.2+y*.15);
  return [v-14,v+2,v+23];
 });
}
test('automatic sky mode detects broad low-contrast blue-grey overcast with a roof and foreground',()=>{
 const t=new SkyTracker(w,h),a=layered(),r=t.update(a,1000);
 assert.match(r.reason,/Overcast sky detected automatically/);assert.ok(r.coverage>65);assert.ok(r.points.length>=250);
 assert.ok(r.points.every(p=>r.mask[p.y*w+p.x]&&a[(p.y*w+p.x)*4]>100));
 assert.equal(r.mask[15*w+280],0);assert.equal(r.mask[140*w+315],0);
 assert.equal(r.mask[174*w+20],0);
 const ids=new Set(r.points.map(p=>p.id));let last;
 for(let i=1;i<=5;i++)last=t.update(layered(i),1000+400*i);
 assert.ok(last.points.filter(p=>ids.has(p.id)).length>200);
 assert.ok(last.points.every(p=>last.mask[p.y*w+p.x]));
});
test('automatic overcast rejects pale clear sky, smooth blue gradient and a fine-textured neutral wall',()=>{
 const fixtures=[image(()=>[181,203,231]),image((x,y)=>[150+y*.27,172+y*.27,201+y*.27]),image((x,y)=>[180+x%12,180+y%9,185])];
 for(const f of fixtures){const r=new SkyTracker(w,h).update(f,1000);assert.equal(r.points.length,0);assert.equal(r.mask.some(Boolean),false);}
});
test('new automatic cloud sheet detector never seeds a dark roof edge and does not hallucinate detail in featureless grey',()=>{
 const t=new SkyTracker(w,h),f=image((x,y)=>x>180&&y<(x-180)*.48?[20,20,20]:[180,190,205]);
 const r=t.update(f,1000);assert.equal(r.points.length,0);assert.equal(r.mask.some(Boolean),false);
});
test('different cloud scene can fall back to ordinary blue sky tracking without a whole-cohort reset',()=>{
 const t=new SkyTracker(w,h),r=t.update(layered(),1000);assert.ok(r.points.length>200);
 const blue=image(()=>[45,116,188]),r2=t.update(blue,1400);
 assert.equal(r2.points.length,0);assert.equal(r2.mask.some(Boolean),false);assert.equal(r2.generation,r.generation);
});
