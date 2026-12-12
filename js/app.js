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
  picker: $("placePicker"),
  pickerPanel: $("placePickerPanel"),
  pickerKicker: $("pickerKicker"),
  pickerTitle: $("pickerTitle"),
  pickerInput: $("pickerInput"),
  pickerResults: $("pickerResults"),
  pickerClear: $("pickerClear"),
  pickerCurrent: $("pickerCurrent"),
  pickerClose: $("pickerClose"),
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
  recalcPill: $("recalcPill"),
  recalcText: $("recalcText"),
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

/** Set the From field to the live GPS position. */
function applyCurrentStart(fix) {
  const place = placeFromFix(fix);
  state.start = place;
  state.startTouched = true;
  state.startIsCurrent = true;
  els.startInput.value = place.label;
  els.startInput.classList.add("has-current");
  els.locateBtn.classList.remove("is-nudge");
  mapView.goTo(fix, 15);
  return place;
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
    applyCurrentStart(fix);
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
   Full-screen place picker
   ========================================================= */

const picker = {
  key: null,
  items: [],
  activeIndex: -1,
  controller: null,
  timer: null,
  lastQuery: "",
  lastFocused: null,
  suppressOpen: false,
};

function renderPickerState(html) {
  els.pickerResults.replaceChildren();
  const el = document.createElement("div");
  el.className = "picker-state";
  el.innerHTML = html;
  els.pickerResults.append(el);
  els.pickerInput.setAttribute("aria-expanded", "false");
  els.pickerInput.removeAttribute("aria-activedescendant");
}

function highlightPicker(index) {
  const nodes = Array.from(els.pickerResults.querySelectorAll(".picker-item"));
  nodes.forEach((node, i) => node.classList.toggle("is-active", i === index));
  const active = nodes[index];
  if (active) {
    els.pickerInput.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  } else {
    els.pickerInput.removeAttribute("aria-activedescendant");
  }
}

function closePicker({ restoreFocus = true } = {}) {
  if (els.picker.hidden) return;
  picker.controller?.abort();
  clearTimeout(picker.timer);
  els.picker.hidden = true;
  els.picker.setAttribute("aria-hidden", "true");
  document.body.classList.remove("picking");
  els.startInput.setAttribute("aria-expanded", "false");
  els.endInput.setAttribute("aria-expanded", "false");
  picker.items = [];
  picker.key = null;

  const target = picker.lastFocused;
  picker.lastFocused = null;
  if (restoreFocus && target?.isConnected) {
    picker.suppressOpen = true;
    target.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      picker.suppressOpen = false;
    });
  }
}

function choosePickerPlace(place) {
  const key = picker.key;
  picker.items = [];
  picker.controller?.abort();
  clearTimeout(picker.timer);
  closePicker();
  if (key && place) selectPlace(key, place);
}

function renderPickerResults() {
  els.pickerResults.replaceChildren();
  if (!picker.items.length) {
    renderPickerState("No places found. Try a more specific search.");
    return;
  }
  picker.items.forEach((place, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "picker-item";
    button.id = `pickerOption${index}`;
    button.setAttribute("role", "option");
    button.innerHTML = `
      <span class="picker-pin"><svg viewBox="0 0 24 24" fill="none"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="10" r="2.4" stroke="currentColor" stroke-width="1.6"/></svg></span>
      <span class="picker-text"><span class="picker-name"></span><span class="picker-detail"></span></span>
      <span class="picker-go" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M5 12h13M13 6.5 18.5 12 13 17.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
    button.querySelector(".picker-name").textContent = place.label;
    button.querySelector(".picker-detail").textContent = place.detail || "";
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    button.addEventListener("click", () => choosePickerPlace(place));
    els.pickerResults.append(button);
  });
  els.pickerInput.setAttribute("aria-expanded", "true");
  els.pickerInput.removeAttribute("aria-activedescendant");
  picker.activeIndex = -1;
}

async function runPickerSearch(query) {
  if (query.length < 2) {
    renderPickerState(
      picker.key === "start"
        ? "Type to search for a starting point, or use your current location."
        : "Type a place, street or address to see suggestions."
    );
    return;
  }
  if (query === picker.lastQuery && picker.items.length) return;
  picker.lastQuery = query;
  picker.controller?.abort();
  picker.controller = new AbortController();
  const current = picker.controller;
  renderPickerState('<span class="mini-spinner"></span> Searching places…');
  try {
    const results = await searchPlaces(query, { signal: current.signal });
    if (current.signal.aborted) return;
    picker.items = results;
    renderPickerResults();
  } catch (error) {
    if (current.signal.aborted || error?.name === "AbortError") return;
    picker.items = [];
    renderPickerState("Search is unavailable right now. Check your connection.");
  }
}

function openPicker(key) {
  if (!els.picker.hidden && picker.key === key) return;
  picker.lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  picker.key = key;
  picker.items = [];
  picker.activeIndex = -1;
  picker.lastQuery = "";
  picker.controller?.abort();
  clearTimeout(picker.timer);

  const isStart = key === "start";
  const current = isStart ? state.start : state.end;
  els.pickerKicker.textContent = isStart ? "From" : "To";
  els.pickerTitle.textContent = isStart ? "Choose a starting point" : "Where are you going?";
  els.pickerCurrent.hidden = !isStart;
  els.pickerInput.placeholder = isStart
    ? "Search for a starting point…"
    : "Search for a destination…";
  // "My location" is a shortcut, not a search term — start with a clean field.
  els.pickerInput.value = isStart && state.startIsCurrent ? "" : current?.label || "";
  els.pickerClear.hidden = !els.pickerInput.value;
  els.picker.hidden = false;
  els.picker.setAttribute("aria-hidden", "false");
  document.body.classList.add("picking");
  els.startInput.setAttribute("aria-expanded", String(key === "start"));
  els.endInput.setAttribute("aria-expanded", String(key === "end"));

  renderPickerState(
    isStart
      ? "Type to search for a starting point, or use your current location."
      : "Type a place, street or address to see suggestions."
  );

  requestAnimationFrame(() => {
    els.pickerInput.focus({ preventScroll: true });
    els.pickerInput.select();
    const query = els.pickerInput.value.trim();
    if (query.length >= 2) void runPickerSearch(query);
  });
}

function bindPickerField(key, input) {
  const open = () => {
    if (picker.suppressOpen) return;
    openPicker(key);
  };
  input.addEventListener("focus", open);
  input.addEventListener("click", open);
}

bindPickerField("start", els.startInput);
bindPickerField("end", els.endInput);

// While the field reads "My location", focusing it selects the text so the
// picker can replace it with a custom starting point straight away.
els.startInput.addEventListener("focus", () => {
  if (state.startIsCurrent) requestAnimationFrame(() => els.startInput.select());
});

els.pickerInput.addEventListener("input", () => {
  const query = els.pickerInput.value.trim();
  els.pickerClear.hidden = !els.pickerInput.value;
  picker.items = [];
  picker.lastQuery = "";
  clearTimeout(picker.timer);
  picker.controller?.abort();
  if (query.length < 2) {
    void runPickerSearch(query);
    return;
  }
  renderPickerState('<span class="mini-spinner"></span> Searching places…');
  picker.timer = setTimeout(() => void runPickerSearch(query), 350);
});

els.pickerInput.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    if (!picker.items.length) return;
    event.preventDefault();
    picker.activeIndex = Math.min(picker.items.length - 1, picker.activeIndex + 1);
    highlightPicker(picker.activeIndex);
  } else if (event.key === "ArrowUp") {
    if (!picker.items.length) return;
    event.preventDefault();
    picker.activeIndex = Math.max(0, picker.activeIndex - 1);
    highlightPicker(picker.activeIndex);
  } else if (event.key === "Enter") {
    if (picker.items.length) {
      event.preventDefault();
      choosePickerPlace(picker.items[picker.activeIndex >= 0 ? picker.activeIndex : 0]);
    }
  } else if (event.key === "Escape") {
    event.preventDefault();
    closePicker();
  }
});

els.pickerClear.addEventListener("click", () => {
  els.pickerInput.value = "";
  els.pickerClear.hidden = true;
  picker.items = [];
  picker.lastQuery = "";
  picker.controller?.abort();
  void runPickerSearch("");
  els.pickerInput.focus({ preventScroll: true });
});

els.picker.addEventListener("click", (event) => {
  if (event.target.closest("[data-picker-close]")) closePicker();
});

els.pickerPanel.addEventListener("keydown", (event) => {
  if (event.key !== "Tab") return;
  const nodes = Array.from(
    els.pickerPanel.querySelectorAll("button, input, [tabindex]:not([tabindex='-1'])")
  ).filter((node) => !node.hidden && !node.disabled && node.offsetParent !== null);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

els.pickerCurrent.addEventListener("click", async () => {
  els.pickerCurrent.classList.add("is-loading");
  try {
    const fix = await getCurrentPosition();
    applyCurrentStart(fix);
    closePicker();
    if (state.end) {
      await loadRoutes();
    } else {
      updateMapHint();
      toast("Start set to your current location. Where would you like to go?", "info", 3800);
    }
  } catch {
    toast("Couldn't access your location. Check browser permissions.", "error");
  } finally {
    els.pickerCurrent.classList.remove("is-loading");
  }
});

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
});

els.swapBtn.addEventListener("click", () => {
  if (!state.start && !state.end) return;
  [state.start, state.end] = [state.end, state.start];
  state.startTouched = true;
  state.startIsCurrent = false;
  els.startInput.classList.remove("has-current");
  [els.startInput.value, els.endInput.value] = [els.endInput.value, els.startInput.value];
  updateClearButton();
  closePicker();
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
  els.endInput.blur();
});

els.locateBtn.addEventListener("click", async () => {
  els.locateBtn.disabled = true;
  try {
    const fix = await getCurrentPosition();
    applyCurrentStart(fix);
    closePicker();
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
  closePicker();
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
    destinationPlace: state.end,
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
  if (!els.picker.hidden) {
    closePicker();
  }
});

/* =========================================================
   Boot
   ========================================================= */

updateClearButton();
updateMapHint();

// Starting point defaults to wherever the user is right now. They can still
// click the From field to search for a different start at any time.
void prefillCurrentLocation();

// A subtle first-run nudge, without getting in the way.
window.setTimeout(() => {
  if (!state.start && !state.end && !state.startLocating) {
    toast("Tap the crosshair to start from your location, or try the sample route.", "info", 5200);
  }
}, 1600);
