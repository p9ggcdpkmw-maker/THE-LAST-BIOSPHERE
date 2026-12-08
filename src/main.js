import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { buildWorld } from './world.js';
import { evaluate, makeState, DURATION, SCENES } from './cinematic.js';
import { AudioEngine } from './audio.js';
import './style.css';

const $ = id => document.getElementById(id);
const app = $('app'), stage = $('stage'), canvas = $('scene');
const isMobile = matchMedia('(pointer:coarse)').matches || /Android|iPhone|iPad/i.test(navigator.userAgent);

function fatal(msg) {
  $('fatal').hidden = false;
  if (msg) $('fatal-msg').textContent = msg;
  $('btn-reload').onclick = () => location.reload();
}

/* ================= renderer ================= */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 required');
} catch (e) {
  fatal(); throw e;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.setClearColor(0x000000, 1);
if ('transmissionResolutionScale' in renderer) renderer.transmissionResolutionScale = 0.66;

canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  fatal('The graphics context was lost. Reload to restart the cinematic.');
});

const camera = new THREE.PerspectiveCamera(58, 9 / 16, 0.1, 600);
const world = buildWorld(renderer);
const scene = world.scene;

/* ================= post pipeline ================= */
const size0 = new THREE.Vector2();
renderer.getSize(size0);
const rt = new THREE.WebGLRenderTarget(540, 960, {
  type: THREE.HalfFloatType,
  samples: isMobile ? 0 : 4,
});
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));

const bloom = new UnrealBloomPass(new THREE.Vector2(540, 960), 0.75, 0.55, 0.82);
composer.addPass(bloom);

const bokeh = new BokehPass(scene, camera, { focus: 30, aperture: 0.00013, maxblur: 0.008 });
composer.addPass(bokeh);

composer.addPass(new OutputPass());

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 }, uFade: { value: 1 }, uFlash: { value: 0 },
    uRipple: { value: 0 }, uRippleR: { value: 0 },
    uCA: { value: 0.0016 }, uGrain: { value: 0.05 },
    uRes: { value: new THREE.Vector2(1080, 1920) },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime, uFade, uFlash, uRipple, uRippleR, uCA, uGrain;
    uniform vec2 uRes;
    varying vec2 vUv;
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float d = length(c);
      float ring = sin((d - uRippleR) * 46.0) * exp(-abs(d - uRippleR) * 16.0) * uRipple;
      uv += normalize(c + 1e-5) * ring * 0.045;
      float ca = uCA * (0.4 + d * d * 2.2) + abs(ring) * 0.012;
      vec2 off = c * ca;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - off).b;
      float vig = smoothstep(1.05, 0.35, d * 1.15);
      col *= mix(0.72, 1.0, vig);
      float g = fract(sin(dot(uv * uRes + vec2(uTime * 61.0, uTime * 83.0), vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * uGrain;
      col += uFlash * vec3(0.75, 0.95, 1.1) * (1.0 + 0.6 * (1.0 - d));
      col = mix(col, vec3(0.0), clamp(uFade, 0.0, 1.0));
      gl_FragColor = vec4(col, 1.0);
    }`,
};
const grade = new ShaderPass(GradeShader);
composer.addPass(grade);

const fxaa = new ShaderPass(FXAAShader);
fxaa.enabled = isMobile;
composer.addPass(fxaa);

/* ================= state ================= */
const audio = new AudioEngine();
const s = makeState();
const clock = new THREE.Clock();
let mode = 'idle';         // idle | playing | ended
let t = 0, wt = 0;
let quality = isMobile ? 1 : 0;
let lastChapter = -1, lastSecond = -1;
let awakeTimer = 0, toastTimer = 0, suspendTimer = 0;
let qAcc = 0, qFrames = 0;
let stageW = 540, stageH = 960, dpr = 1;

const DPR_CAPS = [2, 1.5, 1.1];
const TRANS_SCALE = [0.66, 0.5, 1];

function applyQuality() {
  dpr = Math.min(DPR_CAPS[quality], window.devicePixelRatio || 1);
  bokeh.enabled = quality < 2;
  world.setQuality(quality);
  if ('transmissionResolutionScale' in renderer) renderer.transmissionResolutionScale = TRANS_SCALE[quality];
  resize();
}

function resize() {
  const aw = app.clientWidth, ah = app.clientHeight;
  const h = Math.min(ah, aw * 16 / 9);
  const w = h * 9 / 16;
  stageW = Math.max(2, Math.round(w));
  stageH = Math.max(2, Math.round(h));
  stage.style.width = stageW + 'px';
  stage.style.height = stageH + 'px';
  stage.style.setProperty('--u', (stageW / 100) + 'px');
  renderer.setPixelRatio(dpr);
  renderer.setSize(stageW, stageH, false);
  composer.setPixelRatio(dpr);
  composer.setSize(stageW, stageH);
  grade.uniforms.uRes.value.set(stageW * dpr, stageH * dpr);
  fxaa.material.uniforms.resolution.value.set(1 / (stageW * dpr), 1 / (stageH * dpr));
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 120));

/* ================= UI wiring ================= */
const progFill = $('prog-fill');
const ticks = $('prog-ticks');
SCENES.forEach(sc => {
  const el = document.createElement('span');
  el.className = 'tick';
  el.style.left = (sc.start / DURATION * 100) + '%';
  el.title = `${sc.numeral} · ${sc.name}`;
  ticks.appendChild(el);
});

const fmt = sec => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function toast(idx) {
  const sc = SCENES[idx];
  $('ch-num').textContent = sc.numeral;
  $('ch-name').textContent = sc.name;
  const el = $('chapter-toast');
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function wake() {
  if (mode !== 'playing') return;
  app.classList.add('awake');
  clearTimeout(awakeTimer);
  awakeTimer = setTimeout(() => app.classList.remove('awake'), 2600);
}
app.addEventListener('pointermove', wake);
app.addEventListener('touchstart', wake, { passive: true });
app.addEventListener('focusin', wake);

function play() {
  clearTimeout(suspendTimer);
  audio.init();
  audio.resume();
  audio.restart();
  mode = 'playing';
  t = 0;
  lastChapter = -1; lastSecond = -1;
  app.classList.add('playing');
  app.classList.remove('ended');
  wake();
}
function exit() {
  mode = 'idle';
  app.classList.remove('playing', 'ended', 'awake');
  audio.panic();
  audio.seek(0);
  audio.update(0, { space: 0, hum: 0, organic: 0, master: 0 });
  clearTimeout(suspendTimer);
  suspendTimer = setTimeout(() => { if (mode === 'idle') audio.suspend(); }, 900);
}
function seekTo(frac) {
  t = Math.min(Math.max(frac, 0), 1) * DURATION;
  audio.resume();
  audio.seek(t);
  lastChapter = -1;
  if (mode === 'ended' && t < DURATION) {
    mode = 'playing';
    app.classList.remove('ended');
    app.classList.add('playing');
  }
  wake();
}

$('btn-play').addEventListener('click', play);
$('btn-replay').addEventListener('click', play);
$('btn-restart').addEventListener('click', play);
$('btn-back').addEventListener('click', exit);
$('btn-exit').addEventListener('click', exit);

/* mute + volume (poster & HUD stay in sync) */
function syncSound() {
  app.classList.toggle('muted', audio.muted);
  ['mute-a', 'mute-b'].forEach(id => $(id).setAttribute('aria-pressed', String(audio.muted)));
  $('vol-a').value = $('vol-b').value = Math.round(audio.volume * 100);
}
['mute-a', 'mute-b'].forEach(id => $(id).addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  if (!audio.muted) audio.resume();
  syncSound();
}));
['vol-a', 'vol-b'].forEach(id => $(id).addEventListener('input', e => {
  audio.setVolume(e.target.value / 100);
  if (audio.muted && audio.volume > 0) audio.setMuted(false);
  syncSound();
}));
syncSound();

/* fullscreen */
function toggleFS() {
  if (!document.fullscreenElement) {
    (app.requestFullscreen || app.webkitRequestFullscreen || (() => Promise.resolve())).call(app)?.catch?.(() => {});
  } else {
    (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document);
  }
}
['fs-a', 'fs-b'].forEach(id => $(id).addEventListener('click', toggleFS));
document.addEventListener('fullscreenchange', () => {
  app.classList.toggle('is-fs', !!document.fullscreenElement);
  resize();
});

/* progress scrubbing */
const progress = $('progress');
let scrubbing = false;
const fracFromEvent = e => {
  const r = progress.getBoundingClientRect();
  return (e.clientX - r.left) / r.width;
};
progress.addEventListener('pointerdown', e => {
  if (mode === 'idle') return;
  scrubbing = true;
  progress.setPointerCapture(e.pointerId);
  seekTo(fracFromEvent(e));
});
progress.addEventListener('pointermove', e => { if (scrubbing) seekTo(fracFromEvent(e)); });
progress.addEventListener('pointerup', () => { scrubbing = false; });

/* keyboard */
window.addEventListener('keydown', e => {
  if (e.code === 'Space') {
    e.preventDefault();
    if (mode !== 'playing') play();
  } else if (e.code === 'KeyM') {
    audio.setMuted(!audio.muted); syncSound();
  } else if (e.code === 'KeyF') toggleFS();
  else if (e.code === 'KeyR' && mode !== 'idle') play();
  else if (e.code === 'Escape' && mode === 'playing' && !document.fullscreenElement) exit();
});

/* tab visibility — timeline & audio pause together */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (mode !== 'idle') audio.suspend(); }
  else if (mode !== 'idle') audio.resume();
});

/* ================= frame loop ================= */
const idleLook = new THREE.Vector3();

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  wt += dt;

  if (mode === 'playing') {
    t += dt;
    if (t >= DURATION) {
      t = DURATION;
      mode = 'ended';
      app.classList.add('ended');
      app.classList.remove('awake');
    }
  }

  if (mode === 'idle') {
    evaluate(13.5, s);
    s.fade = 0; s.flash = 0; s.rippleAmp = 0; s.sparkScale = 0;
    const az = wt * 0.05;
    s.pos.set(Math.cos(az) * 40, 4 + Math.sin(wt * 0.11) * 0.6, Math.sin(az) * 40);
    s.look.copy(idleLook.set(0, -3.2, 0));
    s.fov = 58; s.roll = Math.sin(wt * 0.07) * 0.01;
    s.focus = s.pos.distanceTo(s.look);
  } else {
    evaluate(t, s);
  }

  /* camera */
  camera.position.copy(s.pos);
  camera.up.set(0, 1, 0);
  camera.lookAt(s.look);
  camera.rotateZ(s.roll);
  camera.fov = s.fov;
  camera.updateProjectionMatrix();

  /* world + post */
  const projScale = (stageH * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(s.fov) / 2));
  world.update(wt, s, projScale);
  bloom.strength = s.bloom;
  bokeh.uniforms.focus.value = s.focus;
  bokeh.uniforms.aperture.value = s.aperture;
  grade.uniforms.uTime.value = wt;
  grade.uniforms.uFade.value = s.fade;
  grade.uniforms.uFlash.value = s.flash;
  grade.uniforms.uRipple.value = s.rippleAmp;
  grade.uniforms.uRippleR.value = s.rippleR;
  grade.uniforms.uCA.value = s.ca;
  grade.uniforms.uGrain.value = s.grain;
  renderer.toneMappingExposure = s.exposure;

  /* audio */
  if (mode !== 'idle' && audio.ready) audio.update(t, s.mix);

  /* HUD */
  if (mode !== 'idle') {
    progFill.style.transform = `scaleX(${t / DURATION})`;
    const sec = Math.floor(t);
    if (sec !== lastSecond) {
      lastSecond = sec;
      $('timecode').textContent = `${fmt(t)} / ${fmt(DURATION)}`;
    }
    if (mode === 'playing' && s.chapter !== lastChapter) {
      lastChapter = s.chapter;
      toast(s.chapter);
    }
  }

  /* adaptive quality governor */
  qAcc += dt; qFrames++;
  if (qAcc > 2.5) {
    const avg = qAcc / qFrames;
    if (avg > 0.024 && quality < 2) { quality++; applyQuality(); }
    qAcc = 0; qFrames = 0;
  }

  composer.render();
}

/* ================= boot ================= */
applyQuality();
renderer.compile(scene, camera);
frame();                              // warm-up render behind the poster
renderer.setAnimationLoop(frame);

window.addEventListener('beforeunload', () => {
  renderer.setAnimationLoop(null);
  renderer.dispose();
  if (audio.ready) audio.ctx.close().catch(() => {});
});
