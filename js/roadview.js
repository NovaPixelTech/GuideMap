// Driver's-eye route ribbon for the left cockpit panel.
// The route is drawn in perspective with the vehicle's heading locked to "up",
// so the line always shows what the driver sees straight ahead.

import { formatDistance, pointAt } from "./geo.js";

const DEG = Math.PI / 180;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export class RoadView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas?.getContext("2d") || null;
    // The position puck should sit just above the stats HUD, not underneath it.
    this.hud = canvas?.closest(".nav-lane")?.querySelector(".lane-hud") || null;
    this.w = 0;
    this.h = 0;
    this.dpr = 1;

    this.route = null;
    this.progress = 0;
    this.heading = 0;
    this.next = null;
    this.mode = "car";

    this.smoothProgress = 0;
    this.smoothHeading = 0;
    this.running = false;
    this.raf = 0;
    this.last = 0;
    this.reduced = Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    );

    this._measure = this._measure.bind(this);
    this._frame = this._frame.bind(this);

    if (typeof ResizeObserver !== "undefined" && canvas) {
      this._observer = new ResizeObserver(this._measure);
      this._observer.observe(canvas);
    } else {
      window.addEventListener("resize", this._measure);
    }
    this._measure();
  }

  _measure() {
    if (!this.canvas) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  /** Called on every navigation tick with the latest guidance state. */
  setState({ route, progress = 0, heading = 0, next = null, mode = "car" }) {
    if (route !== this.route) {
      this.route = route;
      this.smoothProgress = progress;
      this.smoothHeading = heading;
    }
    this.progress = progress;
    this.heading = heading;
    this.next = next;
    this.mode = mode;
    if (this.canvas) this.canvas.dataset.mode = mode;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.smoothProgress = this.progress;
    this.smoothHeading = this.heading;
    this.last = performance.now();
    this._measure();
    this.raf = requestAnimationFrame(this._frame);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.ctx && this.w && this.h) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  _frame(now) {
    if (!this.running) return;
    const dt = clamp((now - this.last) / 1000, 0, 0.05);
    this.last = now;

    if (!this.w || !this.h) this._measure();

    const diff = this.progress - this.smoothProgress;
    this.smoothProgress =
      Math.abs(diff) > 120 ? this.progress : this.smoothProgress + diff * clamp(dt * 7, 0, 1);

    const turn = ((this.heading - this.smoothHeading + 540) % 360) - 180;
    this.smoothHeading = (this.smoothHeading + turn * clamp(dt * 7, 0, 1) + 360) % 360;

    this._draw(now);
    this.raf = requestAnimationFrame(this._frame);
  }

  /* ---------------------------------------------------------
     Scene
     --------------------------------------------------------- */

  _draw(now) {
    const { ctx, w, h, dpr } = this;
    if (!ctx || !w || !h) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const horizon = h * 0.3;
    const cx = w * 0.5;
    const focal = Math.max(h * 1.05, w * 0.9);
    const camHeight = 8.5;

    this._drawSky(ctx, w, h, horizon, cx);

    const vehicleY = this._vehicleY(h);

    const route = this.route;
    if (!route?.path?.coords?.length) {
      this._drawVehicle(ctx, cx, vehicleY);
      return;
    }

    const base = pointAt(route.path, this.smoothProgress);
    if (!base) return;

    const range = this.mode === "walk" ? 95 : 195;
    const total = Math.max(0, Math.min(range, route.distance - this.smoothProgress));
    const metresLat = 111132;
    const metresLng = 111320 * Math.cos(base.lat * DEG);
    const rad = this.smoothHeading * DEG;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);

    const project = (lat, lng) => {
      const dx = (lng - base.lng) * metresLng;
      const dy = (lat - base.lat) * metresLat;
      const forward = dx * sin + dy * cos;
      const lateral = dx * cos - dy * sin;
      const depth = forward + 15;
      const scale = focal / depth;
      return {
        depth,
        forward,
        x: cx + lateral * scale,
        y: horizon + camHeight * scale,
      };
    };

    this._drawGround(ctx, w, h, horizon, cx, focal);

    const pts = [];
    const step = total > 120 ? 3 : 2;
    for (let d = 0; d <= total; d += step) {
      const p = pointAt(route.path, this.smoothProgress + d);
      if (!p) continue;
      const q = project(p.lat, p.lng);
      if (q.depth > 3) pts.push({ ...q, along: d });
    }
    if (pts.length < 2) {
      this._drawVehicle(ctx, cx, vehicleY);
      return;
    }

    const widthFor = (depth) => clamp((focal * 4.4) / depth, 1.6, 36);

    this._drawRibbon(ctx, pts, widthFor);
    this._drawFlow(ctx, pts, total, now);

    this._drawTurnMarker(ctx, project, route, horizon);

    const destRemaining = route.distance - this.smoothProgress;
    if (destRemaining <= total + 0.5) {
      const end = pointAt(route.path, route.distance);
      if (end) {
        const q = project(end.lat, end.lng);
        this._drawFlag(ctx, q.x, q.y);
      }
    }

    this._drawVignette(ctx, w, h, cx, horizon);
    this._drawVehicle(ctx, cx, vehicleY);
  }

  /**
   * Vertical position of the position puck: the bottom of the route line, but
   * lifted clear of the stats HUD so the car/walker icon is always visible.
   */
  _vehicleY(h) {
    const fallback = h * 0.87;
    const hudTop = this.hud?.offsetTop ?? 0;
    if (!hudTop) return fallback;
    const clearance = Math.max(34, h * 0.07);
    return Math.min(fallback, hudTop - clearance);
  }

  _drawSky(ctx, w, h, horizon, cx) {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#081510");
    sky.addColorStop(0.3, "#06110c");
    sky.addColorStop(0.62, "#03100a");
    sky.addColorStop(1, "#010604");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(cx, horizon, 0, cx, horizon, Math.max(w, h) * 0.6);
    glow.addColorStop(0, "rgba(64, 255, 150, 0.16)");
    glow.addColorStop(0.45, "rgba(30, 150, 95, 0.07)");
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    const line = ctx.createLinearGradient(0, horizon - 1, 0, horizon + 1);
    line.addColorStop(0, "rgba(120, 255, 180, 0)");
    line.addColorStop(0.5, "rgba(120, 255, 180, 0.22)");
    line.addColorStop(1, "rgba(120, 255, 180, 0)");
    ctx.fillStyle = line;
    ctx.fillRect(0, horizon - 2, w, 4);
  }

  _drawGround(ctx, w, h, horizon, cx, focal) {
    ctx.save();
    ctx.lineWidth = 1;

    // Depth rings.
    for (const d of [14, 22, 36, 60, 100, 165]) {
      const scale = focal / (d + 15);
      const y = horizon + 8.5 * scale;
      if (y > h * 0.93) continue;
      const alpha = clamp(0.09 - d / 2600, 0.015, 0.09);
      ctx.strokeStyle = `rgba(120, 255, 185, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Lane rays converging on the vanishing point.
    for (const lat of [-16, -8, 8, 16]) {
      const nearY = horizon + (8.5 * focal) / 16;
      const nearX = cx + lat * (focal / 16);
      ctx.strokeStyle = "rgba(120, 255, 185, 0.05)";
      ctx.beginPath();
      ctx.moveTo(nearX, nearY);
      ctx.lineTo(cx + lat * (focal / 230), horizon + (8.5 * focal) / 230);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Smooth, continuous light ribbon. A single filled polygon (instead of dozens
   * of per-segment strokes) keeps the surface clean and avoids banding.
   */
  _drawRibbon(ctx, pts, widthFor) {
    const n = pts.length;
    if (n < 2) return;

    const normals = new Array(n);
    const halves = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      normals[i] = { x: -dy, y: dx };
      halves[i] = widthFor(pts[i].depth) / 2;
    }

    const build = (scale) => {
      const l = new Array(n);
      const r = new Array(n);
      for (let i = 0; i < n; i += 1) {
        const half = halves[i] * scale;
        l[i] = { x: pts[i].x + normals[i].x * half, y: pts[i].y + normals[i].y * half };
        r[i] = { x: pts[i].x - normals[i].x * half, y: pts[i].y - normals[i].y * half };
      }
      return { l, r };
    };

    const trace = (set) => {
      ctx.beginPath();
      ctx.moveTo(set.l[0].x, set.l[0].y);
      for (let i = 1; i < set.l.length; i += 1) ctx.lineTo(set.l[i].x, set.l[i].y);
      for (let i = set.r.length - 1; i >= 0; i -= 1) ctx.lineTo(set.r[i].x, set.r[i].y);
      ctx.closePath();
    };

    const nearY = pts[0].y;
    const farY = pts[n - 1].y;

    const glow = ctx.createLinearGradient(0, farY, 0, nearY);
    glow.addColorStop(0, "rgba(48, 220, 138, 0.02)");
    glow.addColorStop(0.45, "rgba(64, 245, 155, 0.1)");
    glow.addColorStop(0.8, "rgba(110, 255, 180, 0.22)");
    glow.addColorStop(1, "rgba(150, 255, 200, 0.28)");

    const body = ctx.createLinearGradient(0, farY, 0, nearY);
    body.addColorStop(0, "rgba(46, 205, 128, 0.06)");
    body.addColorStop(0.18, "rgba(58, 228, 146, 0.34)");
    body.addColorStop(0.52, "rgba(100, 252, 168, 0.72)");
    body.addColorStop(0.82, "rgba(162, 255, 202, 0.94)");
    body.addColorStop(1, "rgba(214, 255, 232, 0.98)");

    const shine = ctx.createLinearGradient(0, farY, 0, nearY);
    shine.addColorStop(0, "rgba(255, 255, 255, 0)");
    shine.addColorStop(0.55, "rgba(236, 255, 244, 0.18)");
    shine.addColorStop(1, "rgba(255, 255, 255, 0.6)");

    ctx.save();
    ctx.shadowBlur = 30;
    ctx.shadowColor = "rgba(70, 255, 158, 0.6)";
    ctx.fillStyle = glow;
    trace(build(2.9));
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = body;
    trace(build(1));
    ctx.fill();

    ctx.strokeStyle = "rgba(208, 255, 226, 0.38)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.fillStyle = shine;
    trace(build(0.32));
    ctx.fill();

    // Rounded cap at the driver's end of the ribbon.
    const cap = halves[0];
    const capGrad = ctx.createRadialGradient(
      pts[0].x,
      pts[0].y,
      0,
      pts[0].x,
      pts[0].y,
      cap * 1.4
    );
    capGrad.addColorStop(0, "rgba(236, 255, 244, 0.95)");
    capGrad.addColorStop(1, "rgba(140, 255, 190, 0)");
    ctx.fillStyle = capGrad;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, cap * 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Sparse light pulses travelling up the ribbon — motion without clutter. */
  _drawFlow(ctx, pts, total, now) {
    if (!(total > 6)) return;

    const spacing = Math.max(34, total / 3);
    const speed = this.mode === "walk" ? 9 : 26;
    const offset = this.reduced ? 0 : (now * 0.001 * speed) % spacing;

    const at = (d) => {
      for (let i = 1; i < pts.length; i += 1) {
        if (pts[i].along >= d) {
          const a = pts[i - 1];
          const b = pts[i];
          const span = b.along - a.along || 1;
          const t = clamp((d - a.along) / span, 0, 1);
          return {
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            depth: a.depth + (b.depth - a.depth) * t,
          };
        }
      }
      return pts[pts.length - 1];
    };

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 3; k += 1) {
      const d = offset + k * spacing;
      if (d >= total) continue;
      const p = at(d);
      const radius = clamp(3.4 + 26 / p.depth, 2.1, 7.4);

      const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius * 4.6);
      halo.addColorStop(0, "rgba(226, 255, 240, 0.55)");
      halo.addColorStop(0.4, "rgba(120, 255, 184, 0.2)");
      halo.addColorStop(1, "rgba(60, 255, 150, 0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius * 4.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(244, 255, 250, 0.9)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawTurnMarker(ctx, project, route, horizon) {
    const next = this.next;
    if (!next || next.type === "arrive" || !(next.remaining > 0)) return;

    const point = pointAt(route.path, Math.min(route.distance, this.smoothProgress + next.remaining));
    if (!point) return;
    const q = project(point.lat, point.lng);
    if (q.depth < 20 || q.y < horizon + 2) return;

    const urgent = next.remaining <= 500;
    const color = urgent ? "255, 86, 96" : "255, 156, 64";
    const pulse = this.reduced ? 1 : 1 + Math.sin(performance.now() / 240) * 0.22;
    const radius = clamp(8 + 160 / q.depth, 7, 17) * pulse;

    const halo = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, radius * 3.4);
    halo.addColorStop(0, `rgba(${color}, 0.55)`);
    halo.addColorStop(0.5, `rgba(${color}, 0.18)`);
    halo.addColorStop(1, `rgba(${color}, 0)`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(q.x, q.y, radius * 3.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `rgba(${color}, 0.95)`;
    ctx.beginPath();
    ctx.arc(q.x, q.y, radius * 0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = `rgba(${color}, 0.9)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(q.x, q.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    const label = formatDistance(next.remaining);
    this._pill(ctx, label, q.x, q.y - radius - 14, urgent ? "#ff6a72" : "#ffb067");
  }

  _drawFlag(ctx, x, y) {
    ctx.save();
    const glow = ctx.createRadialGradient(x, y - 8, 0, x, y - 8, 22);
    glow.addColorStop(0, "rgba(140, 255, 190, 0.45)");
    glow.addColorStop(1, "rgba(140, 255, 190, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(x - 24, y - 32, 48, 48);

    ctx.strokeStyle = "rgba(230, 255, 240, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y + 8);
    ctx.lineTo(x, y - 18);
    ctx.stroke();

    ctx.fillStyle = "#7dffb6";
    ctx.beginPath();
    ctx.moveTo(x + 1, y - 18);
    ctx.lineTo(x + 14, y - 13);
    ctx.lineTo(x + 1, y - 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawVehicle(ctx, x, y) {
    const scale = clamp(this.w / 520, 0.8, 1.2);
    const walking = this.mode === "walk";
    const radius = 22 * scale;

    ctx.save();

    // Soft ground glow under the position puck.
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 2.6);
    glow.addColorStop(0, "rgba(110, 255, 175, 0.42)");
    glow.addColorStop(0.5, "rgba(70, 255, 155, 0.14)");
    glow.addColorStop(1, "rgba(70, 255, 155, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(x - radius * 2.6, y - radius * 2.6, radius * 5.2, radius * 5.2);

    // Dark position puck with a bright rim.
    const puck = ctx.createRadialGradient(x, y - radius * 0.4, 0, x, y, radius);
    puck.addColorStop(0, "rgba(18, 43, 29, 0.96)");
    puck.addColorStop(1, "rgba(4, 12, 8, 0.94)");
    ctx.fillStyle = puck;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = walking
      ? "rgba(120, 255, 190, 0.7)"
      : "rgba(140, 255, 195, 0.82)";
    ctx.lineWidth = 1.6 * scale;
    ctx.stroke();

    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.shadowColor = "rgba(100, 255, 170, 0.75)";
    ctx.shadowBlur = 10 * scale;

    if (walking) this._drawWalkerIcon(ctx);
    else this._drawCarIcon(ctx);

    ctx.restore();
  }

  /** Top-down car, nose pointing along the route (up). */
  _drawCarIcon(ctx) {
    // Tyres.
    ctx.fillStyle = "rgba(4, 12, 8, 0.9)";
    for (const [wx, wy] of [[-9.5, -8], [6.5, -8], [-9.5, 3.5], [6.5, 3.5]]) {
      this._roundedRect(ctx, wx, wy, 3.6, 6, 1.6);
      ctx.fill();
    }

    // Body.
    const body = ctx.createLinearGradient(0, -14, 0, 14);
    body.addColorStop(0, "#ffffff");
    body.addColorStop(0.55, "#d9ffe9");
    body.addColorStop(1, "#9df3c7");
    ctx.fillStyle = body;
    this._roundedRect(ctx, -8, -14, 16, 28, 6.5);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Glass.
    ctx.fillStyle = "rgba(8, 44, 28, 0.9)";
    this._roundedRect(ctx, -6, -9.5, 12, 6, 2.4);
    ctx.fill();
    this._roundedRect(ctx, -6, 5, 12, 4.6, 2);
    ctx.fill();

    // Roof panel.
    ctx.fillStyle = "rgba(255, 255, 255, 0.32)";
    this._roundedRect(ctx, -5.4, -2.6, 10.8, 6, 2.2);
    ctx.fill();

    // Tail lights.
    ctx.fillStyle = "#ff5d66";
    this._roundedRect(ctx, -7.2, 10.4, 3.6, 1.8, 0.9);
    ctx.fill();
    this._roundedRect(ctx, 3.6, 10.4, 3.6, 1.8, 0.9);
    ctx.fill();
  }

  /** Walking figure for foot routes. */
  _drawWalkerIcon(ctx) {
    ctx.strokeStyle = "#eafff2";
    ctx.fillStyle = "#eafff2";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Head.
    ctx.beginPath();
    ctx.arc(0, -10.5, 3.4, 0, Math.PI * 2);
    ctx.fill();

    // Torso.
    ctx.beginPath();
    ctx.moveTo(-0.5, -6);
    ctx.lineTo(0, 2.5);
    ctx.stroke();

    // Arms.
    ctx.beginPath();
    ctx.moveTo(-6.5, -2.5);
    ctx.lineTo(-0.5, -4.5);
    ctx.lineTo(5.5, -1);
    ctx.stroke();

    // Striding legs.
    ctx.beginPath();
    ctx.moveTo(0, 2.5);
    ctx.lineTo(-5, 11.5);
    ctx.moveTo(0, 2.5);
    ctx.lineTo(5.5, 9.5);
    ctx.lineTo(7, 13);
    ctx.stroke();
  }

  _drawVignette(ctx, w, h, cx, horizon) {
    const v = ctx.createRadialGradient(cx, horizon, h * 0.15, cx, horizon, Math.max(w, h) * 0.82);
    v.addColorStop(0, "rgba(0, 0, 0, 0)");
    v.addColorStop(0.7, "rgba(0, 0, 0, 0.18)");
    v.addColorStop(1, "rgba(0, 0, 0, 0.55)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, w, h);
  }

  _pill(ctx, text, x, y, color) {
    ctx.save();
    ctx.font = "700 10px Inter, system-ui, sans-serif";
    const width = ctx.measureText(text).width + 14;
    const pillX = clamp(x - width / 2, 8, this.w - width - 8);
    const pillY = clamp(y - 9, 8, this.h - 26);
    ctx.fillStyle = "rgba(6, 13, 9, 0.86)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    this._roundedRect(ctx, pillX, pillY, width, 18, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, pillX + width / 2, pillY + 9.5);
    ctx.restore();
  }

  _roundedRect(ctx, x, y, w, h, r) {
    if (typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
