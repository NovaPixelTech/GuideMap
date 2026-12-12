// Synthesised navigation sounds — no audio files, no network requests.

const STORAGE_KEY = "guidemap.audio";

function readPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { muted: false, voice: false };
    const parsed = JSON.parse(raw);
    return {
      muted: Boolean(parsed.muted),
      voice: Boolean(parsed.voice),
    };
  } catch {
    return { muted: false, voice: false };
  }
}

export class NavAudio {
  constructor() {
    const prefs = readPrefs();
    this.muted = prefs.muted;
    this.voice = prefs.voice;
    this.ctx = null;
    this.master = null;
    this._speech = typeof window !== "undefined" && "speechSynthesis" in window;
    this._lastSpoken = new Map();
  }

  persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ muted: this.muted, voice: this.voice }));
    } catch {
      /* storage can be unavailable in private mode */
    }
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.7;
      this.master.connect(this.ctx.destination);
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted) {
      this.stopSpeaking();
    } else {
      this.unlock();
      this.blip();
    }
    this.persist();
  }

  setVoice(enabled) {
    this.voice = Boolean(enabled);
    if (!this.voice) this.stopSpeaking();
    else this.unlock();
    this.persist();
  }

  _tone(freq, startAt, duration, { type = "sine", gain = 0.16, slideTo = null } = {}) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + startAt;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(amp);
    amp.connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.03);
  }

  blip() {
    this.unlock();
    this._tone(880, 0, 0.09, { type: "sine", gain: 0.08 });
    this._tone(1320, 0.05, 0.12, { type: "triangle", gain: 0.035 });
  }

  /**
   * stage: "early" (500 m), "near" (200 m) or "urgent" (80 m).
   * A small rising motif, with more urgency at closer stages.
   */
  warning(stage = "early") {
    this.unlock();
    if (this.muted) return;
    if (stage === "urgent") {
      this._tone(1180, 0, 0.12, { type: "square", gain: 0.055 });
      this._tone(1180, 0.16, 0.12, { type: "square", gain: 0.055 });
      this._tone(1480, 0.32, 0.16, { type: "square", gain: 0.05 });
      this._tone(880, 0.32, 0.18, { type: "sine", gain: 0.13 });
    } else if (stage === "near") {
      this._tone(1046, 0, 0.14, { type: "triangle", gain: 0.1 });
      this._tone(1318, 0.16, 0.2, { type: "triangle", gain: 0.09 });
    } else {
      this._tone(784, 0, 0.15, { type: "sine", gain: 0.15 });
      this._tone(1046, 0.16, 0.24, { type: "sine", gain: 0.12 });
    }
  }

  /** Short repeated tick used while approaching a turn (density handled by nav). */
  beep(stage = "early") {
    this.unlock();
    if (this.muted) return;
    const urgent = stage === "urgent";
    const near = stage === "near";
    if (urgent) {
      this._tone(1520, 0, 0.07, { type: "square", gain: 0.05 });
      this._tone(1900, 0.08, 0.08, { type: "square", gain: 0.04 });
    } else if (near) {
      this._tone(1280, 0, 0.08, { type: "triangle", gain: 0.06 });
      this._tone(1600, 0.08, 0.09, { type: "sine", gain: 0.03 });
    } else {
      this._tone(980, 0, 0.09, { type: "sine", gain: 0.07 });
      this._tone(1240, 0.08, 0.1, { type: "sine", gain: 0.028 });
    }
  }

  arrival() {
    this.unlock();
    if (this.muted) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this._tone(freq, i * 0.12, 0.34, { type: "sine", gain: 0.11 });
      this._tone(freq * 2, i * 0.12, 0.22, { type: "triangle", gain: 0.025 });
    });
  }

  speak(text, { force = false } = {}) {
    if (!this.voice || this.muted || !this._speech || !text) return;
    const last = this._lastSpoken.get(text);
    if (!force && last && Date.now() - last < 4000) return;
    this._lastSpoken.set(text, Date.now());
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.03;
      utterance.pitch = 1;
      utterance.volume = 0.9;
      const preferred = window.speechSynthesis
        .getVoices()
        .find((v) => /en-(GB|US)/i.test(v.lang) && /female|samantha|google/i.test(v.name));
      if (preferred) utterance.voice = preferred;
      utterance.lang = preferred?.lang || "en-US";
      window.speechSynthesis.speak(utterance);
    } catch {
      /* speech synthesis is best-effort */
    }
  }

  stopSpeaking() {
    if (this._speech) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* noop */
      }
    }
  }
}
