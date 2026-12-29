const $=id=>document.getElementById(id);
let entries=[],play=null;
function download(name,data,type){const u=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function simplified(p){return {id:p.id,x:p.x,y:p.y,held:!!p.held,trail:(p.trail||[]).slice(-8)};}
export function recordObservation(data){
 // Only point metadata; no raw pixels, location or authentication tokens.
 let d={...data,points:(data.points||[]).slice(0,400).map(simplified)};
 if(d.orientation){const o=d.orientation;d.orientation={azimuth:o.azimuth,elevation:o.elevation,roll:o.roll,reliability:o.reliability,reference:o.reference};}
 // Keep separate limits: 10 second optical sampling (40 min) and 24 satellite scans.
 entries.push(d);const optical=entries.filter(e=>e.type!=='satellite').slice(-240),sat=entries.filter(e=>e.type==='satellite').slice(-24);entries=[...optical,...sat].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));const atEnd=Number($('replaySeek').value)>=Number($('replaySeek').max);
 $('replaySeek').max=entries.length-1;if(atEnd&&!play)$('replaySeek').value=entries.length-1;for(const id of ['replaySeek','replayPlay','exportJson2','exportCsv2'])$(id).disabled=false;render();
}
function draw(c,e,label){const ctx=c.getContext('2d');ctx.fillStyle='#0a1524';ctx.fillRect(0,0,c.width,c.height);ctx.strokeStyle='#23374a';for(let x=0;x<c.width;x+=24){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,c.height);ctx.stroke();}for(let y=0;y<c.height;y+=24){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(c.width,y);ctx.stroke();}
 const sx=e?.grid?c.width/e.grid.w:1,sy=e?.grid?c.height/e.grid.h:1;if(e)for(const p of e.points){ctx.strokeStyle='#65e8c077';ctx.fillStyle=p.held?'#ffcb79':'#65e8c0';ctx.beginPath();for(const [i,q] of [...p.trail,p].entries())i?ctx.lineTo(q.x*sx,q.y*sy):ctx.moveTo(q.x*sx,q.y*sy);ctx.stroke();ctx.beginPath();ctx.arc(p.x*sx,p.y*sy,1.4,0,Math.PI*2);ctx.fill();}
 ctx.fillStyle='#f0f8ff';ctx.font='11px system-ui';ctx.fillText(e?label+' · '+new Date(e.time).toISOString().slice(11,19)+' UTC':label+' · unavailable',7,15);
}
function render(){
 const i=Math.min(entries.length-1,Number($('replaySeek').value)),e=entries[i];if(!e){$('replayTime').textContent='No observations';$('replayMeta').textContent='Replay shows measured samples, not interpolated imagery.';draw($('replayOptical'),null,'Optical');draw($('replaySatellite'),null,'Satellite');return;}
 const t=Date.parse(e.time),before=entries.filter(x=>Date.parse(x.time)<=t),a=before.findLast(x=>x.type!=='satellite'),b=before.findLast(x=>x.type==='satellite');
 draw($('replayOptical'),a,a?.source==='demo'||a?.source==='simulation'?'SIMULATED':'Optical');draw($('replaySatellite'),b,'Actual satellite scan');
 $('replayTime').textContent=new Date(t).toLocaleString();$('replayMeta').textContent='Optical confidence: '+(a?.confidence??'—')+'% · satellite retention: '+(b?.confidence??'—')+'% · '+(a?.orientation?.reliability??'orientation unavailable')+' · '+(b?'last scan '+new Date(b.time).toISOString():'no earlier satellite scan')+' · samples only';
}
function stop(){if(play){clearInterval(play);play=null;}$('replayPlay').textContent='Play replay';}
export function setupReplay(){
 $('replaySeek').oninput=()=>{stop();render();};$('replayPlay').onclick=()=>{if(play){stop();return;}if(Number($('replaySeek').value)>=entries.length-1)$('replaySeek').value=0;render();$('replayPlay').textContent='Pause replay';play=setInterval(()=>{let n=Number($('replaySeek').value)+1;if(n>=entries.length){stop();return;}$('replaySeek').value=n;render();},650);};
 $('clearReplay').onclick=()=>{stop();entries=[];$('replaySeek').max=0;$('replaySeek').value=0;for(const id of ['replaySeek','replayPlay','exportJson2','exportCsv2'])$(id).disabled=true;render();};
 $('exportJson2').onclick=()=>download('sky-observation-session.json',JSON.stringify({version:'2.1.1',records:entries},null,2),'application/json');
 $('exportCsv2').onclick=()=>{const row=v=>v.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(',');download('sky-observation-session.csv',[row(['timestamp','type','source','coverage_percent','confidence_percent','matched_points','motion_speed','motion_units','azimuth_deg','elevation_deg','roll_deg','region_id','point_id','x','y','held']),...entries.flatMap(e=>(e.points.length?e.points:[{}]).map(p=>row([e.time,e.type,e.source,e.coverage,e.confidence,e.matched,e.motion?.speed,e.type==='satellite'?'km/h':'px/s',e.orientation?.azimuth,e.orientation?.elevation,e.orientation?.roll,'',p.id,p.x,p.y,p.held])))].join('\n'),'text/csv');};render();
}
