// Pure geometry helpers for GuideMap. No browser dependencies, unit-testable.

export const EARTH_RADIUS_M = 6371008.8;

const toRad = (deg) => (deg * Math.PI) / 180;
const toDeg = (rad) => (rad * 180) / Math.PI;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** Haversine distance in metres between two {lat, lng} points. */
export function distance(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from north. */
export function bearing(a, b) {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return normalizeBearing(toDeg(Math.atan2(y, x)));
}

/** Wrap a bearing into [0, 360). */
export function normalizeBearing(value) {
  return ((value % 360) + 360) % 360;
}

/** Shortest signed difference a - b, in (-180, 180]. */
export function angleDiff(a, b) {
  let d = normalizeBearing(a - b);
  if (d > 180) d -= 360;
  return d;
}

/** Interpolate between two angles along the shortest path. */
export function lerpAngle(a, b, t) {
  return normalizeBearing(a + angleDiff(b, a) * t);
}

export function compassLabel(value) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(normalizeBearing(value) / 45) % 8];
}

/**
 * Build a path object from a list of {lat,lng} coordinates.
 * cum[i] is the distance from the start of the path to coords[i].
 */
export function buildPath(coords) {
  const clean = [];
  for (const c of coords) {
    if (!Number.isFinite(c?.lat) || !Number.isFinite(c?.lng)) continue;
    const prev = clean[clean.length - 1];
    if (prev && distance(prev, c) < 0.01) continue;
    clean.push({ lat: c.lat, lng: c.lng });
  }

  const cum = [0];
  for (let i = 1; i < clean.length; i++) {
    cum.push(cum[i - 1] + distance(clean[i - 1], clean[i]));
  }

  return {
    coords: clean,
    cum,
    total: cum[cum.length - 1] || 0,
  };
}

/**
 * Point at a given distance along a path.
 * Returns { lat, lng, bearing, index }.
 */
export function pointAt(path, target) {
  const { coords, cum, total } = path;
  if (!coords.length) return null;

  if (target <= 0) {
    const next = coords[1] || coords[0];
    return { ...coords[0], bearing: coords.length > 1 ? bearing(coords[0], next) : 0, index: 0 };
  }
  if (target >= total) {
    const last = coords[coords.length - 1];
    const prev = coords[coords.length - 2] || last;
    return { ...last, bearing: bearing(prev, last), index: coords.length - 1 };
  }

  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }

  const segLength = cum[lo + 1] - cum[lo];
  const t = segLength > 0 ? (target - cum[lo]) / segLength : 0;
  const a = coords[lo];
  const b = coords[lo + 1];
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
    bearing: bearing(a, b),
    index: lo,
  };
}

/**
 * Project a point onto the path. Returns the nearest snapped position,
 * its distance along the path, off-route distance and local bearing.
 */
export function projectOnPath(path, point) {
  const { coords, cum, total } = path;
  if (!coords.length) return null;
  if (coords.length === 1) {
    return {
      progress: 0,
      distanceToPath: distance(point, coords[0]),
      lat: coords[0].lat,
      lng: coords[0].lng,
      bearing: 0,
      index: 0,
    };
  }

  const lat0 = toRad(point.lat);
  const mPerDegLat = (Math.PI / 180) * EARTH_RADIUS_M;
  const mPerDegLng = mPerDegLat * Math.cos(lat0);

  let best = {
    progress: 0,
    distanceToPath: Infinity,
    lat: coords[0].lat,
    lng: coords[0].lng,
    bearing: 0,
    index: 0,
  };

  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const ax = (a.lng - point.lng) * mPerDegLng;
    const ay = (a.lat - point.lat) * mPerDegLat;
    const bx = (b.lng - point.lng) * mPerDegLng;
    const by = (b.lat - point.lat) * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? -(ax * dx + ay * dy) / lenSq : 0;
    t = clamp(t, 0, 1);
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(px, py);

    if (d < best.distanceToPath) {
      const segLength = cum[i + 1] - cum[i];
      best = {
        progress: cum[i] + segLength * t,
        distanceToPath: d,
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t,
        bearing: bearing(a, b),
        index: i,
      };
    }
  }

  best.progress = clamp(best.progress, 0, total);
  return best;
}

/**
 * Slice a path between two distances. Returns a coordinate array
 * suitable for Leaflet polylines, including interpolated ends.
 */
export function slicePath(path, from, to) {
  const { coords, cum, total } = path;
  if (!coords.length) return [];
  const start = clamp(Math.min(from, to), 0, total);
  const end = clamp(Math.max(from, to), 0, total);
  if (end - start < 0.2) return [];

  const result = [];
  const fromPoint = pointAt(path, start);
  result.push({ lat: fromPoint.lat, lng: fromPoint.lng });

  for (let i = 0; i < coords.length; i++) {
    if (cum[i] > start + 0.05 && cum[i] < end - 0.05) {
      result.push({ lat: coords[i].lat, lng: coords[i].lng });
    }
  }

  const toPoint = pointAt(path, end);
  result.push({ lat: toPoint.lat, lng: toPoint.lng });
  return result;
}

/* ---------------------------------------------------------
   Formatting
   --------------------------------------------------------- */

export function formatDistance(metres, { compact = false } = {}) {
  const m = Math.max(0, Number(metres) || 0);
  if (m < 10) return compact ? "10 m" : "10 m";
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  const km = m / 1000;
  if (km < 10) {
    const rounded = Math.round(km * 10) / 10;
    return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)} km`;
  }
  return `${Math.round(km)} km`;
}

export function splitDistance(metres) {
  if (metres < 1000) {
    return { value: `${Math.max(0, Math.round(metres / 10) * 10)}`, unit: "m" };
  }
  const km = metres / 1000;
  const rounded = km < 10 ? Math.round(km * 10) / 10 : Math.round(km);
  return { value: `${rounded}`, unit: "km" };
}

export function formatDuration(seconds, { compact = false } = {}) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 45) return compact ? "now" : `${Math.max(1, Math.round(s / 5) * 5)} s`;
  if (s < 3600) {
    const minutes = Math.max(1, Math.round(s / 60));
    return `${minutes} min`;
  }
  const hours = Math.floor(s / 3600);
  const minutes = Math.round((s % 3600) / 60);
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}

/** Short countdown for the next maneuver, e.g. "24 s" or "3 min". */
export function formatCountdown(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  return formatDuration(s);
}

export function formatClock(date = new Date()) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatEta(secondsFromNow) {
  return formatClock(new Date(Date.now() + Math.max(0, secondsFromNow) * 1000));
}

export function destinationLabel(place) {
  if (!place) return "your destination";
  return place.label || place.name || "your destination";
}
