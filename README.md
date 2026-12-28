# Sky Intelligence — Atmosphere observatory
A browser-first research prototype replacing the original scratch Beirut weather app. No Arduino, API keys, paid API subscriptions or third-party scripts. Node's built-in HTTP server serves the application.
  
## Run
```sh
npm install
npm test
npm start
```
Open http://localhost:3000. Render uses the existing npm install / npm start configuration. HTTPS (or localhost) is required for camera and geolocation permissions.

## Capabilities
- Optional high-accuracy device GPS with fresh fixes and reported accuracy. Exact coordinates are held only in browser memory; weather API requests use a 0.005° rounded area. City search is also supported.
- Open-Meteo weather models and CAMS air-quality forecast, including local temperature, humidity, dew point, UV, pressure, gusts, cloud cover, rain likelihood, visibility, wind at multiple heights, CAPE, solar irradiance and forecast charts.
- Strict daylight cloud-like segmentation based on blue-sky context, connected cloud-region selection and geometric rejection of obvious structures; manual overcast mode requires sky-only framing. Up to 400 feature tracks using corner scoring, local patch matching and forward/backward consistency checks. Each feature receives a persistent identity; no per-frame point reseeding. Recoverable lost tracks can reacquire their original identity. Short-lived segmentation hysteresis preserves support but vetoes currently blue pixels, and uncertain points are visibly held in amber only while still inside cloud-supported cores. Held points do not contribute to motion or geographic projections. New identities are only added after a sustained change in the cloud mask and substantial tracking loss, or manual reset. No cloud video is uploaded. Simulation is explicitly synthetic.
- Optional calibrated optical projection: pinhole camera rays intersect a user-assumed horizontal cloud plane. Map shows a separate model surface-wind-to arrow. No true radar, cloud altitude measurement, or verified cloud destination. Motion can be wrong if the camera moves, if clouds are featureless, or if the assumed altitude/heading/FOV is wrong.
- Rain assessment uses model forecast and descriptive optical cues, not a validated per-cloud rain classifier. Do not rely on this app for safety or severe-weather decisions.
- In-memory CSV observation export, without images or precise location. No login, DB, tracking or analytics.
  
## Sources and limitations
Open-Meteo forecast and CAMS air quality are model outputs, not local sensor measurements. The free public endpoints are intended for non-commercial usage; review licensing and limits before commercial deployment. Map layers are OpenStreetMap tiles with attribution. Rounded weather coordinates or city queries go directly to chosen providers when requested. Map tiles reveal the approximate viewed region. No exact coordinates are stored on the server. No location access occurs until requested. Strict mode rejects frames lacking blue-sky evidence; it is a conservative heuristic, not a trained semantic segmentation model, and may miss real clouds or confuse some objects. Night-time and non-sky imagery are unsuitable for the optical heuristic.

## Automatic low light and paired viewer
The camera asks for continuous device exposure/white balance if supported, then applies bounded adaptive digital exposure and gamma only when the image is dark. Near-black or contrast-free frames are not tracked. Strict mode is for daylight; **Night sky only** is a manual sky-only mode for visible illuminated cloud-like regions. Enhancement cannot recover information in darkness or identify unilluminated clouds. Never rely on this experimental camera for hazardous weather decisions.

To connect two devices: on the viewer choose **Connect device → This device is the viewer**. On the camera device enter the eight-character code or scan the locally generated QR using its normal QR camera scanner. The viewer must approve the request; start the camera locally, and then explicitly start sharing. The viewer can toggle dots, trails, region outlines, display brightness and fullscreen. The HTTPS relay holds only the latest compressed still and tracking metadata in volatile memory. It deliberately sends no microphone, GPS coordinates, or recordings; it is not end-to-end encrypted against the hosting provider. Sessions have one-time expiring codes, bearer tokens, heartbeat/size/rate bounds and a 30-minute hard limit. Disconnection, stopping the camera, or leaving the camera tab ends the share. The sender and viewer must have internet access; the relay can drop frames or disconnect during provider restarts. No remote camera activation or remote camera permission is possible.
