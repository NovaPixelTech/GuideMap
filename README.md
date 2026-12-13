# GuideMap

A polished, zero-build turn-by-turn navigation web app in the spirit of Google Maps and Apple Maps — built for drivers, walkers, and anyone who wants to *see* where they are going.

**Live app:** https://novapixeltech.github.io/GuideMap/

![GuideMap](https://img.shields.io/badge/status-live-31e792) ![License](https://img.shields.io/badge/license-MIT-blue)

---

## Why it feels good

- **A cockpit built for the road.** The navigation screen is split into three optical zones: a smooth, flowing light-ribbon route line on the left that is always heading-up, a large glossy 3D green arrow top-right showing where the road goes right now, and an orange next-turn arrow bottom-right showing your upcoming maneuver.
- **Readable at a glance.** Every label, stat, and alert in the cockpit uses enlarged, high-contrast type — including the red turn banner — so guidance stays legible from a dashboard mount.
- **Smart turn alerts.** Inside 500 m of a turn, the upcoming arrow turns red, the panel pulses, and beeps play at increasingly dense intervals as the turn approaches. Voice guidance is one tap away.
- **Reroutes the moment you stray.** If you leave the route, GuideMap detects the deviation from consecutive GPS fixes and quietly fetches a fresh route from where you are, showing a "Recalculating route…" pill until the new line is live.
- **Car vs. walking at a glance.** Real distance and duration for both modes before you commit, with time and distance for every leg.
- **Demo drive.** Press **Demo drive** and the app simulates your trip along the route, so you can experience the whole navigation flow without moving.
- **Made for the real world.** GPS tracking with automatic follow-cam, heading-up rotation, recenter, a destination-reached popup, and graceful demo fallback when GPS is unavailable.
- **Beautifully dark.** A custom deep-green design system, CARTO dark basemap, and a layout that adapts from ultrawide desktop to a phone held sideways in a car mount.

## Features

| Area | Details |
| --- | --- |
| Search | Full-screen place picker with large, wrapping (never truncated) suggestions, current-location shortcut, keyboard navigation, swap start/end, sample Paris route |
| Routing | OSRM car and foot profiles with automatic fallback |
| Route panel | Car and walking comparison cards, route summary, step-by-step preview |
| Navigation | Three-zone cockpit: smooth heading-up light ribbon with flowing pulses and a car or walker position icon (left), glossy 3D green direction arrow (top-right, 2/3), 3D orange next-turn arrow (bottom-right, 1/3), enlarged cockpit typography |
| Rerouting | Live off-route detection from consecutive GPS fixes; fetches a fresh route from your position with a recalc status pill |
| Alerts | Red next-turn arrow under 500 m, progressive WebAudio beeps, optional speech synthesis voice prompts |
| Controls | Sound and voice toggles persisted locally, recenter, end trip |
| Arrival | "Destination reached" popup with traveled distance and elapsed time |
| Accessibility | Focus management, keyboard-driven search, ARIA labels and live regions, reduced-motion support |
| Responsive | Desktop, tablet, portrait phone, and a dedicated short-landscape driving HUD |

## Tech stack

- **Leaflet 1.9** with **CARTO dark** tiles
- **OSRM** public demo servers for driving and foot routing
- **Nominatim** for geocoding and autocomplete
- **Vanilla ES modules** — no framework, no bundler, no build step
- **WebAudio** + **SpeechSynthesis** for guidance

Everything ships as static files, so it deploys to any static host.

## Run locally

```bash
npm start
# → http://localhost:4173
```

The app is plain HTML/CSS/JS. Any static server works:

```bash
npx serve .
# or
python -m http.server 4173
```

> Opening `index.html` directly from disk will not work because ES modules require HTTP.

## Tests

Unit tests cover the geometry, route model, maneuver detection, and formatting logic:

```bash
npm test
```

Browser QA scripts (optional) exercise the full UI with Playwright:

```bash
npm i -D playwright-core
npm run qa          # end-to-end flows, alerts, reroute, arrival, failures, layout
npm run qa:overlay  # picker, modal, and arrival card fit at all sizes
```

The QA scripts launch your installed Microsoft Edge (`channel: "msedge"`). Set `GUIDEMAP_URL` to test a different URL.

## How it works

1. **Search** starts from your current location automatically, then resolves a destination to coordinates with Nominatim. Click the From field any time to pick a different start.
2. **Routing** asks OSRM for a full driving and foot route, including geometry and step-by-step maneuvers.
3. **Route model** (`js/api.js`) turns OSRM steps into maneuvers with bearings, distances, and human instructions.
4. **Navigation** (`js/nav.js`) projects the current position onto the route, computes progress, and drives the cockpit:
   - left route ribbon = perspective projection of the road ahead, locked to the driver's heading
   - green arrow bearing = heading along the road ahead
   - orange arrow bearing = bearing toward the upcoming maneuver, turning red inside 500 m
   - alert state activates at 500 m and beeps tighten as the distance shrinks
   - sustained deviation from the route (about 45 m driving / 25 m walking across consecutive accurate fixes) triggers a fresh OSRM route from the current position to the same destination
5. **Road view** (`js/roadview.js`) draws the heading-up light ribbon on canvas — a single gradient polygon with soft glow and flowing energy pulses — plus a live turn marker and destination flag.
6. **Map** (`js/mapview.js`) follows the vehicle, keeps heading up, and redraws the route.

GPS comes from `navigator.geolocation`; if permission or signal is unavailable, navigation falls back to a demo simulation automatically.

## Project layout

```
index.html            App shell and all UI markup
styles.css            Design system, HUD, responsive layouts
js/app.js             App controller: search, routes, toasts, modals
js/nav.js             Navigation engine, arrows, alerts, arrival
js/roadview.js        Heading-up canvas route ribbon for the left cockpit panel
js/api.js             Nominatim + OSRM clients and route modeling
js/geo.js             Geometry, interpolation, formatting
js/mapview.js         Leaflet wrapper: tiles, route lines, follow cam
js/audio.js           Beeps, arrival chime, voice prompts
assets/favicon.svg    Brand mark
tests/                Node unit tests
scripts/              Static server and optional browser QA
```

## Data & attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Tiles by [CARTO](https://carto.com/attributions). Routing by [OSRM](https://project-osrm.org/). Geocoding by [Nominatim](https://nominatim.org/).

The public demo servers are rate-limited and intended for light use. For production traffic, host your own OSRM and Nominatim instances.

## Deploy

Pushing to `main` triggers the GitHub Actions workflow in `.github/workflows/pages.yml`, which publishes the repository root to GitHub Pages.

## License

[MIT](LICENSE)
