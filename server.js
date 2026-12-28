import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {createPairingHandler} from './pairing.js';
import {createRoomHandler} from './rooms.js';
import {createSatelliteHandler} from './satellite.js';
const root = fileURLToPath(new URL('./public/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.ico':'image/x-icon'};
const pairing=createPairingHandler(),rooms=createRoomHandler(),satellite=createSatelliteHandler();
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy','camera=(self), geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), microphone=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' https://api.open-meteo.com https://air-quality-api.open-meteo.com https://geocoding-api.open-meteo.com; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
  const u=new URL(req.url,'http://localhost');
  if(await pairing(req,res,u)||await rooms(req,res,u)||await satellite(req,res,u))return;
  if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);return res.end();} if(u.pathname==='/health'||u.pathname==='/healthz'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({ok:true,version:'2.0.0',name:'Sky Intelligence'}))}
  try{
    const rel=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)); const p=path.resolve(root,rel);
    if(!p.startsWith(path.resolve(root)+path.sep))throw Error('invalid path');
    const data=await readFile(p);res.setHeader('Content-Type',types[path.extname(p)]||'application/octet-stream');res.setHeader('Cache-Control','no-cache');res.end(req.method==='HEAD'?undefined:data);
  }catch{res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found')}
});
server.listen(Number(process.env.PORT)||3000,'0.0.0.0',()=>console.log('Sky Intelligence listening'));
process.on('SIGTERM',()=>{pairing.close();rooms.close();server.close(()=>process.exit(0));});
