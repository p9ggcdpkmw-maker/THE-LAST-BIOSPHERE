import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildWorld } from './world.js';
import { Ecosystem } from './ecosystem.js';
import { Laboratory } from './laboratory.js';
import { UI } from './ui.js';

const $ = id => document.getElementById(id);
const stage = $('stage'), canvas = $('scene');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2');
} catch (e) {
  $('fatal').hidden = false;
  throw e;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.setClearColor(0x000000, 1);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 500);
camera.position.set(22, 14, 22);
camera.lookAt(0, 0, 0);

const world = buildWorld(renderer);
const scene = world.scene;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(540, 960), 0.9, 0.5, 0.82));
composer.addPass(new OutputPass());

const lab = new Laboratory();
const ecosystem = new Ecosystem(scene, lab);
const ui = new UI(lab, ecosystem);

let paused = false;
let lastTime = performance.now();
let fpsAccum = 0, fpsFrames = 0, fpsDisplay = 60;

$('btn-pause').addEventListener('click', () => {
  paused = !paused;
  $('btn-pause').textContent = paused ? 'RESUME' : 'PAUSE';
  $('btn-pause').classList.toggle('active', paused);
});
$('btn-reset').addEventListener('click', () => ecosystem.reset());
$('btn-reload').addEventListener('click', () => location.reload());

function resize() {
  const aw = window.innerWidth, ah = window.innerHeight;
  const h = Math.min(ah, aw * 16 / 9);
  const w = h * 9 / 16;
  stage.style.width = w + 'px';
  stage.style.height = h + 'px';
  stage.style.setProperty('--u', (w / 100) + 'px');
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/* Serbest kamera — fare ile döndür, tekerlek ile zoom */
let camTheta = Math.PI / 4, camPhi = Math.PI / 3.2, camR = 32;
let camTarget = new THREE.Vector3(0, 0, 0);
let dragging = false, lastMX = 0, lastMY = 0;
canvas.addEventListener('pointerdown', e => { dragging = true; lastMX = e.clientX; lastMY = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => dragging = false);
canvas.addEventListener('pointermove', e => {
  if (!dragging) return;
  const dx = e.clientX - lastMX, dy = e.clientY - lastMY;
  camTheta -= dx * 0.005;
  camPhi = Math.max(0.2, Math.min(Math.PI - 0.2, camPhi - dy * 0.005));
  lastMX = e.clientX; lastMY = e.clientY;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  camR = Math.max(12, Math.min(60, camR + e.deltaY * 0.03));
}, { passive: false });

function updateCamera() {
  camera.position.set(
    camTarget.x + camR * Math.sin(camPhi) * Math.cos(camTheta),
    camTarget.y + camR * Math.cos(camPhi),
    camTarget.z + camR * Math.sin(camPhi) * Math.sin(camTheta)
  );
  camera.lookAt(camTarget);
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  fpsAccum += dt; fpsFrames++;
  if (fpsAccum > 0.5) {
    fpsDisplay = Math.round(fpsFrames / fpsAccum);
    fpsAccum = 0; fpsFrames = 0;
  }

  if (!paused) {
    const scaledDt = dt * lab.params.speed;
    ecosystem.update(scaledDt);
  }

  world.update(performance.now() / 1000);
  updateCamera();
  composer.render();
  ui.update(fpsDisplay);
}

requestAnimationFrame(frame);
