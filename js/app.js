import {
  destinationLabel,
  distance as geoDistance,
  formatDistance,
  formatDuration,
  formatEta,
} from "./geo.js";
import { getRoute, searchPlaces, PROFILES } from "./api.js";
import { MapView } from "./mapview.js";
import { NavAudio } from "./audio.js";
import { RoadView } from "./roadview.js";
import { NavigationSession } from "./nav.js";

const $ = (id) => document.getElementById(id);

const els = {
  planner: $("planner"),
  routePanel: $("routePanel"),
  routeStatus: $("routeStatus"),
  searchForm: $("searchForm"),
  modeGrid: $("modeGrid"),
  modeCards: Array.from(document.querySelectorAll(".mode-card")),
  startInput: $("startInput"),
  endInput: $("endInput"),
  startSuggest: $("startSuggest"),
  endSuggest: $("endSuggest"),
  locateBtn: $("locateBtn"),
  clearEndBtn: $("clearEndBtn"),
  swapBtn: $("swapBtn"),
  sampleBtn: $("sampleBtn"),
  startBtn: $("startBtn"),
  startBtnText: $("startBtnText"),
  demoBtn: $("demoBtn"),
  summaryMode: $("summaryMode"),
  summaryTime: $("summaryTime"),
  summaryDist: $("summaryDist"),
  summaryEta: $("summaryEta"),
  mapHint: $("mapHint"),
  zoomInBtn: $("zoomInBtn"),
  zoomOutBtn: $("zoomOutBtn"),
  locateMapBtn: $("locateMapBtn"),
  toastHost: $("toastHost"),
  aboutBtn: $("aboutBtn"),
  aboutModal: $("aboutModal"),
  aboutCloseBtn: $("aboutCloseBtn"),
  navScreen: $("navScreen"),
  navModeChip: $("navModeChip"),
  navDemoChip: $("navDemoChip"),
  navBackBtn: $("navBackBtn"),
  roadCanvas: $("roadCanvas"),
  laneDest: $("laneDest"),
  endBtn: $("endBtn"),
  soundBtn: $("soundBtn"),
  voiceBtn: $("voiceBtn"),
  compassNeedle: $("compassNeedle"),
  compassText: $("compassText"),
  turnAlert: $("turnAlert"),
  alertTitle: $("alertTitle"),
  alertSub: $("alertSub"),
  recenterWrap: $("recenterWrap"),
  recenterBtn: $("recenterBtn"),
  greenArrowRotor: $("greenArrowRotor"),
  turnArrowRotor: $("turnArrowRotor"),
  nowDial: $("nowDial"),
  nextBlock: $("nextBlock"),
  nextDial: $("nextDial"),
  currentRoad: $("currentRoad"),
  headingText: $("headingText"),
  turnKicker: $("turnKicker"),
  turnCap: $("turnCap"),
  turnTitle: $("turnTitle"),
  turnRoad: $("turnRoad"),
  turnDistance: $("turnDistance"),
  turnDistanceUnit: $("turnDistanceUnit"),
  turnTime: $("turnTime"),
  approachFill: $("approachFill"),
  remainDistance: $("remainDistance"),
  remainTime: $("remainTime"),
  etaTime: $("etaTime"),
  speedValue: $("speedValue"),
  tripFill: $("tripFill"),
  tripLabel: $("tripLabel"),
  arrival: $("arrival"),
  arrivalDest: $("arrivalDest"),
  arrivalDist: $("arrivalDist"),
  arrivalTime: $("arrivalTime"),
  arrivalDoneBtn: $("arrivalDoneBtn"),
};

const SAMPLE = {
  start: {
    lat: 48.8583701,
    lng: 2.2944813,
    label: "Eiffel Tower, Paris",
    name: "Eiffel Tower",
    detail: "Champ de Mars, 5 Av. Anatole France, Paris",
  },
  end: {
    lat: 48.8606111,
    lng: 2.337644,
    label: "Louvre Museum, Paris",
    name: "Louvre Museum",
    detail: "Rue de Rivoli, 75001 Paris, France",
  },
};

const state = {
  start: null,
  end: null,
  routes: { car: null, walk: null },
  errors: { car: null, walk: null },
  mode: "car",
  loading: false,
  starting: false,
  requestId: 0,
  routeController: null,
  selected: null,
  lastFocused: null,
  startIsCurrent: false,
  startTouched: false,
};

const mapView = new MapView($("map"));
const audio = new NavAudio();
const roadView = new RoadView($("roadCanvas"));
const nav = new NavigationSession({
  mapView,
  audio,
  roadView,
  els,
  onExit: endNavigation,
  onArrive: showArrival,
  onError: (message) => toast(message, "error"),
});

/* =========================================================
   Toasts
   ========================================================= */

const TOAST_ICONS = {
  info: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="M12 11v5.5M12 7.5v.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  error: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="m9 9 6 6M15 9l-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  success: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7"/><path d="m8 12 2.8 2.8L16.5 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function toast(message, type = "info", duration = 4600) {
  if (!els.toastHost) return;
  while (els.toastHost.children.length >= 3) {
    els.toastHost.firstElementChild?.remove();
  }
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.type = type;
  el.innerHTML = `<span class="toast-icon">${TOAST_ICONS[type] || TOAST_ICONS.info}</span><span class="toast-text"></span>`;
  el.querySelector(".toast-text").textContent = message;
  els.toastHost.append(el);
  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 320);
  }, duration);
}

/* =========================================================
   Helpers
   ========================================================= */

function getCurrentPosition(options = {}) {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("Geolocation is not available."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (fix) =>
        resolve({
          lat: fix.coords.latitude,
          lng: fix.coords.longitude,
          heading: fix.coords.heading,
          accuracy: fix.coords.accuracy,
        }),
      reject,
      {
        enableHighAccuracy: true,
        maximumAge: 4000,
        timeout: 9000,
        ...options,
      }
    );
  });
}

function updateClearButton() {
  els.clearEndBtn.hidden = !els.endInput.value.trim();
}

function setRoutePanelHidden(hidden) {
  els.routePanel.hidden = hidden;
  els.planner.classList.toggle("has-route", !hidden);
  updateMapHint();
}

function updateMapHint() {
  const show = !state.loading && !state.routes[state.mode] && els.routePanel.hidden;
  els.mapHint.classList.toggle("is-hidden", !show);
}

function invalidateRoutes({ clearMap = true } = {}) {
  state.routeController?.abort();
  state.routeController = null;
  state.requestId += 1;
  state.routes = { car: null, walk: null };
  state.errors = { car: null, walk: null };
  state.selected = null;
  state.loading = false;
  if (clearMap) mapView.clearPreview();
  els.startBtn.disabled = true;
  els.demoBtn.disabled = true;
  setRoutePanelHidden(true);
  resetModeCards();
  els.routeStatus.className = "route-status";
  els.routeStatus.textContent = "Ready";
}

function resetModeCards() {
  for (const card of els.modeCards) {
    card.classList.remove("is-loading");
    card.disabled = false;
    card.setAttribute("aria-pressed", "false");
    card.querySelector("[data-time]").textContent = "—";
    card.querySelector("[data-dist]").textContent = "—";
  }
}

function setLoadingUI(loading) {
  state.loading = loading;
  updateMapHint();
  if (loading) {
    setRoutePanelHidden(false);
    els.routeStatus.className = "route-status is-loading";
    els.routeStatus.textContent = "Finding routes…";
    els.startBtn.disabled = true;
    els.demoBtn.disabled = true;
    els.startBtn.classList.remove("is-loading");
    for (const card of els.modeCards) {
      card.classList.add("is-loading");
      card.disabled = true;
      card.setAttribute("aria-pressed", "false");
      card.querySelector("[data-time]").textContent = "…";
      card.querySelector("[data-dist]").textContent = "…";
    }
    els.summaryTime.textContent = "—";
    els.summaryDist.textContent = "—";
    els.summaryEta.textContent = "—";
  }
}

function placeFromFix(fix) {
  return {
    lat: fix.lat,
    lng: fix.lng,
    label: "My location",
    name: "My location",
    detail: "Your current position",
  };
}

/**
 * Default the trip to "My location" as early as possible, without ever
 * fighting the user: if they start typing or pick a place while we wait
 * for the GPS fix, their choice wins.
 */
async function prefillCurrentLocation() {
  if (state.start || els.startInput.value.trim()) return;
  const before = els.startInput.value;
  state.startLocating = true;
  els.startInput.placeholder = "Finding your location…";
  els.locateBtn.classList.add("is-locating");

  try {
    const fix = await getCurrentPosition({ timeout: 12000 });
    if (state.start || state.startTouched || els.startInput.value.trim() !== before.trim()) return;
    const place = placeFromFix(fix);
    state.start = place;
    state.startIsCurrent = true;
    els.startInput.value = place.label;
    els.startInput.classList.add("has-current");
    mapView.goTo(fix, 15);
    updateMapHint();
    if (state.end) void loadRoutes();
  } catch {
    if (state.start || state.startTouched) return;
    els.locateBtn.classList.add("is-nudge");
  } finally {
    state.startLocating = false;
    els.startInput.placeholder = "Your starting point";
    els.locateBtn.classList.remove("is-locating");
  }
}

/* =========================================================
   Autocomplete
   ========================================================= */

function setupAutocomplete({ key, input, dropdown, onSelect, onEdit }) {
  let timer = null;
  let controller = null;
  let items = [];
  let activeIndex = -1;
  let lastQuery = "";

  const setExpanded = (open) => input.setAttribute("aria-expanded", String(open));

  function close() {
    dropdown.classList.remove("is-open");
    setExpanded(false);
    activeIndex = -1;
  }

  function setState(html) {
    dropdown.replaceChildren();
    const el = document.createElement("div");
    el.className = "suggest-state";
    el.innerHTML = html;
    dropdown.append(el);
    dropdown.classList.add("is-open");
    setExpanded(true);
  }

  function highlight(index) {
    const nodes = Array.from(dropdown.querySelectorAll(".suggest-item"));
    nodes.forEach((node, i) => node.classList.toggle("is-active", i === index));
    if (nodes[index]) {
      nodes[index].scrollIntoView({ block: "nearest" });
    }
  }

  function choose(place) {
    items = [];
    controller?.abort();
    clearTimeout(timer);
    close();
    onSelect(place);
  }

  function render() {
    dropdown.replaceChildren();
    if (!items.length) {
      setState("No places found. Try a more specific search.");
      return;
    }
    items.forEach((place, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "suggest-item";
      button.setAttribute("role", "option");
      button.innerHTML = `
        <span class="suggest-pin"><svg viewBox="0 0 24 24" fill="none"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="10" r="2.4" stroke="currentColor" stroke-width="1.6"/></svg></span>
        <span class="suggest-text"><span class="suggest-name"></span><span class="suggest-detail"></span></span>`;
      button.querySelector(".suggest-name").textContent = place.label;
      button.querySelector(".suggest-detail").textContent = place.detail || "";
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", () => choose(place));
      dropdown.append(button);
    });
    dropdown.classList.add("is-open");
    setExpanded(true);
    activeIndex = -1;
  }

  async function runSearch(query) {
    if (query.length < 2) {
      close();
      return;
    }
    if (query === lastQuery && items.length) {
      dropdown.classList.add("is-open");
      setExpanded(true);
      return;
    }
    lastQuery = query;
    controller?.abort();
    controller = new AbortController();
    const current = controller;
    setState('<span class="mini-spinner"></span> Searching places…');
    try {
      const results = await searchPlaces(query, { signal: current.signal });
      if (current.signal.aborted) return;
      items = results;
      render();
    } catch (error) {
      if (current.signal.aborted || error?.name === "AbortError") return;
      items = [];
      setState("Search is unavailable right now. Check your connection.");
    }
  }

  input.addEventListener("input", () => {
    onEdit(input.value);
    items = [];
    lastQuery = "";
    clearTimeout(timer);
    controller?.abort();
    const query = input.value.trim();
    if (query.length < 2) {
      close();
      return;
    }
    timer = setTimeout(() => runSearch(query), 380);
  });

  input.addEventListener("focus", () => {
    if (items.length) {
      dropdown.classList.add("is-open");
      setExpanded(true);
    }
  });

  input.addEventListener("keydown", (event) => {
    const open = dropdown.classList.contains("is-open");
    if (event.key === "ArrowDown") {
      if (!open) return;
      event.preventDefault();
      activeIndex = Math.min(items.length - 1, activeIndex + 1);
      highlight(activeIndex);
    } else if (event.key === "ArrowUp") {
      if (!open) return;
      event.preventDefault();
      activeIndex = Math.max(0, activeIndex - 1);
      highlight(activeIndex);
    } else if (event.key === "Enter") {
      if (open && items.length) {
        event.preventDefault();
        choose(items[activeIndex >= 0 ? activeIndex : 0]);
      }
    } else if (event.key === "Escape") {
      close();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (!dropdown.contains(event.target) && event.target !== input) close();
  });

  return {
    close,
    clear() {
      items = [];
      close();
    },
    key,
  };
}

const startSearch = setupAutocomplete({
  key: "start",
  input: els.startInput,
  dropdown: els.startSuggest,
  onSelect: (place) => selectPlace("start", place),
  onEdit: (value) => handleEdit("start", value),
});

const endSearch = setupAutocomplete({
  key: "end",
  input: els.endInput,
  dropdown: els.endSuggest,
  onSelect: (place) => selectPlace("end", place),
  onEdit: (value) => handleEdit("end", value),
});

// While the field reads "My location", focusing it selects the text so
// typing instantly replaces it with a custom starting point.
els.startInput.addEventListener("focus", () => {
  if (state.startIsCurrent) requestAnimationFrame(() => els.startInput.select());
});

function handleEdit(key, value) {
  if (key === "start") {
    state.startTouched = true;
    state.startIsCurrent = false;
    els.startInput.classList.remove("has-current");
    els.locateBtn.classList.remove("is-nudge");
  }
  const current = state[key];
  if (current && value.trim() !== current.label) {
    state[key] = null;
    invalidateRoutes();
  }
  if (key === "end") updateClearButton();
}

function selectPlace(key, place) {
  state[key] = place;
  const input = key === "start" ? els.startInput : els.endInput;
  input.value = place.label;
  if (key === "start") {
    state.startTouched = true;
    state.startIsCurrent = place.label === "My location";
    input.classList.toggle("has-current", state.startIsCurrent);
    els.locateBtn.classList.remove("is-nudge");
  }
  if (key === "end") updateClearButton();
  mapView.flyToPlace(place, 13.75);

  if (state.start && state.end) {
    loadRoutes();
  } else {
    setRoutePanelHidden(true);
    updateMapHint();
  }
}

/* =========================================================
   Routing
   ========================================================= */

async function fetchBoth(from, to, signal) {
  const [car, walk] = await Promise.allSettled([
    getRoute("car", from, to, { signal, destination: to.label }),
    getRoute("walk", from, to, { signal, destination: to.label }),
  ]);
  return {
    car: car.status === "fulfilled" ? car.value : null,
    walk: walk.status === "fulfilled" ? walk.value : null,
    carError: car.status === "rejected" ? car.reason : null,
    walkError: walk.status === "rejected" ? walk.reason : null,
  };
}

function applyRoutes(result) {
  state.errors = {
    car: result.carError,
    walk: result.walkError,
  };
  state.routes = {
    car: result.car,
    walk: result.walk,
  };
  const available = ["car", "walk"].filter((mode) => state.routes[mode]);
  if (!available.length) {
    state.selected = null;
    els.routeStatus.className = "route-status is-error";
    els.routeStatus.textContent = "No route found";
    els.startBtn.disabled = true;
    els.demoBtn.disabled = true;
    for (const card of els.modeCards) {
      card.classList.remove("is-loading");
      card.disabled = true;
      card.setAttribute("aria-pressed", "false");
      card.querySelector("[data-time]").textContent = "No route";
      card.querySelector("[data-dist]").textContent = "Unavailable";
    }
    els.summaryMode.textContent = "—";
    els.summaryTime.textContent = "—";
    els.summaryDist.textContent = "—";
    els.summaryEta.textContent = "—";
    updateMapHint();
    return false;
  }

  if (!state.routes[state.mode]) {
    state.mode = available[0];
  }
  state.selected = selectedModeModel();
  renderRoutes();
  mapView.showRoute(state.selected);
  setRoutePanelHidden(false);
  updateMapHint();
  return true;
}

async function loadRoutes({ quiet = false } = {}) {
  if (!state.start || !state.end) return false;
  if (geoDistance(state.start, state.end) < 12) {
    toast("Start and destination are too close. Pick another destination.", "info");
    return false;
  }

  state.routeController?.abort();
  state.routeController = new AbortController();
  const controller = state.routeController;
  const requestId = ++state.requestId;

  setLoadingUI(true);

  const result = await fetchBoth(state.start, state.end, controller.signal);
  if (requestId !== state.requestId) return false;

  state.loading = false;
  const ok = applyRoutes(result);
  if (!ok && !quiet) {
    toast("Couldn't find a route between those places. Try another destination.", "error");
  }
  if (ok && !quiet) {
    const mode = PROFILES[state.mode];
    toast(`${mode.short} route ready · ${formatDistance(state.selected.distance)}`, "success", 3200);
  }
  return ok;
}

function selectedModeModel() {
  return state.routes[state.mode] || null;
}

function renderRoutes() {
  els.routeStatus.className = "route-status";
  const available = ["car", "walk"].filter((mode) => state.routes[mode]).length;
  els.routeStatus.textContent = available === 2 ? "Car & walking routes" : "One route available";

  for (const card of els.modeCards) {
    const mode = card.dataset.mode;
    const route = state.routes[mode];
    const isSelected = mode === state.mode && route;
    card.classList.remove("is-loading");
    card.disabled = !route;
    card.setAttribute("aria-pressed", String(Boolean(isSelected)));
    card.querySelector("[data-time]").textContent = route ? formatDuration(route.duration) : "No route";
    card.querySelector("[data-dist]").textContent = route
      ? `${formatDistance(route.distance)} · ${mode === "car" ? "drive" : "walk"}`
      : "Unavailable";
  }

  renderSummary();
}

function renderSummary() {
  const route = selectedModeModel();
  if (!route) return;
  const isCar = state.mode === "car";
  els.summaryMode.textContent = isCar ? "By car" : "On foot";
  els.summaryTime.textContent = formatDuration(route.duration);
  els.summaryDist.textContent = formatDistance(route.distance);
  els.summaryEta.textContent = `Arrive ${formatEta(route.duration)}`;
  els.startBtn.disabled = false;
  els.demoBtn.disabled = false;
  els.startBtnText.textContent = isCar ? "Start driving navigation" : "Start walking navigation";
  els.startBtn.classList.remove("is-loading");
}

function chooseMode(mode) {
  if (!state.routes[mode]) return;
  state.mode = mode;
  state.selected = state.routes[mode];
  renderRoutes();
  mapView.showRoute(state.selected);
}

for (const card of els.modeCards) {
  card.addEventListener("click", () => {
    if (state.loading) return;
    chooseMode(card.dataset.mode);
  });
}

/* =========================================================
   Planner interactions
   ========================================================= */

els.searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = document.activeElement;
  if (input instanceof HTMLInputElement) {
    const dropdown = input.id === "startInput" ? els.startSuggest : els.endSuggest;
    const first = dropdown.querySelector(".suggest-item");
    first?.click();
  }
});

els.swapBtn.addEventListener("click", () => {
  if (!state.start && !state.end) return;
  [state.start, state.end] = [state.end, state.start];
  state.startTouched = true;
  state.startIsCurrent = false;
  els.startInput.classList.remove("has-current");
  [els.startInput.value, els.endInput.value] = [els.endInput.value, els.startInput.value];
  updateClearButton();
  startSearch.close();
  endSearch.close();
  els.swapBtn.classList.remove("is-swapping");
  void els.swapBtn.offsetWidth;
  els.swapBtn.classList.add("is-swapping");

  if (state.start && state.end) {
    loadRoutes();
  } else {
    invalidateRoutes();
    if (state.start) mapView.flyToPlace(state.start, 13.75);
    else if (state.end) mapView.flyToPlace(state.end, 13.75);
  }
});

els.clearEndBtn.addEventListener("click", () => {
  state.end = null;
  els.endInput.value = "";
  updateClearButton();
  invalidateRoutes();
  els.endInput.focus();
});

els.locateBtn.addEventListener("click", async () => {
  els.locateBtn.disabled = true;
  try {
    const fix = await getCurrentPosition();
    const place = placeFromFix(fix);
    state.start = place;
    state.startTouched = true;
    state.startIsCurrent = true;
    els.startInput.value = place.label;
    els.startInput.classList.add("has-current");
    els.locateBtn.classList.remove("is-nudge");
    startSearch.close();
    mapView.goTo(fix, 15);
    if (state.end) {
      await loadRoutes();
    } else {
      updateMapHint();
      toast("Start set to your current location. Where would you like to go?", "info", 3800);
    }
  } catch {
    toast("Couldn't access your location. Check browser permissions.", "error");
  } finally {
    els.locateBtn.disabled = false;
  }
});

els.sampleBtn.addEventListener("click", () => {
  state.start = { ...SAMPLE.start };
  state.end = { ...SAMPLE.end };
  state.mode = "car";
  state.startTouched = true;
  state.startIsCurrent = false;
  els.startInput.classList.remove("has-current");
  els.startInput.value = SAMPLE.start.label;
  els.endInput.value = SAMPLE.end.label;
  updateClearButton();
  startSearch.close();
  endSearch.close();
  loadRoutes();
});

els.zoomInBtn.addEventListener("click", () => mapView.zoomIn());
els.zoomOutBtn.addEventListener("click", () => mapView.zoomOut());
els.locateMapBtn.addEventListener("click", async () => {
  els.locateMapBtn.disabled = true;
  try {
    const fix = await getCurrentPosition();
    mapView.goTo(fix, 15);
  } catch {
    toast("Couldn't access your location.", "error");
  } finally {
    els.locateMapBtn.disabled = false;
  }
});

/* =========================================================
   Start / stop navigation
   ========================================================= */

els.startBtn.addEventListener("click", () => startNavigation({ demo: false }));
els.demoBtn.addEventListener("click", () => startNavigation({ demo: true }));

async function startNavigation({ demo }) {
  if (state.starting || state.loading) return;
  let route = selectedModeModel();
  if (!route || !state.end) return;

  audio.unlock();
  state.starting = true;
  els.startBtn.disabled = true;
  els.demoBtn.disabled = true;

  let initialPosition = null;
  let runDemo = Boolean(demo);

  if (!runDemo) {
    try {
      const fix = await getCurrentPosition();
      initialPosition = fix;

      const distanceFromPlannedStart = geoDistance(fix, state.start);
      if (distanceFromPlannedStart > 250) {
        els.startBtn.classList.add("is-loading");
        toast("You're away from the planned start — rerouting from your location…", "info", 4200);
        const previousStart = state.start;
        const newStart = placeFromFix(fix);
        state.start = newStart;
        els.startInput.value = newStart.label;
        const result = await fetchBoth(newStart, state.end, new AbortController().signal);
        const rerouted = result[state.mode] || result.car || result.walk;
        if (rerouted) {
          applyRoutes(result);
          route = selectedModeModel();
          mapView.showRoute(route);
        } else {
          state.start = previousStart;
          els.startInput.value = previousStart.label;
          toast("Couldn't reroute from here. Using your planned start point.", "info");
        }
        els.startBtn.classList.remove("is-loading");
      }
    } catch {
      runDemo = true;
      toast("Location is unavailable — starting the demo drive instead.", "info", 5000);
    }
  }

  if (!route) {
    state.starting = false;
    els.startBtn.disabled = false;
    els.demoBtn.disabled = false;
    return;
  }

  state.selected = route;
  document.body.classList.add("navigating");
  els.navScreen.hidden = false;
  els.navScreen.setAttribute("aria-hidden", "false");
  nav.start({
    route,
    mode: state.mode,
    demo: runDemo,
    initialPosition: runDemo ? null : initialPosition,
  });

  state.starting = false;
  renderSummary();
}

function endNavigation() {
  nav.stop();
  document.body.classList.remove("navigating");
  els.navScreen.hidden = true;
  els.navScreen.setAttribute("aria-hidden", "true");
  els.arrival.hidden = true;
  if (state.selected) mapView.showRoute(state.selected);
  else mapView.clearPreview();
  updateMapHint();
  window.setTimeout(() => els.startBtn.focus({ preventScroll: true }), 40);
}

function showArrival({ route }) {
  els.arrivalDest.textContent = destinationLabel(state.end);
  els.arrivalDist.textContent = formatDistance(route.distance);
  els.arrivalTime.textContent = formatDuration(route.duration);
  els.arrival.hidden = false;
  setTimeout(() => els.arrivalDoneBtn.focus({ preventScroll: true }), 80);
}

els.arrivalDoneBtn.addEventListener("click", endNavigation);

/* =========================================================
   About modal
   ========================================================= */

function openModal() {
  state.lastFocused = document.activeElement;
  els.aboutModal.hidden = false;
  setTimeout(() => els.aboutCloseBtn.focus({ preventScroll: true }), 50);
}

function closeModal() {
  els.aboutModal.hidden = true;
  if (state.lastFocused instanceof HTMLElement) state.lastFocused.focus({ preventScroll: true });
}

els.aboutBtn.addEventListener("click", openModal);
els.aboutCloseBtn.addEventListener("click", closeModal);
els.aboutModal.addEventListener("click", (event) => {
  if (event.target.closest("[data-close-modal]")) closeModal();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!els.aboutModal.hidden) {
    closeModal();
    return;
  }
  if (!els.arrival.hidden) {
    endNavigation();
    return;
  }
  startSearch.close();
  endSearch.close();
});

/* =========================================================
   Boot
   ========================================================= */

updateClearButton();
updateMapHint();
startSearch.clear();
endSearch.clear();

// Starting point defaults to wherever the user is right now. They can still
// click the From field to search for a different start at any time.
void prefillCurrentLocation();

// A subtle first-run nudge, without getting in the way.
window.setTimeout(() => {
  if (!state.start && !state.end && !state.startLocating) {
    toast("Tap the crosshair to start from your location, or try the sample route.", "info", 5200);
  }
}, 1600);
