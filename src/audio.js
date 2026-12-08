import { AUDIO_EVENTS } from './cinematic.js';

/* Fully synthesized cinematic soundscape — no external audio. */
export class AudioEngine {
  constructor() {
    this.ready = false;
    this.muted = false;
    this.volume = 0.8;
    this.active = new Set();
    this.prevT = 0;
    this.nextSpark = 3;
    this.nextCall = 6;
    this.lastMixAt = -1;
  }

  init() {
    if (this.ready) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    const now = ctx.currentTime;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume * 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 20; comp.ratio.value = 4;
    comp.attack.value = 0.01; comp.release.value = 0.4;
    this.master.connect(comp); comp.connect(ctx.destination);

    /* generated reverb impulse */
    const irLen = Math.floor(ctx.sampleRate * 3.2);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < irLen; i++) {
        const s = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.8);
        lp += 0.35 * (s - lp);
        d[i] = lp * 0.5;
      }
    }
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.42;
    this.convolver.connect(wet); wet.connect(this.master);

    /* noise buffers */
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.whiteBuf = nb;
    const bb = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const bd = bb.getChannelData(0);
    let b = 0;
    for (let i = 0; i < bd.length; i++) { b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = b * 3.5; }
    this.brownBuf = bb;

    const out = (node, wetAmt = 0) => {
      node.connect(this.master);
      if (wetAmt > 0) { const g = ctx.createGain(); g.gain.value = wetAmt; node.connect(g); g.connect(this.convolver); }
    };
    const lfo = (freq, depth, target, base) => {
      const o = ctx.createOscillator(); o.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = depth;
      o.connect(g); g.connect(target); target.value = base; o.start();
    };
    const loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };

    /* --- deep drone bed --- */
    this.droneGain = ctx.createGain(); this.droneGain.gain.value = 0;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 150;
    dlp.connect(this.droneGain); out(this.droneGain, 0.25);
    [[47, 0.5], [47.6, 0.5], [94.2, 0.16], [31.4, 0.42]].forEach(([f, a]) => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = a;
      o.connect(g); g.connect(dlp); o.start();
    });
    lfo(0.06, 0.1, this.droneGain.gain, 0);

    /* --- space noise --- */
    this.spaceGain = ctx.createGain(); this.spaceGain.gain.value = 0;
    const slp = ctx.createBiquadFilter(); slp.type = 'lowpass';
    loop(this.brownBuf).connect(slp); slp.connect(this.spaceGain); out(this.spaceGain, 0.3);
    lfo(0.045, 90, slp.frequency, 260);

    /* --- mechanical hum --- */
    this.humGain = ctx.createGain(); this.humGain.gain.value = 0;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 230; bp.Q.value = 3;
    const pan = ctx.createStereoPanner();
    bp.connect(this.humGain); this.humGain.connect(pan); out(pan, 0.1);
    [[117, 'triangle', 0.5], [234, 'sine', 0.22]].forEach(([f, t, a]) => {
      const o = ctx.createOscillator(); o.type = t; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = a;
      o.connect(g); g.connect(bp); o.start();
    });
    lfo(0.031, 0.5, pan.pan, 0);

    /* --- organic interior air --- */
    this.organicGain = ctx.createGain(); this.organicGain.gain.value = 0;
    const obp = ctx.createBiquadFilter(); obp.type = 'bandpass'; obp.frequency.value = 750; obp.Q.value = 0.7;
    const og1 = ctx.createGain();
    loop(this.whiteBuf).connect(obp); obp.connect(og1); og1.connect(this.organicGain);
    const olp = ctx.createBiquadFilter(); olp.type = 'lowpass'; olp.frequency.value = 420;
    const og2 = ctx.createGain(); og2.gain.value = 0.5;
    loop(this.brownBuf).connect(olp); olp.connect(og2); og2.connect(this.organicGain);
    out(this.organicGain, 0.35);
    lfo(0.09, 0.02, og1.gain, 0.05);

    this.ready = true;
    void now;
  }

  /* ---------- voice plumbing ---------- */
  _voice(amp, wetAmt, panVal = 0) {
    const ctx = this.ctx;
    const g = ctx.createGain(); g.gain.value = amp;
    let head = g;
    if (panVal !== 0) { const p = ctx.createStereoPanner(); p.pan.value = panVal; g.connect(p); head = p; }
    head.connect(this.master);
    if (wetAmt > 0) { const w = ctx.createGain(); w.gain.value = wetAmt; head.connect(w); w.connect(this.convolver); }
    const v = { g, srcs: [], kill: () => {
      const t = ctx.currentTime;
      try { g.gain.setTargetAtTime(0, t, 0.03); } catch {}
      v.srcs.forEach(s => { try { s.stop(t + 0.2); } catch {} });
    }};
    this.active.add(v);
    return v;
  }
  _track(v, src, stopAt) {
    v.srcs.push(src);
    src.start();
    src.stop(stopAt);
    src.onended = () => { try { src.disconnect(); } catch {} };
    if (v.srcs.every(s => s.playbackState !== undefined || true)) {
      setTimeout(() => this.active.delete(v), (stopAt - this.ctx.currentTime) * 1000 + 300);
    }
  }

  bell(f, dur = 3, amp = 0.2, delay = 0, panVal = 0) {
    if (!this.ready) return;
    const ctx = this.ctx, t0 = ctx.currentTime + delay;
    const v = this._voice(amp, 0.75, panVal);
    [[1, 1], [2.756, 0.4], [5.404, 0.2], [8.93, 0.08]].forEach(([r, a], i) => {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.value = f * r * (1 + (Math.random() - 0.5) * 0.004);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(a, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * (1 - 0.12 * i));
      o.connect(g); g.connect(v.g);
      this._track(v, o, t0 + dur + 0.1);
    });
  }

  spark() {
    this.bell(1900 + Math.random() * 3700, 0.5 + Math.random() * 0.6, 0.04, 0, (Math.random() - 0.5) * 1.4);
  }

  call() {
    if (!this.ready) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const dur = 1.8 + Math.random() * 1.4;
    const f0 = 160 + Math.random() * 260;
    const v = this._voice(0.06, 0.6, (Math.random() - 0.5) * 1.2);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.6, t0 + dur * 0.4);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.85, t0 + dur);
    const vib = ctx.createOscillator(); vib.frequency.value = 4.5;
    const vg = ctx.createGain(); vg.gain.value = 6;
    vib.connect(vg); vg.connect(o.frequency);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(1, t0 + 0.4);
    g.gain.setValueAtTime(1, t0 + dur - 0.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(lp); lp.connect(g); g.connect(v.g);
    this._track(v, o, t0 + dur + 0.1);
    this._track(v, vib, t0 + dur + 0.1);
  }

  whoosh(dur = 1.6, amp = 0.4, up = true) {
    if (!this.ready) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const v = this._voice(amp, 0.4);
    const s = ctx.createBufferSource(); s.buffer = this.whiteBuf; s.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(up ? 180 : 2600, t0);
    bp.frequency.exponentialRampToValueAtTime(up ? 3400 : 300, t0 + dur * 0.6);
    bp.frequency.exponentialRampToValueAtTime(up ? 600 : 150, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(1, t0 + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(bp); bp.connect(g); g.connect(v.g);
    this._track(v, s, t0 + dur + 0.1);
  }

  drop(f0, f1, dur, amp) {
    if (!this.ready) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const v = this._voice(amp, 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(1, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
    g.connect ? null : null;
    [['sine', 1], ['triangle', 0.3]].forEach(([type, a]) => {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0, t0);
      o.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.7);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og); og.connect(lp);
      this._track(v, o, t0 + dur + 0.1);
    });
    lp.connect(g); g.connect(v.g);
  }

  riser(dur, f0, f1, amp) {
    if (!this.ready) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const v = this._voice(amp, 0.4);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240, t0);
    lp.frequency.exponentialRampToValueAtTime(2600, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(1, t0 + dur * 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    [['sawtooth', 1, 1], ['sine', 0.3, 2]].forEach(([type, a, m]) => {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f0 * m, t0);
      o.frequency.exponentialRampToValueAtTime(f1 * m, t0 + dur);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og); og.connect(lp);
      this._track(v, o, t0 + dur + 0.1);
    });
    lp.connect(g); g.connect(v.g);
  }

  noiseBurst(amp, dur) {
    if (!this.ready) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const v = this._voice(amp, 0.5);
    const s = ctx.createBufferSource(); s.buffer = this.whiteBuf; s.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, t0);
    lp.frequency.exponentialRampToValueAtTime(100, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(1, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(lp); lp.connect(g); g.connect(v.g);
    this._track(v, s, t0 + dur + 0.1);
  }

  impact() {
    this.drop(72, 27, 4.2, 0.95);
    this.drop(140, 55, 1.2, 0.4);
    this.noiseBurst(0.5, 1.8);
    this.whoosh(1.2, 0.4, false);
    this.bell(58, 5, 0.25);
  }

  fire(e) {
    switch (e.k) {
      case 'ignite': this.bell(1568, 2, 0.05); this.drop(90, 45, 2, 0.15); break;
      case 'bell': this.bell(e.f, e.d, e.a, 0, (Math.random() - 0.5) * 0.8); break;
      case 'riser': this.riser(e.dur, e.f0, e.f1, e.a); break;
      case 'energize': for (let i = 0; i < 6; i++) this.bell(620 * Math.pow(1.335, i), 1.6, 0.06, i * 0.16); break;
      case 'entry':
        this.drop(90, 28, 3.2, 0.8);
        this.whoosh(1.6, 0.5, false);
        this.bell(1046, 2.5, 0.1, 0.05);
        this.bell(1568, 2.2, 0.07, 0.14);
        break;
      case 'call': this.call(); break;
      case 'crystal': this.bell(1046, 3, 0.12); this.bell(1568, 3.5, 0.08, 0.18); break;
      case 'exitWhoosh': this.whoosh(1.4, 0.3, true); break;
      case 'impact': this.impact(); break;
      case 'titles':
        [1046, 1318, 1568, 2093].forEach((f, i) => this.bell(f, 4, 0.045, i * 0.32));
        break;
    }
  }

  /* ---------- per-frame ---------- */
  update(t, mix) {
    if (!this.ready) return;
    for (const e of AUDIO_EVENTS) {
      if (this.prevT < e.t && t >= e.t) this.fire(e);
    }
    if (mix.organic > 0.35) {
      if (t >= this.nextSpark) { this.spark(); this.nextSpark = t + 0.25 + Math.random() * 1.3; }
      if (t >= this.nextCall) { this.call(); this.nextCall = t + 3.5 + Math.random() * 5; }
    }
    if (t - this.lastMixAt > 0.25 || t < this.lastMixAt) {
      this.lastMixAt = t;
      const now = this.ctx.currentTime, M = mix.master;
      this.droneGain.gain.setTargetAtTime(0.55 * mix.space * M, now, 0.5);
      this.spaceGain.gain.setTargetAtTime(0.5 * mix.space * M, now, 0.5);
      this.humGain.gain.setTargetAtTime(0.16 * mix.hum * M, now, 0.5);
      this.organicGain.gain.setTargetAtTime(0.8 * mix.organic * M, now, 0.5);
    }
    this.prevT = t;
  }

  panic() {
    this.active.forEach(v => v.kill());
    this.active.clear();
  }
  seek(t) {
    this.panic();
    this.prevT = t;
    this.lastMixAt = -1;
    this.nextSpark = t + 1;
    this.nextCall = t + 2;
  }
  restart() { this.seek(0); }

  setVolume(v) {
    this.volume = v;
    if (this.ready) this.master.gain.setTargetAtTime(this.muted ? 0 : v * 0.9, this.ctx.currentTime, 0.05);
  }
  setMuted(m) {
    this.muted = m;
    if (this.ready) this.master.gain.setTargetAtTime(m ? 0 : this.volume * 0.9, this.ctx.currentTime, 0.05);
  }
  resume() { if (this.ready && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }
  suspend() { if (this.ready && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }
}
