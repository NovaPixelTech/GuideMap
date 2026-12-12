import {
  angleDiff,
  bearing,
  compassLabel,
  distance as geoDistance,
  formatCountdown,
  formatDistance,
  formatDuration,
  formatEta,
  lerpAngle,
  pointAt,
  projectOnPath,
  slicePath,
  splitDistance,
} from "./geo.js";
import { getRoute, lookAheadBearing, nextManeuver, stepAt } from "./api.js";

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function smoothAngle(current, target, factor) {
  return current + angleDiff(target, current) * factor;
}

function shortTitle(maneuver) {
  if (!maneuver) return "Continue";
  const modifier = String(maneuver.modifier || "").toLowerCase();
  const type = maneuver.type;
  if (type === "arrive") return "Arrive";
  if (type === "roundabout" || type === "rotary") {
    return `Take exit ${maneuver.exit || 1}`;
  }
  if (type === "roundabout turn") return "At roundabout";
  if (type === "fork") {
    if (modifier.includes("left")) return "Keep left";
    if (modifier.includes("right")) return "Keep right";
    return "Keep straight";
  }
  if (type === "merge") return `Merge ${modifier || "ahead"}`.trim();
  if (type === "on ramp") return "Take the ramp";
  if (type === "off ramp") return "Take the exit";
  if (type === "end of road") return "Turn at the end";
  if (type === "use lane") return `Keep ${modifier || "ahead"}`.trim();
  if (type === "new name" || type === "continue") {
    return !modifier || modifier === "straight" ? "Continue" : `Continue ${modifier}`;
  }
  if (!modifier || modifier === "straight") return "Continue straight";
  if (modifier === "uturn" || modifier === "u-turn") return "Make a U-turn";
  return `Turn ${modifier}`;
}

function nextRoadText(maneuver, destination) {
  if (!maneuver) return "";
  if (maneuver.type === "arrive") return destination || "your destination";
  if (!maneuver.road) {
    if (maneuver.type === "roundabout" || maneuver.type === "rotary") return "At the roundabout";
    return maneuver.instruction || "";
  }
  if (maneuver.type === "fork" || maneuver.type === "off ramp") return `toward ${maneuver.road}`;
  return `onto ${maneuver.road}`;
}

export class NavigationSession {
  constructor({ mapView, audio, roadView, els, onExit, onArrive, onError }) {
    this.mapView = mapView;
    this.audio = audio;
    this.roadView = roadView;
    this.els = els;
    this.onExit = onExit;
    this.onArrive = onArrive;
    this.onError = onError;

    this.active = false;
    this.finished = false;
    this.demo = false;
    this.route = null;
    this.mode = "car";
    this.progress = 0;
    this.heading = 0;
    this.actualPosition = null;
    this.displayGreen = 0;
    this.displayTurn = 0;
    this.alertState = null;
    this.watchId = null;
    this.timer = null;
    this.demoSpeed = 20;
    this.lastTick = 0;
    this.lastRouteLineProgress = -100;
    this.lastRouteLineAt = 0;
    this.wakeLock = null;
    this.lastFix = null;
    this.speedMps = 0;
    this.beepTimer = null;
    this.beeping = false;
    this.beepInterval = 0;
    this.beepStage = "early";

    // Realtime rerouting
    this.destinationPlace = null;
    this.offRouteCount = 0;
    this.lastRerouteAt = -Infinity;
    this.rerouting = false;
    this.rerouteController = null;
    this._recalcTimer = null;

    this.els.soundBtn?.addEventListener("click", () => {
      this.audio.setMuted(!this.audio.muted);
      this.syncAudioButtons();
    });
    this.els.voiceBtn?.addEventListener("click", () => {
      this.audio.setVoice(!this.audio.voice);
      this.syncAudioButtons();
      if (this.audio.voice) this.audio.speak("Voice guidance on");
    });
    this.els.navBackBtn?.addEventListener("click", () => this.requestExit());
    this.els.endBtn?.addEventListener("click", () => this.requestExit());
    this.els.recenterBtn?.addEventListener("click", () => this.mapView.setFollow(true));

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.active && !this.finished && !this.demo) {
        this.requestWakeLock();
      }
    });

    this.mapView.onFollowChange = (following) => {
      if (this.els.recenterWrap) this.els.recenterWrap.hidden = following;
    };
  }

  get destination() {
    return this.route?.destination || "your destination";
  }

  syncAudioButtons() {
    if (this.els.soundBtn) {
      this.els.soundBtn.setAttribute("aria-pressed", String(!this.audio.muted));
      this.els.soundBtn.title = this.audio.muted ? "Turn sound alerts on" : "Turn sound alerts off";
    }
    if (this.els.voiceBtn) {
      this.els.voiceBtn.setAttribute("aria-pressed", String(this.audio.voice));
      this.els.voiceBtn.title = this.audio.voice ? "Turn voice announcements off" : "Turn voice announcements on";
    }
  }

  start({ route, mode, demo = false, initialPosition = null, destinationPlace = null }) {
    if (!route) return;
    if (this.active) this.stop();

    this.active = true;
    this.finished = false;
    this.demo = Boolean(demo);
    this.route = route;
    this.mode = mode;
    this.destinationPlace = destinationPlace || null;
    this.offRouteCount = 0;
    this.lastRerouteAt = -Infinity;
    this.rerouting = false;
    this._hideRecalc();
    this.lastTick = performance.now();
    this.lastRouteLineProgress = -100;
    this.lastRouteLineAt = 0;
    this.alertState = null;
    this.lastFix = null;
    this.speedMps = 0;

    const startPoint = initialPosition || route.path.coords[0];
    const projected = projectOnPath(route.path, startPoint);

    if (this.demo) {
      this.progress = 0;
      this.actualPosition = { lat: route.path.coords[0].lat, lng: route.path.coords[0].lng };
      this.heading = pointAt(route.path, Math.min(route.distance, 4))?.bearing || 0;
      this.demoSpeed = clamp(route.distance / 50, 6, 55);
    } else {
      this.progress = projected ? clamp(projected.progress, 0, route.distance) : 0;
      this.actualPosition = { ...startPoint };
      this.heading =
        this._validHeading(initialPosition?.heading) ||
        pointAt(route.path, Math.min(route.distance, this.progress + 4))?.bearing ||
        0;
    }

    this.displayGreen = 0;
    this.displayTurn = 0;
    this.els.greenArrowRotor.style.transform = "rotate(0deg)";
    this.els.turnArrowRotor.style.transform = "rotate(0deg)";
    this.els.navScreen.classList.remove("is-alert");
    this.els.turnAlert.hidden = true;
    this.els.nextBlock.classList.remove("is-alert", "is-arrival");
    this.els.nextDial.classList.remove("tone-red", "tone-green", "tone-yellow");
    this.els.nextDial.classList.add("tone-orange");
    this.els.recenterWrap.hidden = true;

    this.els.navModeChip.textContent = mode === "walk" ? "WALKING" : "DRIVING";
    this.els.navDemoChip.hidden = !demo;
    if (this.els.laneDest) this.els.laneDest.textContent = this.destination;
    this.els.navScreen.hidden = false;
    this.els.navScreen.setAttribute("aria-hidden", "false");
    this.els.navBackBtn?.focus({ preventScroll: true });

    this._stopBeeps();
    this.mapView.startNavigation(route, this.actualPosition);
    this.syncAudioButtons();
    this.roadView?.start();

    this._updateRouteLines(true);
    this._render();

    if (demo) {
      this.audio.blip();
      this.timer = setInterval(() => this._demoTick(), 200);
      this._requestWakeLock();
    } else {
      this._startWatching();
      this._requestWakeLock();
    }
  }

  /* ---------------------------------------------------------
     Live GPS
     --------------------------------------------------------- */

  _startWatching() {
    if (!("geolocation" in navigator)) {
      this.onError?.("GPS is not available on this device.");
      return;
    }
    this.watchId = navigator.geolocation.watchPosition(
      (fix) => this._onFix(fix),
      (error) => {
        const messages = {
          1: "Location permission was denied. You can restart with the demo drive.",
          2: "Your location is unavailable right now.",
          3: "GPS timed out. Move somewhere with a clearer view of the sky.",
        };
        this.onError?.(messages[error.code] || "Could not read your location.");
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
    );
  }

  _onFix(fix) {
    if (!this.active || this.finished || this.demo) return;
    const coords = fix.coords;
    const position = { lat: coords.latitude, lng: coords.longitude };
    const projected = projectOnPath(this.route.path, position);
    if (!projected) return;

    // Realtime rerouting: a sustained, accurate deviation from the line
    // triggers a fresh route from here to the same destination.
    const accuracy = Number.isFinite(coords.accuracy) ? coords.accuracy : 0;
    const threshold = this.mode === "car" ? 45 : 25;
    const nearFinish = this.route.distance - this.progress < 40;
    const offLine = !nearFinish && accuracy < 120 && projected.distanceToPath > threshold;
    if (!this.rerouting && offLine) {
      this.offRouteCount += 1;
    } else {
      this.offRouteCount = 0;
    }
    if (this.offRouteCount >= 3) {
      this.offRouteCount = 0;
      void this._maybeReroute(position);
    }

    // Hold progress steady while off course or recalculating so the HUD does
    // not jump to a misleading point on the old line.
    let progress = offLine || this.rerouting ? this.progress : projected.progress;
    if (progress < this.progress && this.progress - progress < 25) {
      progress = this.progress;
    }
    this.progress = clamp(progress, 0, this.route.distance);
    this.actualPosition = position;

    let heading = null;
    if (this._validHeading(coords.heading) && (coords.speed || 0) > 1.2) {
      heading = coords.heading;
    } else if (this.lastFix) {
      const moved = geoDistance(this.lastFix, position);
      if (moved > 2.5) {
        heading = bearing(this.lastFix, position);
      }
    }
    if (heading === null) {
      heading = pointAt(this.route.path, Math.min(this.route.distance, this.progress + 4))?.bearing ?? this.heading;
    }
    this.lastFix = position;

    if (Number.isFinite(coords.speed)) this.speedMps = coords.speed;
    this._advance({ position, heading, speed: Number.isFinite(coords.speed) ? coords.speed : this.route.avgSpeed });

    if (geoDistance(position, this.route.path.coords[this.route.path.coords.length - 1]) < 12) {
      this.progress = this.route.distance;
      this._finish();
    }
  }

  _validHeading(value) {
    return Number.isFinite(value) && value >= 0 && value <= 360;
  }

  /* ---------------------------------------------------------
     Realtime rerouting
     --------------------------------------------------------- */

  async _maybeReroute(position) {
    if (this.rerouting || this.finished || !this.active) return;
    const destination = this.destinationPlace;
    if (!destination || !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng)) return;
    const now = performance.now();
    if (now - this.lastRerouteAt < 7000) return;

    this.lastRerouteAt = now;
    this.rerouting = true;
    this._showRecalc("Recalculating route…");

    const controller = new AbortController();
    this.rerouteController = controller;
    const label = destination.name || destination.label || this.destination;

    try {
      const fresh = await getRoute(
        this.route.profile,
        { lat: position.lat, lng: position.lng },
        { lat: destination.lat, lng: destination.lng },
        { signal: controller.signal, destination: label }
      );
      if (!this.active || this.finished || controller.signal.aborted) return;
      this._applyReroute(fresh, position);
      this.audio.blip();
      if (this.audio.voice) this.audio.speak("Route recalculated");
      this._finishRecalc("Route updated", 1600);
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== "AbortError") {
        this.onError?.("Couldn't recalculate the route. Continuing on the current one.");
        this._finishRecalc("Couldn't reroute", 2200);
      }
    } finally {
      this.rerouting = false;
      this.rerouteController = null;
      if (controller.signal.aborted) this._hideRecalc();
    }
  }

  _applyReroute(fresh, position) {
    this.route = fresh;
    this.progress = 0;
    this.actualPosition = { ...position };
    this.lastFix = { ...position };
    this.alertState = null;
    this.offRouteCount = 0;
    this.displayGreen = 0;
    this.displayTurn = 0;
    this.lastRouteLineProgress = -100;
    this.lastRouteLineAt = 0;
    this._stopBeeps();

    const heading = pointAt(fresh.path, Math.min(fresh.distance, 4))?.bearing || this.heading;
    this.heading = heading;
    this.next = nextManeuver(fresh, 0);
    if (this.els.laneDest) this.els.laneDest.textContent = this.destination;

    this.mapView.replaceNavigationRoute(fresh, position);
    this._updateAlerts(this.next);
    this._render();
    this._updateRouteLines(true);
    this.mapView.updateNavigation({ position, heading });
  }

  _showRecalc(message) {
    const pill = this.els.recalcPill;
    if (!pill) return;
    clearTimeout(this._recalcTimer);
    this._recalcTimer = null;
    if (this.els.recalcText) this.els.recalcText.textContent = message;
    pill.hidden = false;
    pill.classList.add("is-busy");
  }

  _finishRecalc(message, holdMs) {
    const pill = this.els.recalcPill;
    if (!pill) return;
    if (this.els.recalcText) this.els.recalcText.textContent = message;
    pill.classList.remove("is-busy");
    clearTimeout(this._recalcTimer);
    this._recalcTimer = setTimeout(() => {
      pill.hidden = true;
    }, holdMs);
  }

  _hideRecalc() {
    const pill = this.els.recalcPill;
    if (!pill) return;
    clearTimeout(this._recalcTimer);
    this._recalcTimer = null;
    pill.classList.remove("is-busy");
    pill.hidden = true;
  }

  /* ---------------------------------------------------------
     Demo
     --------------------------------------------------------- */

  _demoTick() {
    if (!this.active || this.finished) return;
    const now = performance.now();
    const dt = Math.min(0.6, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    if (!dt) return;

    this.progress = Math.min(this.route.distance, this.progress + this.demoSpeed * dt);
    const point = pointAt(this.route.path, this.progress);
    if (!point) return;
    this.actualPosition = { lat: point.lat, lng: point.lng };
    this.speedMps = this.route.avgSpeed;
    this._advance({
      position: this.actualPosition,
      heading: point.bearing,
      speed: this.route.avgSpeed,
      progress: this.progress,
    });

    if (this.progress >= this.route.distance - 0.3) {
      this.progress = this.route.distance;
      this._finish();
    }
  }

  /* ---------------------------------------------------------
     Guidance update
     --------------------------------------------------------- */

  _advance({ position, heading, speed, progress = this.progress }) {
    this.progress = clamp(progress, 0, this.route.distance);
    if (Number.isFinite(speed)) this.speedMps = speed;

    const lookAhead = this.mode === "car" ? 42 : 16;
    const aimBearing = lookAheadBearing(this.route, this.progress, lookAhead);
    const routeHeading =
      pointAt(this.route.path, Math.min(this.route.distance, this.progress + 3))?.bearing || 0;

    if (this.demo) {
      this.heading = lerpAngle(this.heading, routeHeading, 0.42);
    } else {
      const target = this._validHeading(heading) ? heading : routeHeading;
      this.heading = lerpAngle(this.heading, target, 0.38);
    }

    const greenTarget = angleDiff(aimBearing, this.heading);
    this.displayGreen = smoothAngle(this.displayGreen, greenTarget, this.demo ? 0.3 : 0.25);

    const next = nextManeuver(this.route, this.progress);
    let turnTarget = next?.type === "arrive" ? 0 : next?.angle || 0;
    if (next?.type !== "arrive" && Math.abs(turnTarget) < 4) turnTarget = 0;
    this.displayTurn = smoothAngle(this.displayTurn, turnTarget, 0.28);

    this.next = next;
    this._updateAlerts(next);
    this._render();
    this._updateRouteLines();

    this.mapView.updateNavigation({
      position: this.actualPosition || position,
      heading: this.heading,
    });
  }

  _updateAlerts(next) {
    if (!next) return;
    const isArrival = next.type === "arrive";
    const alert = !isArrival && next.remaining > 0 && next.remaining <= 500;

    if (!isArrival) {
      if (!this.alertState || this.alertState.id !== next.id) {
        this.alertState = { id: next.id, announced: { 500: false, 200: false, 80: false } };
      }
      const levels = [500, 200, 80];
      const pending = levels.filter((level) => next.remaining <= level && !this.alertState.announced[level]);
      if (pending.length) {
        const closest = Math.min(...pending);
        for (const level of levels) {
          if (next.remaining <= level) this.alertState.announced[level] = true;
        }
        const stage = closest <= 80 ? "urgent" : closest <= 200 ? "near" : "early";
        this.audio.warning(stage);
        this._haptic(stage);
        if (this.audio.voice) {
          const distanceText = formatDistance(next.remaining);
          const instruction = next.instruction.replace(/^./, (c) => c.toLowerCase());
          this.audio.speak(
            stage === "urgent"
              ? `${shortTitle(next)} now`
              : `In ${distanceText}, ${instruction}`
          );
        }
      }
    }

    this.els.navScreen.classList.toggle("is-alert", alert);
    this.els.nextBlock.classList.toggle("is-alert", alert);
    this.els.nextBlock.classList.toggle("is-arrival", isArrival);
    this.els.nextDial.classList.toggle("tone-red", alert);
    this.els.nextDial.classList.toggle("tone-orange", !alert && !isArrival);
    this.els.nextDial.classList.toggle("tone-green", isArrival);
    this.els.turnAlert.hidden = !alert;

    if (alert) {
      this.els.alertTitle.textContent = `${shortTitle(next)} in ${formatDistance(next.remaining)}`;
      this.els.alertSub.textContent = next.instruction;
    }

    this._syncBeeps(alert, next);
  }

  /**
   * Repeating beeps inside the alert zone, getting denser as the turn nears:
   * 500 m → 7 s, 300 m → 5 s, 220 m → 3.5 s, 150 m → 2.4 s, 90 m → 1.6 s, 45 m → 0.7 s.
   */
  _syncBeeps(alert, next) {
    if (!alert || !next || next.type === "arrive") {
      this._stopBeeps();
      return;
    }
    const d = next.remaining;
    const interval =
      d > 400 ? 7000
        : d > 300 ? 5000
          : d > 220 ? 3500
            : d > 150 ? 2400
              : d > 90 ? 1600
                : d > 45 ? 1050
                  : 700;
    const stage = d <= 80 ? "urgent" : d <= 200 ? "near" : "early";

    if (!this.beeping) {
      this.beeping = true;
      this.beepInterval = interval;
      this.beepStage = stage;
      this._queueBeep(interval);
      return;
    }
    if (interval !== this.beepInterval || stage !== this.beepStage) {
      this.beepInterval = interval;
      this.beepStage = stage;
      this._queueBeep(interval);
    }
  }

  _queueBeep(ms) {
    clearTimeout(this.beepTimer);
    this.beepTimer = setTimeout(() => {
      if (!this.active || !this.beeping || this.finished) return;
      this.audio.beep(this.beepStage);
      this._haptic("tick");
      this._queueBeep(this.beepInterval);
    }, Math.max(260, ms));
  }

  _stopBeeps() {
    this.beeping = false;
    this.beepInterval = 0;
    clearTimeout(this.beepTimer);
    this.beepTimer = null;
  }

  _haptic(stage) {
    if (!("vibrate" in navigator)) return;
    const pattern =
      stage === "tick" ? [14]
        : stage === "urgent" ? [90, 60, 90, 60, 140]
          : stage === "near" ? [70, 50, 70]
            : [50, 60, 50];
    try {
      navigator.vibrate(pattern);
    } catch {
      /* ignored */
    }
  }

  /* ---------------------------------------------------------
     UI
     --------------------------------------------------------- */

  _render() {
    const route = this.route;
    const remaining = Math.max(0, route.distance - this.progress);
    const remainingDuration = route.distance
      ? route.duration * (remaining / route.distance)
      : 0;
    const next = this.next || nextManeuver(route, this.progress);
    const step = stepAt(route, this.progress);

    this.els.turnArrowRotor.style.transform = `rotate(${this.displayTurn}deg)`;
    this.els.greenArrowRotor.style.transform = `rotate(${this.displayGreen}deg)`;

    if (next) {
      const isArrival = next.type === "arrive";
      const distance = splitDistance(next.remaining);
      this.els.turnTitle.textContent = isArrival ? "Destination ahead" : shortTitle(next);
      this.els.turnRoad.textContent = nextRoadText(next, this.destination);
      this.els.turnDistance.textContent = distance.value;
      this.els.turnDistanceUnit.textContent = distance.unit;
      this.els.turnTime.textContent = isArrival ? "Finish" : formatCountdown(next.timeRemaining);
      this.els.turnKicker.textContent = isArrival ? "Destination" : "Next turn";
      this.els.turnCap.textContent = isArrival ? "DEST" : next.remaining <= 500 ? "TURN" : "NEXT";
      this.els.approachFill.style.width = isArrival
        ? "100%"
        : next.remaining <= 500
          ? `${clamp(1 - next.remaining / 500, 0, 1) * 100}%`
          : "0%";

      if (this.els.turnAlert && next.remaining <= 500 && !isArrival) {
        this.els.alertTitle.textContent = `${shortTitle(next)} in ${formatDistance(next.remaining)}`;
        this.els.alertSub.textContent = next.instruction;
      }
    }

    this.els.currentRoad.textContent =
      step?.type === "arrive" ? route.destination : step?.road || "Continue";
    this.els.headingText.textContent = `Heading ${compassLabel(this.heading)} · ${Math.round(
      ((this.heading % 360) + 360) % 360
    )}°`;
    this.els.compassNeedle.style.transform = `rotate(${this.heading}deg)`;
    this.els.compassText.textContent = `${compassLabel(this.heading)} ${Math.round(
      ((this.heading % 360) + 360) % 360
    )}°`;

    this.els.remainDistance.textContent = formatDistance(remaining);
    this.els.remainTime.textContent = formatDuration(remainingDuration);
    this.els.etaTime.textContent = formatEta(remainingDuration);
    const kmh = Math.max(0, (this.speedMps || 0) * 3.6);
    this.els.speedValue.textContent = this.demo
      ? `${Math.round(route.avgSpeed * 3.6)} km/h`
      : kmh > 1
        ? `${Math.round(kmh)} km/h`
        : "0 km/h";

    const pct = route.distance ? clamp((this.progress / route.distance) * 100, 0, 100) : 0;
    this.els.tripFill.style.width = `${pct}%`;
    this.els.tripLabel.textContent = `${Math.round(pct)}% complete`;

    this.roadView?.setState({
      route,
      progress: this.progress,
      heading: this.heading,
      next,
      mode: this.mode,
    });
  }

  _updateRouteLines(force = false) {
    const now = performance.now();
    if (
      !force &&
      Math.abs(this.progress - this.lastRouteLineProgress) < 4 &&
      now - this.lastRouteLineAt < 1200
    ) {
      return;
    }
    this.lastRouteLineProgress = this.progress;
    this.lastRouteLineAt = now;
    const traveled = slicePath(this.route.path, 0, this.progress);
    const remaining = slicePath(this.route.path, this.progress, this.route.distance);
    this.mapView.setNavigationProgress(traveled, remaining);
  }

  /* ---------------------------------------------------------
     Lifecycle
     --------------------------------------------------------- */

  async _requestWakeLock() {
    if (!("wakeLock" in navigator) || this.wakeLock) return;
    try {
      this.wakeLock = await navigator.wakeLock.request("screen");
      this.wakeLock.addEventListener("release", () => {
        this.wakeLock = null;
      });
    } catch {
      this.wakeLock = null;
    }
  }

  async _releaseWakeLock() {
    try {
      await this.wakeLock?.release();
    } catch {
      /* noop */
    }
    this.wakeLock = null;
  }

  _finish() {
    if (!this.active || this.finished) return;
    this.finished = true;
    this.rerouteController?.abort();
    this.rerouteController = null;
    this._hideRecalc();
    clearInterval(this.timer);
    this.timer = null;
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this._releaseWakeLock();
    this._stopBeeps();
    this.roadView?.stop();

    this.els.turnAlert.hidden = true;
    this.els.navScreen.classList.remove("is-alert");
    this.els.nextBlock.classList.remove("is-alert");
    this.els.nextBlock.classList.add("is-arrival");
    this.els.nextDial.classList.remove("tone-yellow", "tone-orange", "tone-red");
    this.els.nextDial.classList.add("tone-green");
    this.els.turnTitle.textContent = "You have arrived";
    this.els.turnRoad.textContent = this.destination;
    this.els.turnDistance.textContent = "0";
    this.els.turnDistanceUnit.textContent = "m";
    this.els.turnTime.textContent = "Done";
    this.els.remainDistance.textContent = "0 m";
    this.els.remainTime.textContent = "0 min";
    this.els.tripFill.style.width = "100%";
    this.els.tripLabel.textContent = "100% complete";
    this.els.approachFill.style.width = "100%";

    this.audio.arrival();
    if (this.audio.voice) this.audio.speak("You have arrived. Safe travels.");
    this._haptic("urgent");
    this.mapView.updateNavigation({
      position: this.actualPosition || pointAt(this.route.path, this.route.distance),
      heading: this.heading,
    });
    this.onArrive?.({
      route: this.route,
      mode: this.mode,
      demo: this.demo,
    });
  }

  requestExit() {
    this.stop();
    this.onExit?.();
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.finished = false;
    this.rerouting = false;
    this.rerouteController?.abort();
    this.rerouteController = null;
    this._hideRecalc();
    clearInterval(this.timer);
    this.timer = null;
    if (this.watchId !== null) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
    this._releaseWakeLock();
    this._stopBeeps();
    this.roadView?.stop();
    this.audio.stopSpeaking();
    this.els.navScreen.classList.remove("is-alert");
    this.els.nextBlock.classList.remove("is-alert", "is-arrival");
    this.els.nextDial.classList.remove("tone-red", "tone-green", "tone-yellow");
    this.els.nextDial.classList.add("tone-orange");
    this.els.turnAlert.hidden = true;
    this.els.recenterWrap.hidden = true;
    this.mapView.endNavigation();
  }
}
