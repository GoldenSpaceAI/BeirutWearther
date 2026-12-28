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
- Optional approximate device location (rounded to 0.02° before provider requests), or explicit city search.
- Open-Meteo weather models and CAMS air-quality forecast, including local temperature, humidity, dew point, UV, pressure, gusts, cloud cover, rain likelihood, visibility, wind at multiple heights, CAPE, solar irradiance and forecast charts.
- Local daylight cloud-like mask and up to 400 feature tracks using corner scoring, local patch matching and forward/backward consistency checks. No cloud video is uploaded. Simulation is explicitly synthetic.
- Optional calibrated optical projection: pinhole camera rays intersect a user-assumed horizontal cloud plane. Map shows a separate model surface-wind-to arrow. No true radar, cloud altitude measurement, or verified cloud destination. Motion can be wrong if the camera moves, if clouds are featureless, or if the assumed altitude/heading/FOV is wrong.
- Rain assessment uses model forecast and descriptive optical cues, not a validated per-cloud rain classifier. Do not rely on this app for safety or severe-weather decisions.
- In-memory CSV observation export, without images or precise location. No login, DB, tracking or analytics.
  
## Sources and limitations
Open-Meteo forecast and CAMS air quality are model outputs, not local sensor measurements. The free public endpoints are intended for non-commercial usage; review licensing and limits before commercial deployment. Map layers are OpenStreetMap tiles with attribution. Approximate coordinates or city queries go directly to the chosen data providers when requested. Map tiles reveal the approximate viewed region. No exact coordinates are stored on the server. No location access occurs until requested. Night-time and non-sky imagery are unsuitable for the optical heuristic.
