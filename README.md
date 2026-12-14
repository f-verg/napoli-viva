# Napoli Viva — the city in motion (v0.2)

A deployable, responsive interactive map of Naples, using geographically accurate OpenStreetMap vector tiles and a stylized 3D building layer. Not an official journey planner.

## Run locally

Requires Python 3.10+ and an internet connection in the server and browser. No pip dependencies.

```sh
python server.py
```

Open http://localhost:8000. The official ANM static GTFS is requested on demand and cached for six hours. If it is unavailable you can download an authorized GTFS ZIP and set `GTFS_FILE=/path/to/gtfs.zip`. No transport positions are invented as a fallback.

## Enable the actual GPS feed

Read https://proxy.busone.app/anm/?lang=en and the original source conditions first. BusOne allows eligible noncommercial use with attribution and identified requests; commercial use requires prior written agreement. Configure your identity and appropriate use category. Do not send dummy contact details. A separate BusOne static catalog is used to match GPS route names and classifications; official ANM GTFS is retained for rail. Example for an eligible, authorized noncommercial project:

```sh
export BUSONE_ENABLED=true
export BUSONE_CLIENT='Your Name/Napoli Viva; your-real-contact@example.com'
export BUSONE_USE=nonprofit
export GPS_GTFS_URL=https://proxy.busone.app/anm/gtfs.zip
python server.py
```

The proxy's surface GPS coverage is not guaranteed to include all trams and does not establish subway tracking. The proxy static catalog is separate from the official ANM rail timetable. Unmatched vehicles show gray, not an invented class. A vehicle timestamp must be present and no more than 5 minutes old. The server caches data for 18 seconds and the browser refreshes 20 seconds after each completed request. Vehicle movement between actual observations is not fabricated. The UI shows unavailable feeds as unavailable. This version does not expose real-time arrival predictions or service alerts.

## Deploy

Push this folder to a Git repository and deploy as a Docker web service (Azure App Service for Containers, Render, Fly.io, or another Docker host). Expose port 8000 or set `PORT` as required. Set the environment variables in the host's settings; do not commit personal contact data. Health endpoint: `/health`. For Azure, use an image built from the Dockerfile and set the container target port to 8000. Add your custom domain and HTTPS through the host. For production traffic, configure monitoring, request limiting and review the tile and data provider terms. Do not use a static-only host such as GitHub Pages unless you separately host the backend and change the API URLs.

```sh
docker build -t napoli-viva .
docker run --rm -p 8000:8000 napoli-viva
```

## Layers and limitations

- MapLibre GL JS and OpenFreeMap render the real OSM map. The cel-shaded treatment uses flat directional shading and a palette informed by [MM's public-domain photograph of Palazzo Reale](https://commons.wikimedia.org/wiki/File:NapoliPalazzoReale.jpg). Select **Piazza del Plebiscito** to open the first detailed district, where mapped building footprints receive illustrated plaster, tuff and stone textures from zoom 16. Heights use mapped values where available and estimates otherwise. The textures are not surveyed facades, roofs are not independently reconstructed, and unmapped buildings are not invented. Elsewhere, buildings retain flat-shaded extrusions. Optional real terrain uses AWS Terrarium elevation tiles. Landmark markers are illustrations, not architectural 3D meshes.
- ANM bus, trolleybus and tram GPS from BusOne where supported, identified and fresh. Some types may be unknown if the IDs do not match. Underground positions are not verified GPS.
- Metro, rail and funicular positions are estimated from GTFS service calendars and stop times, with route-shape interpolation when available. They do not account for disruption or delays. Lines without shapes are schematic straight lines between stops. Vehicles are not real-time observations.
- Fiat Panda, Fiat 500, Lancia Ypsilon and Renault Clio use distinct illustrated silhouettes along rendered roads, not measured traffic. Traffic does not model turn restrictions, one-way streets or lanes. At zoom 17 and above, animated pedestrians use mapped pedestrian streets and paths; they are simulated, not tracked, and do not imply verified sidewalk coverage. Boats use an authorized AIS GeoJSON feed if configured and fresh, otherwise illustrative offshore paths.
- Pan, zoom, rotate, 2D/3D toggle, layer toggles, neighborhood navigation, vehicle click details, local clock, animation pause, mobile layout, optional terrain, guided cinematic tour, auto/day/night modes, weather-based rain overlay.

## Data attribution

OpenStreetMap contributors (https://www.openstreetmap.org/copyright), OpenFreeMap (https://openfreemap.org/), MapLibre (https://maplibre.org/), ANM (https://www.anm.it/), BusOne (https://busone.app) and original sources. Their respective data and software terms apply. This code does not bundle map tiles or provider datasets.

## Validation

`python -m unittest -v test_server.py` exercises synthetic GTFS schedules and freshness logic. `node --check public/app.js` checks JavaScript syntax. A live visual/browser and upstream connection test is required before public launch; the build environment had no external DNS access.


## v0.2 atmosphere and vessel configuration

- Terrain: use the **3D terrain** toggle. Source: Mapzen/AWS Terrain Tiles (Terrarium encoding). Check service and source-data terms before public launch.
- Landmark illustrations are stylized symbols anchored at approximate landmark coordinates. They are not photogrammetry or custom architectural meshes. The underlying map remains OSM.
- Auto lighting uses Open-Meteo's `is_day` when configured; otherwise it uses an approximate 07:00–18:00 local daylight window. Rain and sea state are model-based, not sensor observations.
- Enable `WEATHER_ENABLED=true` only after confirming your usage is permitted under https://open-meteo.com/en/terms. `WEATHER_URL` and `MARINE_URL` may be overridden with compatible authorized URLs. Weather is server-cached for ten minutes. Open-Meteo attribution is displayed.
- For vessels, set `AIS_GEOJSON_URL`, `AIS_SOURCE_NAME`, and optionally `AIS_BEARER_TOKEN` to an authorized AIS provider adapter that returns a GeoJSON FeatureCollection. Each Point must have properties `mmsi` (nine-digit string), `observed` (Unix seconds), optional `name`, and optional `bearing` (degrees 0–359). Only fresh (≤5 min) positions in the region are exposed. A missing feed never produces fake AIS. AISStream is scheduled to shut down 31 December 2026; no dependency on it is included. This is a provider-neutral adapter, not an active subscription or a direct connector to a named AIS vendor.
- Before public launch, configure permitted data feeds, confirm live responses in a browser and review map tile provider capacity and permissions. Credentials belong in hosting secrets, never Git.

## Repository and CI

Create a private empty repository under your account, then from this project directory:

```sh
git init -b main
git add .
git commit -m "Initial Napoli Viva v0.2"
git remote add origin https://github.com/f-verg/napoli-viva.git
git push -u origin main
```

GitHub Actions runs the Python tests, JavaScript syntax validation and Docker build on pushes and pull requests.
