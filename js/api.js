import { angleDiff, bearing, buildPath, compassLabel } from "./geo.js";

export const PROFILES = {
  car: {
    id: "car",
    label: "By car",
    short: "Car",
    modeLabel: "DRIVING",
    url: "https://routing.openstreetmap.de/routed-car/route/v1/driving",
    fallback: "https://router.project-osrm.org/route/v1/driving",
    speed: 55,
  },
  walk: {
    id: "walk",
    label: "On foot",
    short: "Walk",
    modeLabel: "WALKING",
    url: "https://routing.openstreetmap.de/routed-foot/route/v1/foot",
    fallback: null,
    speed: 5,
  },
};

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const geocodeCache = new Map();

function withTimeout(signal, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Timeout", "TimeoutError")), ms);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

async function getJson(url, { signal, timeout = 16000 } = {}) {
  const guard = withTimeout(signal, timeout);
  try {
    const response = await fetch(url, {
      signal: guard.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }
    return await response.json();
  } finally {
    guard.done();
  }
}

/* =========================================================
   Geocoding
   ========================================================= */

function shortLabel(result) {
  const address = result.address || {};
  const name = result.name || result.display_name?.split(",")[0] || "Unnamed place";
  const locality =
    address.city ||
    address.town ||
    address.village ||
    address.municipality ||
    address.county ||
    address.state;
  if (locality && locality !== name && !name.includes(locality)) {
    return `${name}, ${locality}`;
  }
  return name;
}

export async function searchPlaces(query, { signal } = {}) {
  const q = query.trim();
  if (q.length < 2) return [];
  const key = q.toLowerCase();
  if (geocodeCache.has(key)) return geocodeCache.get(key);

  const params = new URLSearchParams({
    format: "jsonv2",
    q,
    limit: "6",
    addressdetails: "1",
    dedupe: "1",
    "accept-language": "en",
  });

  const data = await getJson(`${NOMINATIM_URL}?${params}`, { signal, timeout: 12000 });
  if (!Array.isArray(data)) return [];

  const places = data
    .filter((r) => Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon)))
    .map((r) => ({
      lat: Number(r.lat),
      lng: Number(r.lon),
      name: r.name || r.display_name?.split(",")[0] || "Place",
      label: shortLabel(r),
      detail: r.display_name || "",
      type: r.type || "",
      category: r.category || "",
      osmType: r.osm_type,
      osmId: r.osm_id,
    }));

  geocodeCache.set(key, places);
  if (geocodeCache.size > 60) {
    geocodeCache.delete(geocodeCache.keys().next().value);
  }
  return places;
}

/* =========================================================
   Routing
   ========================================================= */

async function requestRoute(profile, from, to, signal) {
  const cfg = PROFILES[profile];
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const params =
    "overview=full&geometries=geojson&steps=true&alternatives=false&annotations=false";
  const url = `${cfg.url}/${coords}?${params}`;

  let data;
  try {
    data = await getJson(url, { signal, timeout: 22000 });
  } catch (error) {
    if (!cfg.fallback || error?.name === "AbortError") throw error;
    data = await getJson(`${cfg.fallback}/${coords}?${params}`, { signal, timeout: 22000 });
  }

  if (data?.code !== "Ok" || !Array.isArray(data.routes) || !data.routes.length) {
    throw new Error("No route found between these places.");
  }
  return data.routes[0];
}

/* =========================================================
   Instruction text
   ========================================================= */

function tidyModifier(modifier = "") {
  const value = String(modifier).replace(/_/g, " ");
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function roadOf(step) {
  return step?.name || step?.ref || "";
}

function ontoRoad(road) {
  return road ? ` onto ${road}` : "";
}

export function instructionFor(step, destination = "your destination") {
  const type = step?.maneuver?.type || "turn";
  const modifier = tidyModifier(step?.maneuver?.modifier || "");
  const lower = modifier.toLowerCase();
  const road = roadOf(step);
  const onto = ontoRoad(road);
  const exit = step?.maneuver?.exit;

  switch (type) {
    case "depart": {
      const heading = compassLabel(step?.maneuver?.bearing_after || 0);
      return `Head ${heading}${road ? ` on ${road}` : ""}`;
    }
    case "new name":
      return `Continue${road ? ` on ${road}` : ""}`;
    case "continue":
      if (!lower || lower === "straight") return `Continue straight${onto}`;
      return `Continue ${lower}${onto}`;
    case "fork": {
      const side = lower.includes("left") ? "left" : lower.includes("right") ? "right" : "straight";
      return `Keep ${side}${road ? ` toward ${road}` : ""}`;
    }
    case "merge":
      return `Merge ${lower || "ahead"}${onto}`;
    case "on ramp":
      return `Take the ramp${onto}`;
    case "off ramp":
      return `Take the exit${road ? ` toward ${road}` : ""}`;
    case "end of road":
      return `Turn ${lower || "ahead"} at the end of the road${onto}`;
    case "roundabout":
    case "rotary":
      return `Take exit ${exit || 1} at the roundabout${onto}`;
    case "roundabout turn":
      return `Turn ${lower || "right"} at the roundabout${onto}`;
    case "exit roundabout":
    case "exit rotary":
      return `Exit the roundabout${onto}`;
    case "use lane":
      return `Keep ${lower || "ahead"}${road ? ` on ${road}` : ""}`;
    case "arrive":
      return `Arrive at ${destination}`;
    case "turn":
    default:
      if (!lower || lower === "straight") return `Continue straight${onto}`;
      if (lower === "uturn" || lower === "u-turn") return `Make a U-turn${onto}`;
      return `Turn ${lower}${onto}`;
  }
}

function maneuverAngle(step, type) {
  const before = step?.maneuver?.bearing_before;
  const after = step?.maneuver?.bearing_after;
  if (Number.isFinite(before) && Number.isFinite(after)) {
    const diff = angleDiff(after, before);
    if (type === "roundabout" || type === "rotary") {
      return diff >= 0 ? Math.max(60, diff) : Math.min(-60, diff);
    }
    return diff;
  }
  return 0;
}

function isSignificant(step, angle) {
  const type = step?.maneuver?.type || "";
  const modifier = step?.maneuver?.modifier || "";
  const abs = Math.abs(angle);

  if (type === "depart" || type === "arrive") return false;
  if (["roundabout", "rotary", "roundabout turn", "exit roundabout", "exit rotary"].includes(type)) {
    return true;
  }
  if (type === "fork") return true;
  if (type === "turn") return abs >= 18 || ["uturn", "left", "right", "sharp left", "sharp right"].includes(modifier);
  if (type === "end of road") return true;
  if (["on ramp", "off ramp", "use lane"].includes(type)) return abs >= 12;
  if (type === "merge") return abs >= 15;
  if (type === "continue" || type === "new name") return abs >= 32;
  return abs >= 32;
}

/* =========================================================
   Route model
   ========================================================= */

export function buildRouteModel(rawRoute, profileId, destination = "your destination") {
  const coords = (rawRoute?.geometry?.coordinates || [])
    .map((pair) => ({ lat: Number(pair[1]), lng: Number(pair[0]) }))
    .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng));

  if (coords.length < 2) throw new Error("The route did not include enough geometry.");

  const path = buildPath(coords);
  const rawSteps = (rawRoute.legs || []).flatMap((leg) => leg.steps || []);
  if (!rawSteps.length) throw new Error("The route did not include directions.");

  const rawDistance = Number(rawRoute.distance) || path.total;
  const scale = rawDistance > 0 ? path.total / rawDistance : 1;

  const steps = [];
  let along = 0;
  for (let i = 0; i < rawSteps.length; i++) {
    const raw = rawSteps[i];
    const stepDistance = Math.max(0, Number(raw.distance) || 0);
    const stepDuration = Math.max(0, Number(raw.duration) || 0);
    const start = along;
    const end = i === rawSteps.length - 1 ? path.total : Math.min(path.total, along + stepDistance * scale);
    const type = raw?.maneuver?.type || "";
    const angle = maneuverAngle(raw, type);
    const road = roadOf(raw);

    steps.push({
      index: i,
      start,
      end,
      distance: Math.max(0, end - start),
      duration: stepDuration,
      type,
      modifier: raw?.maneuver?.modifier || "",
      angle,
      road,
      name: raw.name || "",
      ref: raw.ref || "",
      instruction: instructionFor(raw, destination),
      raw,
    });

    along = end;
    if (i === rawSteps.length - 1) along = path.total;
  }

  const maneuvers = [];
  for (const step of steps) {
    if (!isSignificant(step.raw, step.angle)) continue;
    if (maneuvers.some((m) => Math.abs(m.along - step.start) < 1.5)) continue;
    maneuvers.push({
      id: `m${step.index}`,
      along: step.start,
      type: step.type,
      modifier: step.modifier,
      angle: step.angle,
      instruction: step.instruction,
      road: step.road,
      exit: step.raw?.maneuver?.exit,
      distance: step.distance,
      duration: step.duration,
    });
  }

  maneuvers.push({
    id: "arrive",
    along: path.total,
    type: "arrive",
    modifier: "",
    angle: 0,
    instruction: `Arrive at ${destination}`,
    road: "",
    distance: 0,
    duration: 0,
  });
  maneuvers.sort((a, b) => a.along - b.along);

  const rawDuration = Number(rawRoute.duration);
  const avgSpeed = path.total / (rawDuration > 0 ? rawDuration : path.total / 13);
  const duration = rawDuration > 0 ? rawDuration : path.total / Math.max(1, avgSpeed);

  return {
    profile: profileId,
    path,
    steps,
    maneuvers,
    distance: path.total,
    duration,
    avgSpeed: path.total > 0 ? path.total / Math.max(1, duration) : 0,
    destination,
  };
}

export async function getRoute(profileId, from, to, { signal, destination } = {}) {
  const raw = await requestRoute(profileId, from, to, signal);
  return buildRouteModel(raw, profileId, destination);
}

/** The step covering a distance along the route. */
export function stepAt(route, progress) {
  if (!route?.steps?.length) return null;
  let current = null;
  for (const step of route.steps) {
    if (progress + 1 >= step.start && progress < step.end + 1) {
      current = step;
    }
    if (step.start > progress + 1) break;
  }
  return current || route.steps[0];
}

/** Next significant maneuver plus how far away it is. */
export function nextManeuver(route, progress) {
  if (!route?.maneuvers?.length) return null;
  const tolerance = 2;
  for (const maneuver of route.maneuvers) {
    if (maneuver.along > progress + tolerance) {
      return {
        ...maneuver,
        remaining: Math.max(0, maneuver.along - progress),
        timeRemaining:
          maneuver.type === "arrive"
            ? Math.max(0, route.duration - progress / Math.max(0.1, route.avgSpeed))
            : Math.max(0, (maneuver.along - progress) / Math.max(0.1, route.avgSpeed)),
      };
    }
  }
  const last = route.maneuvers[route.maneuvers.length - 1];
  return {
    ...last,
    remaining: Math.max(0, route.distance - progress),
    timeRemaining: Math.max(0, (route.distance - progress) / Math.max(0.1, route.avgSpeed)),
  };
}

/** Bearing to aim for, looking ahead along the route. */
export function lookAheadBearing(route, progress, lookAheadMetres) {
  if (!route?.path) return 0;
  const from = progress;
  const to = Math.min(route.distance, progress + lookAheadMetres);
  const endPoint = pointAlong(route.path, to);
  if (!endPoint) {
    return 0;
  }
  const startPoint = pointAlong(route.path, from) || route.path.coords[0];
  if (Math.abs(to - from) < 0.5) return endPoint.bearing || 0;
  return bearing(startPoint, endPoint);
}

function pointAlong(path, target) {
  const { coords, cum, total } = path;
  if (!coords.length) return null;
  if (target >= total) return coords[coords.length - 1];
  if (target <= 0) return coords[0];
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }
  const span = cum[lo + 1] - cum[lo];
  const t = span > 0 ? (target - cum[lo]) / span : 0;
  const a = coords[lo];
  const b = coords[lo + 1] || a;
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
    bearing: bearing(a, b),
  };
}
