import {SkyTracker} from './tracker.js';
import {setupInstrument,attachInstrument,stopInstrument,simulationInstrument,drawInstrument,rawDisplay,originalTrackingPixels,skyPointing,geometry,observeInstrument,updateGPS,enableOrientation,instrumentTelemetry} from './instrument.js';
import {setupRooms,setRoomRole,deactivateRooms,attachRoomFrame,setRoomSource} from './rooms-ui.js';
import {setupSatellite,setSatelliteActive,satelliteSnapshot,setSatelliteLocation} from './satellite-ui.js';
import {setupReplay,recordObservation} from './replay.js';
import {AutoExposure,NightVision,enableHardwareExposure} from './lowlight.js';
import {setPairSource,prepareShareFrame,offerShareFrame} from './pair.js';
import {direction,clamp,forecastIndex,imageDirection,opticalProjection,mercator,offsetLocation} from './science.js';
const $=id=>document.getElementById(id);
const set=(id,value)=>{$(id).textContent=value};
const fmt=(x,unit='',digits=0)=>Number.isFinite(x)?x.toFixed(digits)+unit:'—';
const currKeys=['temperature_2m','relative_humidity_2m','apparent_temperature','is_day','precipitation','rain','showers','snowfall','weather_code','cloud_cover','pressure_msl','surface_pressure','wind_speed_10m','wind_direction_10m','wind_gusts_10m'];
const hourlyKeys=['temperature_2m','relative_humidity_2m','dew_point_2m','precipitation_probability','precipitation','rain','showers','snowfall','weather_code','pressure_msl','surface_pressure','cloud_cover','cloud_cover_low','cloud_cover_mid','cloud_cover_high','visibility','wind_speed_10m','wind_speed_80m','wind_speed_120m','wind_speed_180m','wind_direction_10m','wind_direction_80m','wind_direction_120m','wind_direction_180m','wind_gusts_10m','uv_index','freezing_level_height','cape','lifted_index','convective_inhibition','boundary_layer_height','shortwave_radiation','direct_radiation','diffuse_radiation','sunshine_duration'];
const airKeys=['european_aqi','us_aqi','pm2_5','pm10','ozone','nitrogen_dioxide','sulphur_dioxide','carbon_monoxide','dust','aerosol_optical_depth'];
let location=null,weather=null,air=null,request=0,controller=null,weatherTime=null,stream=null,mode='idle',lastTick=0,raf=0,tracker=new SkyTracker(),result=null,log=[],lastLog=0,cameraToken=0,projection=null,gpsWatch=null,gpsTimer=null,gpsBest=null;
const exposure=new AutoExposure(),nightVision=new NightVision();let exposureInfo=null,hardwareExposure=false,processingInterval=320;
const canvas=$('sky'),ctx=canvas.getContext('2d',{willReadFrequently:true}),frame=document.createElement('canvas');frame.width=320;frame.height=180;const fx=frame.getContext('2d',{willReadFrequently:true});
const demoCanvas=document.createElement('canvas');demoCanvas.width=640;demoCanvas.height=360;const demoCtx=demoCanvas.getContext('2d');let demoStart=0,baseDemo=null;
const metrics={
  weatherMetrics:[['Humidity','humidity'],['Wind · 10 m','wind'],['Wind from','windDir'],['Wind gusts','gust'],['Sea-level pressure','pressure'],['UV index','uv'],['Dew point','dew'],['Cloud cover','cover'],['Visibility','visibility'],['Precipitation','precip']],
  verticalMetrics:[['Freezing level','freeze'],['CAPE','cape'],['Lifted index','li'],['Inhibition','cin'],['Boundary layer','pbl']],
  airMetrics:[['European AQI','eaqi'],['US AQI','usaqi'],['PM₂.₅','pm25'],['PM₁₀','pm10'],['Ozone','ozone'],['Nitrogen dioxide','no2'],['Sulphur dioxide','so2'],['Carbon monoxide','co'],['Dust','dust'],['Solar radiation','solar'],['Direct radiation','direct'],['Diffuse radiation','diffuse']]
};
for(const [id,items] of Object.entries(metrics)){const container=$(id);for(const [name,key] of items){let a=document.createElement('article'),label=document.createElement('label'),v=document.createElement('strong');label.textContent=name;v.id=key;v.textContent='—';a.append(label,v);container.append(a);}}
function metric(key,value,unit='',digits=0){set(key,fmt(value,unit,digits))}
function currentValue(key){return weather?.current?.[key]}
function hourValue(key){const i=forecastIndex(weather);return weather?.hourly?.[key]?.[i]}
function airValue(key){const i=forecastIndex(air);return air?.hourly?.[key]?.[i]}
function weatherCode(code){if(!Number.isFinite(code))return ['Unknown conditions','☁'];if(code===0)return ['Clear sky','☀'];if(code<=2)return ['Partly cloudy','⛅'];if(code===3)return ['Overcast','☁'];if(code<=48)return ['Fog','≋'];if(code<=57)return ['Drizzle','☂'];if(code<=67)return ['Rain','☂'];if(code<=77)return ['Snow','❄'];if(code<=82)return ['Rain showers','☂'];if(code<=86)return ['Snow showers','❄'];return ['Thunderstorms','ϟ'];}
function url(base,params){const u=new URL(base);for(const [k,v] of Object.entries(params))u.searchParams.set(k,Array.isArray(v)?v.join(','):v);return u;}
async function getJSON(u,signal){const r=await fetch(u,{signal});if(!r.ok)throw Error('Provider returned '+r.status);const data=await r.json();if(data.error)throw Error(data.reason||'Provider error');return data;}
function rounded(v){return Math.round(v/.005)*.005;}
function stopGPS(){if(gpsWatch!==null){navigator.geolocation?.clearWatch(gpsWatch);gpsWatch=null;}if(gpsTimer!==null){clearTimeout(gpsTimer);gpsTimer=null;}$('geo').disabled=false;}
async function selectLocation(lat,lon,name,device=false,accuracy=null){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
  // Exact GPS remains transient in the browser for the map overlay. Weather services receive only a rounded area.
  if(!device)stopGPS();
  location={lat,lon,weatherLat:rounded(lat),weatherLon:rounded(lon),name,device,accuracy};updateGPS(location);setSatelliteLocation(location);
  weather=null;air=null;weatherTime=null;
  set('locationText',device?'Device GPS · '+(Number.isFinite(accuracy)?'reported accuracy ±'+Math.round(accuracy)+' m':'accuracy unknown')+' · Weather requested for rounded nearby area':name+' · Selected city area');
  $('searchResults').hidden=true;$('refresh').disabled=false;set('connection','Loading models');$('connection').classList.remove('online');renderWeather();drawMap(true);await loadWeather();
}
async function loadWeather(){
  if(!location)return;const id=++request;if(controller)controller.abort();controller=new AbortController();const sig=controller.signal;
  $('refresh').disabled=true;set('weatherStatus','Retrieving meteorological models and air-quality estimates…');
  const params={latitude:location.weatherLat.toFixed(3),longitude:location.weatherLon.toFixed(3),timezone:'auto',timeformat:'unixtime',forecast_days:3};
  const forecast=getJSON(url('https://api.open-meteo.com/v1/forecast',{...params,current:currKeys,hourly:hourlyKeys,wind_speed_unit:'kmh'}),sig).catch(e=>{if(sig.aborted)throw e;return getJSON(url('https://api.open-meteo.com/v1/forecast',{...params,current:currKeys,hourly:hourlyKeys.filter(k=>!['boundary_layer_height','lifted_index','convective_inhibition','sunshine_duration','cape','wind_speed_180m','wind_direction_180m'].includes(k)),wind_speed_unit:'kmh'}),sig);});
  const aqi=getJSON(url('https://air-quality-api.open-meteo.com/v1/air-quality',{...params,hourly:airKeys}),sig);
  const [f,a]=await Promise.allSettled([forecast,aqi]);if(id!==request)return;
  if(f.status==='fulfilled'){weather=f.value;weatherTime=new Date();set('weatherStatus','Weather model loaded. Camera observations remain separate.');set('connection','Weather models online');$('connection').classList.add('online');}
  else {weather=null;weatherTime=null;set('weatherStatus','Weather data could not be loaded. Check your connection and press Refresh.');set('connection','Weather unavailable');$('connection').classList.remove('online');}
  if(a.status==='fulfilled'){air=a.value;set('airStatus','CAMS through Open-Meteo · modeled estimates, not measured pollution.');}else{air=null;set('airStatus','Air-quality data unavailable from provider.');}
  $('refresh').disabled=false;renderWeather();drawMap();addLog('weather');
}
function renderWeather(){
  const c=currentValue,h=hourValue,a=airValue,[cond,icon]=weatherCode(c('weather_code'));
  $('temperature').replaceChildren(document.createTextNode(fmt(c('temperature_2m'),'',1)),Object.assign(document.createElement('small'),{textContent:'°C'}));
  set('weatherCondition',weather?cond:'No weather loaded');set('weatherIcon',weather?icon:'☁');set('feels','Feels like '+fmt(c('apparent_temperature'),'°C',1));
  metric('humidity',c('relative_humidity_2m'),'%');metric('wind',c('wind_speed_10m'),' km/h',1);set('windDir',Number.isFinite(c('wind_direction_10m'))?direction(c('wind_direction_10m'))+' '+fmt(c('wind_direction_10m'),'°'):'—');metric('gust',c('wind_gusts_10m'),' km/h',1);metric('pressure',c('pressure_msl'),' hPa',1);metric('uv',h('uv_index'),'',1);metric('dew',h('dew_point_2m'),'°C',1);metric('cover',c('cloud_cover'),'%');metric('visibility',Number.isFinite(h('visibility'))?h('visibility')/1000:null,' km',1);metric('precip',c('precipitation'),' mm',1);
  metric('freeze',h('freezing_level_height'),' m');metric('cape',h('cape'),' J/kg');metric('li',h('lifted_index'),'',1);metric('cin',h('convective_inhibition'),' J/kg');metric('pbl',h('boundary_layer_height'),' m');
  for(const [key,name] of [['eaqi','european_aqi'],['usaqi','us_aqi'],['pm25','pm2_5'],['pm10','pm10'],['ozone','ozone'],['no2','nitrogen_dioxide'],['so2','sulphur_dioxide'],['co','carbon_monoxide'],['dust','dust']])metric(key,a(name),key.endsWith('aqi')?'':' µg/m³',key.endsWith('aqi')?0:1);
  metric('solar',h('shortwave_radiation'),' W/m²');metric('direct',h('direct_radiation'),' W/m²');metric('diffuse',h('diffuse_radiation'),' W/m²');
  set('weatherSource',weatherTime?'Open-Meteo model · retrieved '+weatherTime.toLocaleTimeString()+' · forecast time '+new Date(weather.current?.time*1000).toLocaleString(undefined,{timeZone:weather.timezone||'UTC'}):'Open-Meteo forecast models · not on-site measurements.');
  $('windProfile').replaceChildren();for(const n of [10,80,120,180]){const v=h('wind_speed_'+n+'m'),d=h('wind_direction_'+n+'m'),row=document.createElement('div'),label=document.createElement('span'),bar=document.createElement('span'),b=document.createElement('b'),i=document.createElement('i');label.textContent=n+' m above ground';bar.className='wind-bar';i.style.width=Number.isFinite(v)?clamp(v,0,100)+'%':'0%';bar.append(i);b.textContent=fmt(v,' km/h',1)+(Number.isFinite(d)?' · from '+direction(d):'');row.append(label,bar,b);$('windProfile').append(row);}
  renderRain();drawChart();
}
function renderRain(){
  const p=hourValue('precipitation_probability'),mm=hourValue('precipitation'),hum=currentValue('relative_humidity_2m');
  set('rainProbability',fmt(p,'%'));set('rainRingText',Number.isFinite(p)?Math.round(p)+'%':'—');$('rainRing').style.background='conic-gradient(var(--cyan) '+(Number.isFinite(p)?clamp(p,0,100):0)+'%,#263b4e 0%)';
  set('rainAmount',fmt(mm,' mm/h',1));set('rainHumidity',fmt(hum,'%'));set('cloudLayers',['low','mid','high'].map(n=>fmt(hourValue('cloud_cover_'+n),'%')).join(' / '));
  set('rainOptical',mode==='camera'&&result?fmt(result.coverage,'%',1):mode==='demo'?'Simulation only':'—');
  const b=result?.brightness;set('regionCount',mode==='camera'&&result?String(result.regions.length):mode==='demo'?'Synthetic only':'—');const idx=forecastIndex(weather),peak=weather?.hourly?.precipitation_probability?.slice(idx,idx+3).filter(Number.isFinite);set('rainPeak',peak?.length?fmt(Math.max(...peak),'%'):'—');set('appearance',mode==='camera'&&Number.isFinite(b)?(b<120?'Darker neutral areas':b<180?'Mixed neutral areas':'Bright neutral areas'):mode==='demo'?'Synthetic sky':'Awaiting camera');
  let verdict=Number.isFinite(p)?(p>=70?'Model indicates a high chance of local precipitation this hour.':p>=35?'Model indicates a possible chance of local precipitation this hour.':'Model indicates a lower chance of local precipitation this hour.'):'Select a location to retrieve a rain forecast.';
  if(mode==='camera'&&Number.isFinite(result?.coverage)){verdict+=' Optical view: approximately '+Math.round(result.coverage)+'% cloud-like pixels.';const dark=result.regions.some(r=>r.appearance==='Darker');if(dark&&p>=35)verdict+=' Darker cloud-like regions coincide with possible model precipitation; individual rain production is unverified.';else if(dark)verdict+=' Darker regions are visible, but they alone do not indicate rain.';else verdict+=' No darker cloud-like region detected; rain still cannot be ruled out.';}
  if(mode==='demo')verdict+=' The current sky is a simulation, not local evidence.';
  set('rainVerdict',verdict);
}
$('searchForm').addEventListener('submit',async e=>{e.preventDefault();const q=$('city').value.trim();if(!q)return;$('searchResults').hidden=false;set('searchResults','Searching…');try{const data=await getJSON(url('https://geocoding-api.open-meteo.com/v1/search',{name:q,count:6,language:'en',format:'json'}));$('searchResults').replaceChildren();if(!data.results?.length){set('searchResults','No matching city. Try a different name.');return;}for(const place of data.results){const name=[place.name,place.admin1,place.country].filter(Boolean).join(', '),button=document.createElement('button');button.className='button';button.textContent=name;button.onclick=()=>selectLocation(place.latitude,place.longitude,name);$('searchResults').append(button);}}catch{set('searchResults','City search unavailable. Please try again.');}});
$('geo').onclick=()=>{
  if(!navigator.geolocation){set('weatherStatus','Geolocation is unavailable; search for a city instead.');return;}
  stopGPS();gpsBest=null;$('geo').disabled=true;set('weatherStatus','Requesting a fresh high-accuracy GPS fix. The weather providers receive rounded coordinates; exact GPS stays in this browser.');
  const finish=()=>{stopGPS();if(!gpsBest)set('weatherStatus','No GPS fix received. Check browser location permissions or search a city.');};
  gpsTimer=setTimeout(finish,20000);
  gpsWatch=navigator.geolocation.watchPosition(p=>{
    const {latitude,longitude,accuracy}=p.coords;
    if(gpsBest&&(!Number.isFinite(accuracy)||accuracy>=gpsBest.accuracy))return;
    gpsBest={latitude,longitude,accuracy};
    const sameArea=location?.device&&rounded(latitude)===location.weatherLat&&rounded(longitude)===location.weatherLon;
    if(sameArea){
      location.lat=latitude;location.lon=longitude;location.accuracy=accuracy;updateGPS(location);setSatelliteLocation(location);
      set('locationText','Device GPS · '+(Number.isFinite(accuracy)?'reported accuracy ±'+Math.round(accuracy)+' m':'accuracy unknown')+' · Weather requested for rounded nearby area');
      drawMap(true);
    }else selectLocation(latitude,longitude,'Device GPS',true,accuracy);
    if(accuracy<=100)finish();
  },e=>{stopGPS();if(!gpsBest)set('weatherStatus',e.code===1?'Location permission denied. Search for a city instead.':'GPS unavailable. Search a city or try again.');},{enableHighAccuracy:true,timeout:18000,maximumAge:0});
};
$('refresh').onclick=loadWeather;
function drawChart(){
  const c=$('chart'),rect=c.getBoundingClientRect(),w=Math.max(300,Math.round(rect.width)),h=Math.max(180,Math.round(rect.height));c.width=w*devicePixelRatio;c.height=h*devicePixelRatio;const x=c.getContext('2d');x.scale(devicePixelRatio,devicePixelRatio);x.fillStyle='#0d1928';x.fillRect(0,0,w,h);
  const key=$('chartSelect').value,i=forecastIndex(weather),values=weather?.hourly?.[key]?.slice(i,i+24),times=weather?.hourly?.time?.slice(i,i+24);x.font='12px system-ui';x.fillStyle='#91a5ba';if(!values?.some(Number.isFinite)){x.textAlign='center';x.fillText('No forecast data loaded',w/2,h/2);set('chartSource','Forecast model data will appear here after selecting a location.');return;}
  const nums=values.filter(Number.isFinite),min=Math.floor(Math.min(...nums)),max=Math.max(min+1,Math.ceil(Math.max(...nums)));const left=48,right=w-20,top=16,bottom=h-32,px=k=>left+k*(right-left)/(values.length-1||1),py=v=>bottom-(v-min)/(max-min)*(bottom-top);
  x.textAlign='right';for(let j=0;j<=4;j++){const v=min+(max-min)*j/4,y=py(v);x.strokeStyle='#25394c';x.beginPath();x.moveTo(left,y);x.lineTo(right,y);x.stroke();x.fillStyle='#91a5ba';x.fillText(v.toFixed(max-min<5?1:0),left-7,y+4);}
  x.textAlign='center';for(let k=0;k<values.length;k+=Math.max(1,Math.ceil(values.length/(w<500?5:8)))){x.fillText(new Date(times[k]*1000).toLocaleTimeString([], {timeZone:weather.timezone||'UTC',hour:'2-digit',minute:'2-digit',hour12:false}),px(k),h-11);}
  x.strokeStyle='#65e8c0';x.lineWidth=2.2;x.beginPath();let started=false;for(let k=0;k<values.length;k++){if(!Number.isFinite(values[k])){started=false;continue;}if(!started){x.moveTo(px(k),py(values[k]));started=true;}else x.lineTo(px(k),py(values[k]));}x.stroke();
  for(let k=0;k<values.length;k++){if(!Number.isFinite(values[k]))continue;x.fillStyle='#65e8c0';x.beginPath();x.arc(px(k),py(values[k]),2.4,0,Math.PI*2);x.fill();}
  set('chartSource','Open-Meteo · '+(weather.timezone||'UTC')+' local model hours · '+$('chartSelect').selectedOptions[0].textContent);
}
$('chartSelect').onchange=drawChart;
function demoImage(){
  const w=demoCanvas.width,h=demoCanvas.height,img=demoCtx.createImageData(w,h);
  function hash(x,y){const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);}
  function noise(x,y){let u=Math.floor(x),v=Math.floor(y),a=x-u,b=y-v;a=a*a*(3-2*a);b=b*b*(3-2*b);return (hash(u,v)*(1-a)+hash(u+1,v)*a)*(1-b)+(hash(u,v+1)*(1-a)+hash(u+1,v+1)*a)*b}
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    let n=0,s=1,total=0;for(let k=0;k<6;k++){n+=noise(x/95*2**k,y/68*2**k)*s;total+=s;s*=.56;}let c=clamp((n/total-.39)*4,0,1),shade=.82+.17*noise(x/28,y/25),idx=(y*w+x)*4;
    img.data[idx]=43*(1-c)+235*c*shade;img.data[idx+1]=111*(1-c)+239*c*shade;img.data[idx+2]=179*(1-c)+242*c*shade;img.data[idx+3]=255;
  }
  demoCtx.putImageData(img,0,0);baseDemo=demoCanvas;
}
function drawDemo(time){if(!baseDemo)demoImage();const shift=((time-demoStart)/1000*5)%640;const x=Math.floor(shift);ctx.drawImage(baseDemo,x,0);ctx.drawImage(baseDemo,x-640,0);}
function paintPlaceholder(){const grad=ctx.createLinearGradient(0,0,0,360);grad.addColorStop(0,'#142d44');grad.addColorStop(1,'#0c1827');ctx.fillStyle=grad;ctx.fillRect(0,0,640,360);ctx.strokeStyle='#34556855';ctx.lineWidth=1;for(let y=0;y<360;y+=30){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(640,y);ctx.stroke()}for(let x=0;x<640;x+=30){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,360);ctx.stroke()}}
function stopCamera(message='Camera off. Use a stationary, sky-only view; movement of the device can mimic cloud movement.'){
  cameraToken++;stopGPS();cancelAnimationFrame(raf);if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;$('video').srcObject=null;mode='idle';setPairSource('idle');setRoomSource('idle');stopInstrument();exposure.reset();exposureInfo=null;hardwareExposure=false;set('lightStatus','Auto low-light enhancement enabled · awaiting camera');result=null;projection=null;tracker.reset();$('calibrated').checked=false;
  $('cameraPlaceholder').hidden=false;$('startCamera').disabled=false;$('demo').disabled=false;$('stopCamera').disabled=true;$('resetTracker').disabled=true;$('cameraMode').classList.remove('live');set('cameraMode','STANDBY');set('liveLabel','SKY VIEW');set('tick','—');set('trackBadge','0 / 400');set('coverageBadge','CLOUD-LIKE AREA —');for(const id of ['pointCount','pixelSpeed','imageDirection','agreement'])set(id,'—');set('cameraStatus',message);paintPlaceholder();renderRain();drawMap();
}
function startMode(next){mode=next;setPairSource(next);setRoomSource(next);if(next==='demo')simulationInstrument();exposure.reset();nightVision.reset();tracker.setMode(next==='demo'?'strict':$('detectionMode').value);result=null;lastTick=0;lastLog=0;demoStart=performance.now();$('calibrated').checked=false;$('cameraPlaceholder').hidden=true;$('stopCamera').disabled=false;$('resetTracker').disabled=false;$('cameraMode').classList.add('live');set('cameraMode',next==='demo'?'SIMULATION':'CAMERA LIVE');set('liveLabel',next==='demo'?'SYNTHETIC SKY':'LOCAL CAMERA');set('cameraStatus',next==='demo'?'Synthetic moving sky: tests tracking only. No optical map trajectory or weather prediction is derived from simulation.':'Keep the phone still and frame only sky. Tracker detects cloud-like textured pixels; not a trained classifier.');raf=requestAnimationFrame(loop);}
$('startCamera').onclick=async()=>{if(!navigator.mediaDevices?.getUserMedia){set('cameraStatus','Camera requires HTTPS or localhost and a supported browser.');return;}const token=++cameraToken;enableOrientation();if(currentMode==='combined'||currentMode==='optical')setSatelliteActive(true);$('startCamera').disabled=true;$('demo').disabled=true;$('stopCamera').disabled=false;set('cameraStatus','Requesting camera permission…');try{const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:$('cameraFacing').value},width:{ideal:1280},height:{ideal:720}},audio:false});if(token!==cameraToken){s.getTracks().forEach(t=>t.stop());return;}stream=s;$('video').srcObject=s;await $('video').play();if(token!==cameraToken)return;hardwareExposure=await enableHardwareExposure(stream.getVideoTracks()[0]);if(token!==cameraToken)return;await attachInstrument(stream.getVideoTracks()[0]);if(token!==cameraToken)return;stream.getVideoTracks()[0]?.addEventListener('ended',()=>{if(mode==='camera')stopCamera('Camera stopped by browser or device.');});startMode('camera');if($('gpsOnStart').checked&&!location?.device)$('geo').click();}catch(e){if(token===cameraToken)stopCamera('Camera unavailable: '+(e.name==='NotAllowedError'?'permission denied.':'could not start camera.'));}};
$('cameraFacing').onchange=()=>{if(mode==='camera'){stopCamera('Camera selection changed. Start Observation to open selected camera.');}};
$('demo').onclick=()=>{stopCamera();startMode('demo');};
$('stopCamera').onclick=()=>stopCamera();
$('resetTracker').onclick=()=>{tracker.reset();result=null;$('calibrated').checked=false;drawMap();};
$('detectionMode').onchange=()=>{$('skyOnlyConfirmLabel').hidden=$('detectionMode').value==='strict';$('skyOnlyConfirmed').checked=false;if(mode==='camera'){nightVision.reset();tracker.setMode($('detectionMode').value);result=null;$('calibrated').checked=false;drawMap();}if($('detectionMode').value==='overcast')set('cameraStatus','Overcast mode: only use with the entire frame pointed at daylight sky. Without blue sky, objects cannot reliably be separated from clouds.');else if($('detectionMode').value==='night')set('cameraStatus','Night sky only: sensitive to faint cloud-like shapes using noise reduction and adaptive contrast. Point only at sky. It cannot see clouds where there is no light.');else if(mode!=='demo')set('cameraStatus','Automatic mode: detects clouds in blue or sufficiently textured overcast skies, rejecting ambiguous foreground.');};
function loop(time){
  if(mode==='idle')return;
  if(time-lastTick>=processingInterval){
    const processStart=performance.now();lastTick=time;
    if(mode==='camera'){
      const v=$('video');if(v.readyState<2){raf=requestAnimationFrame(loop);return;}drawInstrument(ctx,v);
    }else drawDemo(time);
    if(mode==='camera'){
      const image=ctx.getImageData(0,0,640,360);
      exposureInfo=exposure.enhance(image,$('autoExposure').checked,{gain:Number($('manualGain').value),contrast:Number($('manualContrast').value)});
      if(exposureInfo.enhanced)ctx.putImageData(image,0,0);
      set('lightStatus',!$('autoExposure').checked&&!exposureInfo.tooDark?'Manual image enhancement · no fabricated detail':exposureInfo.tooDark?'Too dark for reliable tracking · no usable optical detail':exposureInfo.enhanced?(exposureInfo.dark?'Auto low-light · ':'Adaptive contrast · ')+exposureInfo.gain.toFixed(1)+'× digital gain · '+(hardwareExposure?'camera auto-exposure + digital enhancement':'digital enhancement'):$('autoExposure').checked?'Auto low-light active · normal illumination':'Automatic enhancement off');
    }else{exposureInfo=null;set('lightStatus','Simulation · synthetic lighting');}
    const geo=mode==='camera'?geometry():null,nightMode=mode==='camera'&&$('detectionMode').value==='night',confirmed=mode!=='camera'||skyPointing()&&($('detectionMode').value==='strict'||$('skyOnlyConfirmed').checked);
    fx.drawImage(canvas,0,0,320,180);const img=fx.getImageData(0,0,320,180);
    let original=mode==='camera'&&confirmed?originalTrackingPixels():null;
    if(nightMode&&confirmed){
      const n=nightVision.process(original,320,180,{reset:!!geo?.changed||!!geo?.suppressMotion});
      exposureInfo={...exposureInfo,tooDark:!n.usable,nightSignal:n.usable};
      original=n.raw;img.data.set(n.enhanced);
      if(n.usable&&$('autoExposure').checked){fx.putImageData(img,0,0);ctx.drawImage(frame,0,0,640,360);}
      set('lightStatus',n.usable?'Night signal · '+n.gain.toFixed(1)+'× adaptive contrast · '+(n.temporal?'temporal noise reduction':'spatial noise reduction'):'Insufficient night signal · noise rejected');
    }else if(nightMode)nightVision.reset();
    const blocked=mode==='camera'&&(!confirmed||exposureInfo?.tooDark);
    if(blocked){img.data.fill(0);original=null;}
    const shareReady=prepareShareFrame(canvas);
    result=tracker.update(img.data,time,geo,original);observeInstrument(result,img.data,exposureInfo,time,mode);attachRoomFrame(canvas,result,mode);rawDisplay(ctx);
    if($('mask').checked){ctx.fillStyle='#65e8c035';for(let j=0;j<180;j+=2)for(let i=0;i<320;i+=2)if(result.mask[j*320+i])ctx.fillRect(i*2,j*2,4,4);}
    for(const p of result.points){
      const x=p.x*2,y=p.y*2;
      if(p.held){ctx.strokeStyle='#ffcb79';ctx.lineWidth=1.1;ctx.beginPath();ctx.arc(x,y,2.1,0,Math.PI*2);ctx.stroke();continue;}
      if($('trails').checked&&p.trail.length){ctx.strokeStyle='#65ffbfa0';ctx.lineWidth=1.05;ctx.beginPath();let drawing=false;
        for(const q of [...p.trail,p]){if(!result.mask[q.y*320+q.x]){drawing=false;continue;}if(!drawing){ctx.moveTo(q.x*2,q.y*2);drawing=true;}else ctx.lineTo(q.x*2,q.y*2);}
        ctx.stroke();
      }
      ctx.fillStyle=p.age>1?'#77ffc3':'#d6f7a6';ctx.beginPath();ctx.arc(x,y,1.8,0,Math.PI*2);ctx.fill();
    }
    if($('regions').checked){ctx.font='bold 10px system-ui';ctx.lineWidth=1.2;for(const [i,r] of result.regions.entries()){const color=r.appearance==='Darker'?'#ffcd8b':'#c3e8ff';ctx.strokeStyle=color;ctx.setLineDash([4,4]);ctx.strokeRect(r.x*2,r.y*2,r.w*2,r.h*2);ctx.setLineDash([]);const label='R'+(r.id||i+1)+' · '+r.appearance.toUpperCase();ctx.fillStyle='#0a1524ce';ctx.fillRect(r.x*2,Math.max(0,r.y*2-15),ctx.measureText(label).width+8,15);ctx.fillStyle=color;ctx.fillText(label,r.x*2+4,Math.max(11,r.y*2-4));}}
    const m=result.motion;if(m&&m.agreement>=.6&&m.speed>.2){const x=m.x*2,y=m.y*2,angle=Math.atan2(m.dy,m.dx),len=25+Math.min(45,m.speed*2),ex=x+Math.cos(angle)*len,ey=y+Math.sin(angle)*len;ctx.strokeStyle='#69e8ff';ctx.fillStyle='#69e8ff';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(ex,ey);ctx.stroke();ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ex-9*Math.cos(angle-.45),ey-9*Math.sin(angle-.45));ctx.lineTo(ex-9*Math.cos(angle+.45),ey-9*Math.sin(angle+.45));ctx.closePath();ctx.fill();}set('trackBadge',result.activeCount+' tracked · '+result.heldCount+' held / '+result.lockedCount);set('pointCount',result.matched+' / '+result.lockedCount);set('pixelSpeed',fmt(m?.speed,' px/s',1));set('imageDirection',imageDirection(m));set('agreement',fmt(m?m.agreement*100:null,'%'));set('coverageBadge','CLOUD-LIKE AREA '+fmt(result.coverage,'%'));const seconds=Math.floor(result.lockAge);set('tick',result.generation?'LOCK '+result.generation+' · '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'AWAITING CLOUDS');
    if(mode==='camera'){set('cameraStatus',!skyPointing()?'Camera appears to point below the sky · tracking paused.':$('detectionMode').value!=='strict'&&!$('skyOnlyConfirmed').checked?'Confirm the entire camera view is sky before using this mode.':exposureInfo?.tooDark?'The camera has insufficient light to track clouds. No points are invented.':exposureInfo?.dark&&$('detectionMode').value!=='night'&&!result.validSky?'Low light detected. Select Night sky only when your view is entirely pointed at the sky.':result.validSky?result.reason+' · '+result.lockedCount+' locked identities; '+result.activeCount+' tracked and '+result.heldCount+' held on cloud evidence. Green points are tracked; amber points are temporarily unconfirmed and excluded from motion. Keep the camera still.':result.reason+' — tracking paused. Point at sky. If the automatic mode cannot distinguish a fully grey sky, use Overcast sky only when the entire frame is sky; for nighttime choose Night sky only.');}
    if(shareReady)offerShareFrame(result,mode,exposureInfo?.enhanced);renderRain();drawMap();if(time-lastLog>10000){lastLog=time;addLog(mode);const t=instrumentTelemetry();recordObservation({type:'optical',time:new Date().toISOString(),source:mode,points:result.points,regions:result.regions,coverage:result.coverage,confidence:t.confidence,matched:result.matched,motion:result.motion,orientation:t.orientation,satellite:satelliteSnapshot()&&{time:satelliteSnapshot().time,confidence:satelliteSnapshot().confidence,fusion:satelliteSnapshot().fusion?.candidates?.map(r=>({id:r.id,score:r.score}))}});const p=$('opticalProfiles');p.replaceChildren();for(const r of result.regions){const d=document.createElement('div');d.textContent='R'+r.id+' · '+(r.area*100).toFixed(1)+'% of image · '+r.appearance+' · '+r.development;p.append(d);}}
    processingInterval=Math.max(320,Math.min(850,processingInterval*.8+Math.max(320,(performance.now()-processStart)*3)*.2));
  }
  raf=requestAnimationFrame(loop);
}
function getSettings(){return {heading:Number($('heading').value),elevation:Number($('elevation').value),fov:Number($('fov').value),height:Number($('height').value),minutes:Number($('horizon').value),confirmed:$('calibrated').checked};}
for(const id of ['heading','elevation','fov','height','horizon','calibrated'])$(id).addEventListener('change',()=>drawMap());
$('compass').onclick=async()=>{try{if(typeof DeviceOrientationEvent==='undefined')throw Error('unsupported');if(typeof DeviceOrientationEvent.requestPermission==='function'&&await DeviceOrientationEvent.requestPermission()!=='granted')throw Error('denied');set('projectionDescription','Move device slowly to obtain a compass reading; check the value manually.');let got=false;const handler=e=>{let h=Number.isFinite(e.webkitCompassHeading)?e.webkitCompassHeading:e.absolute&&Number.isFinite(e.alpha)?(360-e.alpha)%360:null;if(h!==null){got=true;$('heading').value=Math.round(h)%360;$('calibrated').checked=false;drawMap();window.removeEventListener('deviceorientation',handler);window.removeEventListener('deviceorientationabsolute',handler);set('projectionDescription','Device reference heading read. It may differ from camera optical heading; verify manually.');}};window.addEventListener('deviceorientation',handler);window.addEventListener('deviceorientationabsolute',handler);setTimeout(()=>{window.removeEventListener('deviceorientation',handler);window.removeEventListener('deviceorientationabsolute',handler);if(!got)set('projectionDescription','No absolute compass reading received. Enter heading manually.');},6000);}catch{set('projectionDescription','Compass unavailable. Enter heading manually.');}};
let mapCache='';
function drawMap(rebuild=false){
  const c=$('mapOverlay'),rect=$('map').getBoundingClientRect(),w=Math.round(rect.width),h=Math.round(rect.height);if(w<1||h<1)return;
  c.width=w*devicePixelRatio;c.height=h*devicePixelRatio;const g=c.getContext('2d');g.scale(devicePixelRatio,devicePixelRatio);g.clearRect(0,0,w,h);
  projection=mode==='camera'?opticalProjection(result?.motion,320,180,getSettings()):null;
  if(!location){$('mapEmpty').hidden=false;set('projectionTitle','Awaiting location');set('projectionDescription','Select a location before mapping geographic motion.');return;}
  $('mapEmpty').hidden=true;
  const zoom=10,center=mercator(location.lat,location.lon,zoom),left=center.x-w/2,top=center.y-h/2,cache=[location.lat,location.lon,w,h].join(',');
  if(rebuild||cache!==mapCache){mapCache=cache;const layer=$('tiles');layer.replaceChildren();let n=2**zoom;for(let tx=Math.floor(left/256);tx<=Math.floor((left+w)/256);tx++)for(let ty=Math.floor(top/256);ty<=Math.floor((top+h)/256);ty++){if(ty<0||ty>=n)continue;const tile=new Image();tile.alt='';tile.src='https://tile.openstreetmap.org/'+zoom+'/'+((tx%n+n)%n)+'/'+ty+'.png';tile.style.left=(tx*256-left)+'px';tile.style.top=(ty*256-top)+'px';layer.append(tile);}}
  const point=offset=>{const p=offsetLocation(location.lat,location.lon,offset.east,offset.north),q=mercator(p.lat,p.lon,zoom);let dx=q.x-center.x,world=256*2**zoom;if(dx>world/2)dx-=world;if(dx<-world/2)dx+=world;return {x:w/2+dx,y:h/2+q.y-center.y}};
  function arrow(a,b,color,label,dashed=false){if(![a.x,a.y,b.x,b.y].every(Number.isFinite))return;const angle=Math.atan2(b.y-a.y,b.x-a.x);g.lineWidth=3;g.strokeStyle='#0a1524';g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();g.lineWidth=2.1;g.strokeStyle=color;if(dashed)g.setLineDash([6,4]);g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke();g.setLineDash([]);g.fillStyle=color;g.beginPath();g.moveTo(b.x,b.y);g.lineTo(b.x-10*Math.cos(angle-.5),b.y-10*Math.sin(angle-.5));g.lineTo(b.x-10*Math.cos(angle+.5),b.y-10*Math.sin(angle+.5));g.closePath();g.fill();g.font='bold 11px system-ui';g.strokeStyle='#0a1524';g.lineWidth=3;g.strokeText(label,clamp(b.x+7,5,w-120),clamp(b.y-8,20,h-8));g.fillText(label,clamp(b.x+7,5,w-120),clamp(b.y-8,20,h-8));}
  if(location.device&&Number.isFinite(location.accuracy)){const radius=Math.max(6,Math.abs(point({east:location.accuracy,north:0}).x-w/2));g.fillStyle='#68caff22';g.strokeStyle='#68caff88';g.lineWidth=1;g.beginPath();g.arc(w/2,h/2,Math.min(radius,Math.max(w,h)*2),0,Math.PI*2);g.fill();g.stroke();}g.fillStyle='#0b1c2a';g.beginPath();g.arc(w/2,h/2,8,0,Math.PI*2);g.fill();g.fillStyle='#f6fbff';g.beginPath();g.arc(w/2,h/2,4,0,Math.PI*2);g.fill();g.font='bold 11px system-ui';g.strokeStyle='#0a1524';g.lineWidth=3;const mapLabel=location.device?'GPS location':'Selected city';g.strokeText(mapLabel,w/2+12,h/2+17);g.fillText(mapLabel,w/2+12,h/2+17);
  let speed=currentValue('wind_speed_10m'),from=currentValue('wind_direction_10m');
  if(Number.isFinite(speed)&&Number.isFinite(from)){let toward=(from+180)%360*Math.PI/180,dist=speed*1000*Number($('horizon').value)/60;arrow({x:w/2,y:h/2},point({east:Math.sin(toward)*dist,north:Math.cos(toward)*dist}),'#69ccff','Surface wind',true);}
  if(projection){const start=point(projection.start),end=point(projection.end);g.strokeStyle='#69ffb966';g.lineWidth=18;g.beginPath();g.moveTo(start.x,start.y);g.lineTo(end.x,end.y);g.stroke();arrow(start,end,'#69ffb9','Optical drift');set('projectionTitle','Conditional drift: '+direction(projection.bearing)+' · '+fmt(projection.speed,' km/h',1));set('projectionDescription','If camera calibration and the assumed '+getSettings().height+' m cloud height are correct, estimated displacement over '+projection.minutes+' minutes is shown in green. This is a geometric scenario, not a validated destination forecast.');}
  else{set('projectionTitle',mode==='demo'?'Model wind only — simulation excluded':$('calibrated').checked?'Insufficient reliable optical motion':'Awaiting optical calibration');set('projectionDescription',mode==='demo'?'The map shows forecast surface wind when available. Synthetic camera motion is never used for geographic predictions.':'Set calibration, keep the camera fixed, and wait for consistent daytime cloud-like feature motion. The blue arrow is forecast wind toward its destination, not a cloud path.');}
}
function addLog(source){if(source==='weather'&&!weather)return;if(source==='camera'||source==='demo'||source==='weather'){log.unshift({time:new Date().toISOString(),source,tracks:source==='weather'?null:result?.matched,motion:source==='weather'?null:result?.motion?.speed,cover:source==='weather'?null:result?.coverage,rain:source==='demo'?null:hourValue('precipitation_probability')});log=log.slice(0,300);renderLog();}}
function renderLog(){$('history').replaceChildren();$('export').disabled=!log.length;if(!log.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=6;td.textContent='No observations yet.';tr.append(td);$('history').append(tr);return;}for(const row of log.slice(0,20)){const tr=document.createElement('tr');for(const v of [new Date(row.time).toLocaleTimeString(),row.source,fmt(row.tracks),fmt(row.motion,'',1),fmt(row.cover,'%',1),fmt(row.rain,'%')]){const td=document.createElement('td');td.textContent=v;tr.append(td);}$('history').append(tr);}}
$('clearLog').onclick=()=>{log=[];renderLog();};$('export').onclick=()=>{const csv=['timestamp,source,matched_tracks,apparent_px_s,cloud_like_percent,model_precipitation_probability',...log.map(r=>[r.time,r.source,r.tracks??'',r.motion??'',r.cover??'',r.rain??''].join(','))].join('\n');const blob=new Blob([csv],{type:'text/csv'}),u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download='sky-observations.csv';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{drawChart();drawMap(true);},150);});window.addEventListener('visibilitychange',()=>{if(document.hidden&&mode==='camera')stopCamera('Camera stopped while tab was hidden. Restart observation when ready.');});window.addEventListener('pagehide',()=>{stopGPS();stopInstrument();if(stream)stream.getTracks().forEach(t=>t.stop());cancelAnimationFrame(raf);});
paintPlaceholder();renderWeather();drawMap();

// Preserve original dashboard and move the camera panel into the multi-source stage only when needed.
const cameraPanel=document.querySelector('.camera-panel'),originalWorkspace=$('originalWorkspace'),stage=$('observationStage'),satPanel=$('satellitePanel'),roomPanel=$('roomPanel2');
let currentMode='optical';
function setObservationMode(next){
 if(!['optical','satellite','combined','host','accessory'].includes(next))return;
 if(next!==currentMode){
  if(next==='host'||next==='satellite')stopCamera('Local observation stopped; selected mode does not need your camera.');
  if(currentMode==='host'||currentMode==='accessory')deactivateRooms();
 }
 currentMode=next;document.body.classList.remove('optical-mode','satellite-mode','combined-mode','host-mode','accessory-mode');document.body.classList.add(next+'-mode');
 for(const b of $('modeNav').querySelectorAll('[data-mode]')){b.classList.toggle('primary',b.dataset.mode===next);b.setAttribute('aria-pressed',String(b.dataset.mode===next));}
 originalWorkspace.prepend(cameraPanel);cameraPanel.hidden=false;satPanel.hidden=true;roomPanel.hidden=true;stage.hidden=true;stage.classList.remove('single');
 if(next==='combined'){stage.hidden=false;stage.append(cameraPanel,satPanel);satPanel.hidden=false;}
 if(next==='satellite'||next==='host'){stage.hidden=false;stage.classList.add('single');stage.append(satPanel);satPanel.hidden=false;}
 if(next==='accessory'){stage.hidden=false;stage.classList.add('single');stage.append(cameraPanel);}
 if(next==='host'||next==='accessory'){roomPanel.hidden=false;set('roomHeading',next==='host'?'Host control station':'Accessory sky camera');setRoomRole(next);}
 setSatelliteActive(['satellite','combined','host'].includes(next));
 if(next==='optical'){stage.hidden=true;satPanel.hidden=true;}
 requestAnimationFrame(()=>{if(next==='optical'||next==='combined'){drawChart();drawMap(true);}});
}
for(const b of $('modeNav').querySelectorAll('[data-mode]'))b.onclick=()=>setObservationMode(b.dataset.mode);
$('skyOnlyConfirmed').onchange=()=>{if(mode==='camera'){tracker.reset();result=null;}};setupInstrument();for(const id of ['manualGain','manualContrast'])$(id).oninput=()=>{$('autoExposure').checked=false;};setupReplay();setupSatellite(recordObservation);setupRooms({mode:setObservationMode,startCamera:()=> $('startCamera').onclick(),stop:()=>stopCamera(),reset:()=>{$('resetTracker').click();}});
$('connectDevices').onclick=()=>{setObservationMode(currentMode==='accessory'?'accessory':'host');$('roomPanel2').scrollIntoView({block:'start'});};
if(currentMode==='optical')setObservationMode('optical');
