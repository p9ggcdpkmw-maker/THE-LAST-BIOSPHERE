import * as THREE from 'three';

export const DURATION = 90;

export const SCENES = [
  { numeral: 'I',   name: 'THE DISCOVERY',    start: 0,  end: 16 },
  { numeral: 'II',  name: 'THE ORBIT',        start: 16, end: 38 },
  { numeral: 'III', name: 'THE ENTRY',        start: 38, end: 48 },
  { numeral: 'IV',  name: 'THE ALIEN WORLD',  start: 48, end: 74 },
  { numeral: 'V',   name: 'THE FINAL REVEAL', start: 74, end: 90 },
];

export const AUDIO_EVENTS = [
  { t: 1.6,  k: 'ignite' },
  { t: 6.4,  k: 'bell', f: 392, a: 0.12, d: 5.5 },
  { t: 11.0, k: 'riser', dur: 7, f0: 82, f1: 330, a: 0.10 },
  { t: 16.4, k: 'bell', f: 523, a: 0.14, d: 4.5 },
  { t: 21.5, k: 'bell', f: 784, a: 0.10, d: 4.0 },
  { t: 27.0, k: 'riser', dur: 8, f0: 110, f1: 440, a: 0.12 },
  { t: 33.2, k: 'bell', f: 659, a: 0.12, d: 5.0 },
  { t: 38.6, k: 'riser', dur: 7.2, f0: 146, f1: 587, a: 0.16 },
  { t: 44.7, k: 'energize' },
  { t: 46.3, k: 'entry' },
  { t: 50.0, k: 'call' },
  { t: 63.0, k: 'crystal' },
  { t: 74.6, k: 'exitWhoosh' },
  { t: 76.45,k: 'bell', f: 880, a: 0.09, d: 3.5 },
  { t: 84.5, k: 'impact' },
  { t: 87.9, k: 'titles' },
];

/* ---------- math helpers ---------- */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clamp01 = v => clamp(v, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const sm = (a, b, t) => { const x = clamp01((t - a) / (b - a)); return x * x * (3 - 2 * x); };
const gauss = (t, c, s) => Math.exp(-((t - c) / s) ** 2);
const easeIO = t => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));
const n1 = t => (Math.sin(t * 1.7) + Math.sin(t * 2.3 + 1.7) + Math.sin(t * 0.9 + 4.1)) / 3;

const A0 = -Math.PI / 2 + 0.15;
const ENTRY_DIR = new THREE.Vector3(0.15, 0.12, -1).normalize();
const EXIT_DIR = new THREE.Vector3(0.35, 0.25, 1).normalize();
const ENTRY_P = ENTRY_DIR.clone().multiplyScalar(10);
const EXIT_P = EXIT_DIR.clone().multiplyScalar(10);

/* interior flight path — designed for a vertical frame */
const CAM_PTS = [
  [0.9, 0.4, -6.0], [2.7, -2.5, -3.2], [3.5, -3.1, 0.8], [2.3, -1.0, 3.0],
  [-1.6, 0.6, 3.0], [-3.1, 1.8, 0.2], [-1.6, 2.7, -2.7], [1.8, 2.9, -2.6],
  [2.9, 1.4, 0.9], [2.4, 0.8, 3.6], [2.2, 0.9, 5.6],
].map(p => new THREE.Vector3(...p));
const LOOK_PTS = [
  [0, 1.0, 0], [2.9, -2.6, 1.4], [2.9, -2.4, 1.4], [0, -0.5, 0],
  [0, 1.2, 0], [0, 2.5, 0], [-2.2, 1.15, -1.6], [0, 2.3, 0],
  [0, 1.4, 0], [0, 0.8, 0], [0, 0.6, 0],
].map(p => new THREE.Vector3(...p));
export const INTERIOR_CURVE = new THREE.CatmullRomCurve3(CAM_PTS, false, 'centripetal');
const LOOK_CURVE = new THREE.CatmullRomCurve3(LOOK_PTS, false, 'centripetal');

/* ---------- scratch ---------- */
const _p = new THREE.Vector3(), _l = new THREE.Vector3();
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3();
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3();
const _c0 = new THREE.Vector3(), _c1 = new THREE.Vector3(), _c2 = new THREE.Vector3(), _c3 = new THREE.Vector3();
const _fogA = new THREE.Color(0x060913), _fogB = new THREE.Color(0x061a20);

function bezier(out, p0, p1, p2, p3, t) {
  const it = 1 - t;
  out.set(0, 0, 0)
    .addScaledVector(p0, it * it * it)
    .addScaledVector(p1, 3 * it * it * t)
    .addScaledVector(p2, 3 * it * t * t)
    .addScaledVector(p3, t * t * t);
  return out;
}

/* pure camera pose at time t (no drift) */
function camAt(t, pos, look) {
  if (t < 16) {                                   /* I — DISCOVERY */
    const u = easeIO(t / 16);
    const r = lerp(82, 34, u), az = A0 + 0.15 * (t / 16);
    pos.set(Math.cos(az) * r, lerp(1.5, 3.5, u), Math.sin(az) * r);
    look.set(0, lerp(0, 0.6, u), 0);
    return lerp(52, 58, u);
  }
  if (t < 38) {                                   /* II — ORBIT (full 360°) */
    const u = (t - 16) / 22, e = easeIO(u);
    const r = lerp(34, 30, sm(0, 1, u)), az = A0 + 0.15 + e * Math.PI * 2;
    pos.set(Math.cos(az) * r, 3.5 + Math.sin(u * Math.PI * 2) * 2.2, Math.sin(az) * r);
    look.set(0, 0.6 + Math.sin(u * Math.PI) * 0.8, 0);
    return lerp(58, 66, sm(0, 1, u));
  }
  if (t < 48) {                                   /* III — ENTRY */
    const u = (t - 38) / 10;
    _c0.set(Math.cos(A0) * 30, 3.5, Math.sin(A0) * 30);
    if (u < 0.62) {
      const k = easeIO(u / 0.62);
      _c1.copy(_c0).multiplyScalar(0.55).add(_p.set(0, 1.5, 0));
      _c2.copy(ENTRY_P).multiplyScalar(1.5).add(_p.set(0, 0.5, 0));
      _c3.copy(ENTRY_P).multiplyScalar(1.06);
      bezier(pos, _c0, _c1, _c2, _c3, k);
    } else if (u < 0.78) {
      const k = (u - 0.62) / 0.16;
      pos.copy(ENTRY_DIR).multiplyScalar(lerp(10.6, 10.45, k));
      pos.x += Math.sin(k * Math.PI * 2) * 0.05;
    } else {
      const k = easeIO((u - 0.78) / 0.22);
      _c0.copy(ENTRY_DIR).multiplyScalar(10.45);
      _c1.copy(ENTRY_DIR).multiplyScalar(8.5);
      _c2.set(1.4, 0.7, -7.2);
      _c3.copy(CAM_PTS[0]);
      bezier(pos, _c0, _c1, _c2, _c3, k);
    }
    look.set(0, lerp(0.6, 1.0, sm(0, 1, u)), 0);
    return lerp(66, 72, sm(0, 1, u));
  }
  if (t < 74) {                                   /* IV — ALIEN WORLD */
    const u = (t - 48) / 26;
    INTERIOR_CURVE.getPoint(u, pos);
    LOOK_CURVE.getPoint(u, look);
    return 72 + Math.sin(u * Math.PI * 5) * 1.2 * Math.sin(u * Math.PI);
  }
  /* V — FINAL REVEAL */
  const u = (t - 74) / 16;
  const az0 = Math.atan2(EXIT_DIR.z, EXIT_DIR.x);
  if (u < 0.18) {
    const k = easeIO(u / 0.18);
    _c0.copy(CAM_PTS[10]);
    _c1.set(2.8, 1.6, 7.6);
    _c2.copy(EXIT_P).multiplyScalar(0.98);
    _c3.copy(EXIT_P).multiplyScalar(1.02);
    bezier(pos, _c0, _c1, _c2, _c3, k);
    look.set(0, 0.6, 0);
  } else if (u < 0.55) {
    const k = easeIO((u - 0.18) / 0.37);
    const rH = lerp(9.93, 33.7, k), y = lerp(2.34, 4.5, sm(0, 1, k));
    const az = az0 + k * 0.3;
    pos.set(Math.cos(az) * rH, y, Math.sin(az) * rH);
    look.set(0, lerp(0.6, -0.4, k), 0);
  } else {
    const k = (u - 0.55) / 0.45;
    const rH = lerp(33.7, 36.5, k), y = lerp(4.5, 3.2, sm(0, 1, k));
    const az = az0 + 0.3 + k * 0.12;
    pos.set(Math.cos(az) * rH, y, Math.sin(az) * rH);
    look.set(0, lerp(-0.4, -0.7, sm(0, 1, k)), 0);
  }
  return lerp(72, 60, sm(0, 0.5, u));
}

export function makeState() {
  return {
    pos: new THREE.Vector3(), look: new THREE.Vector3(),
    fov: 58, roll: 0, focus: 30,
    fade: 1, flash: 0, rippleAmp: 0, rippleR: 0, ca: 0.0016, grain: 0.05,
    bloom: 0.72, aperture: 0.00013, exposure: 1.08,
    fogColor: new THREE.Color(), fogDensity: 0.0042,
    lights: { key: 0, rim: 0, gold: 0, hemi: 0.25, core: 0.25, grotto: 0.2, crystal: 0.3 },
    glassEnv: 0.3, glassVisible: true, domeAlpha: 0, beamI: 0,
    ringGlow: 0, ringGold: 0, tickGlow: 0,
    sparkScale: 0, coreHalo: 0.5, veinGlow: 0.15,
    shockScale: 10, shockAlpha: 0, shockOn: false,
    ring1s: 0, ring1a: 0, ring2s: 0, ring2a: 0,
    mix: { space: 0.9, hum: 0.2, organic: 0, master: 1 },
    chapter: 0, interiorW: 0, pulse: 0,
  };
}

/* Everything visual is a pure function of t → restart & scrubbing are always safe. */
export function evaluate(t, s) {
  t = clamp(t, 0, DURATION);

  let ch = 0;
  for (let i = 0; i < SCENES.length; i++) if (t >= SCENES[i].start) ch = i;
  s.chapter = ch;

  const fov = camAt(t, s.pos, s.look);

  const interiorW = sm(45.6, 48.5, t) * (1 - sm(74.5, 77.5, t));
  const revealW = sm(3.5, 13, t);
  const exteriorW = 1 - interiorW;
  const pulse = gauss(t, 84.55, 0.45);
  s.interiorW = interiorW; s.pulse = pulse;

  /* handheld micro-drift + banking */
  const driftA = lerp(0.1, 0.045, interiorW);
  s.pos.x += n1(t * 0.4) * driftA;
  s.pos.y += n1(t * 0.37 + 50) * driftA;
  s.pos.z += n1(t * 0.31 + 90) * driftA;
  s.look.x += n1(t * 0.5 + 20) * driftA * 0.4;
  s.look.y += n1(t * 0.43 + 70) * driftA * 0.4;

  camAt(Math.min(t + 0.12, 90), _pa, _l);
  camAt(Math.min(t + 0.36, 90), _pb, _l);
  camAt(t, _p, _l);
  _d1.subVectors(_pa, _p).normalize();
  _d2.subVectors(_pb, _pa).normalize();
  const turn = _d1.x * _d2.z - _d1.z * _d2.x;
  s.roll = clamp(turn * 5, -0.055, 0.055);

  s.fov = fov;
  s.focus = s.pos.distanceTo(s.look);

  /* fades, flashes, glass-crossing ripples */
  s.fade = clamp01((1 - sm(0.3, 2.6, t)) + sm(85.7, 88.3, t));
  s.flash = gauss(t, 46.3, 0.28) * 0.9 + pulse * 1.15 + gauss(t, 76.45, 0.3) * 0.35;

  let amp = 0, rr = 0;
  const p1 = (t - 45.9) / 1.2;
  if (p1 > 0 && p1 < 1) { amp = Math.sin(p1 * Math.PI) * 0.9; rr = p1 * 0.85; }
  const p2 = (t - 76.1) / 1.0;
  if (p2 > 0 && p2 < 1) { const a = Math.sin(p2 * Math.PI) * 0.35; if (a > amp) { amp = a; rr = p2 * 0.8; } }
  const p3 = (t - 84.4) / 1.4;
  if (p3 > 0 && p3 < 1) { const a = Math.sin(p3 * Math.PI) * 0.5; if (a > amp) { amp = a; rr = p3 * 0.95; } }
  s.rippleAmp = amp; s.rippleR = rr;
  s.ca = 0.0016 + amp * 0.004 + s.flash * 0.002;
  s.grain = 0.05 + interiorW * 0.02;

  s.bloom = 0.72 + interiorW * 0.3 + pulse * 1.25 + gauss(t, 46.3, 0.3) * 0.5;
  s.aperture = lerp(0.00013, 0.0003, interiorW);
  s.exposure = 1.08 + interiorW * 0.1 + s.flash * 0.12;

  s.fogColor.lerpColors(_fogA, _fogB, interiorW);
  s.fogDensity = lerp(0.0042, 0.042, interiorW);

  const L = s.lights;
  L.key = revealW * (2.2 * exteriorW + 0.3 * interiorW) + pulse * 1.2;
  L.rim = revealW * (1.5 * exteriorW + 0.5 * interiorW);
  L.gold = revealW * (0.6 * exteriorW + 0.25 * interiorW) + pulse * 2.2;
  L.hemi = 0.22 + interiorW * 0.3;
  L.core = 0.25 + revealW * 1.1 * exteriorW + interiorW * (2.4 + Math.sin(t * 1.6) * 0.5) + pulse * 7;
  L.grotto = 0.2 + interiorW * (1.5 + Math.sin(t * 1.1 + 2) * 0.35);
  L.crystal = 0.3 + interiorW * (1.2 + gauss(t, 63, 2.2) * 1.6) + pulse * 2;

  s.glassEnv = 0.3 + revealW * 0.9;
  s.glassVisible = s.pos.length() > 10.25;
  s.domeAlpha = interiorW * 0.55;
  s.beamI = revealW * exteriorW * 0.12 + interiorW * 0.5 + pulse * 0.2;
  s.ringGlow = revealW * (0.75 + pulse * 0.8);
  s.ringGold = pulse;
  s.tickGlow = revealW;

  s.sparkScale = sm(1.2, 3.2, t) * (1 - sm(7.5, 11, t)) * 1.6;
  s.coreHalo = 0.45 + revealW * 0.55 + interiorW * 0.9 + pulse * 3;
  s.veinGlow = 0.15 + interiorW * 0.55 + pulse * 0.8;

  s.shockOn = t > 84.35 && t < 87.2;
  if (s.shockOn) {
    const k = t - 84.35;
    s.shockScale = 10.2 + k * 14;
    s.shockAlpha = Math.pow(1 - k / 2.85, 1.6) * 0.9;
  } else s.shockAlpha = 0;

  const e1 = (t - 46.1) / 1.3;
  s.ring1a = (e1 > 0 && e1 < 1) ? Math.sin(e1 * Math.PI) * 0.8 : 0;
  s.ring1s = 0.3 + clamp01(e1) * 3.2;
  const e2 = (t - 76.2) / 1.1;
  s.ring2a = (e2 > 0 && e2 < 1) ? Math.sin(e2 * Math.PI) * 0.5 : 0;
  s.ring2s = 0.3 + clamp01(e2) * 2.4;

  s.mix.space = 0.9 * exteriorW + 0.3 * interiorW;
  s.mix.hum = 0.5 * exteriorW * revealW + 0.12;
  s.mix.organic = interiorW;
  s.mix.master = 1 - sm(86.5, 89.5, t) * 0.86;

  return s;
}
