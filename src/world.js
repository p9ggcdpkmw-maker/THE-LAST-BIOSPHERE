import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { INTERIOR_CURVE } from './cinematic.js';

/* ================= deterministic noise ================= */
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(1337);
const hash2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y) {
  let v = 0, a = 0.5, f = 1;
  for (let i = 0; i < 4; i++) { v += a * vnoise(x * f, y * f); a *= 0.5; f *= 2.03; }
  return v;
}
const lerp = (a, b, t) => a + (b - a) * t;

/* island surface height (local coords, island group sits at y = -4.3) */
function groundH(x, z) {
  const r = Math.hypot(x, z) / 7.6;
  let h = fbm(x * 0.35 + 3, z * 0.35 + 7) * 0.85 + fbm(x * 1.2, z * 1.2) * 0.18;
  const fall = 1 - Math.min(1, Math.max(0, (r - 0.8) / 0.22));
  h *= fall * (0.1 + 0.9 * Math.min(1, Math.max(0, (Math.hypot(x, z) - 0.2) / 1.2)));
  h -= Math.pow(Math.max(0, r - 0.82) / 0.18, 2) * 1.2;
  return h;
}

/* ================= canvas texture helpers ================= */
function makeTex(size, draw, { srgb = true, repeat = false, flipY = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = flipY;
  t.anisotropy = 4;
  return t;
}

/* ================= tapered organic tube ================= */
function tube(points, r0, r1, segs, radial, uvY, wobble = 0, seed = 0) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segs, false);
  const pos = [], nor = [], uv = [], idx = [];
  const c = new THREE.Vector3(), dir = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, c);
    const r = lerp(r0, r1, t) * (1 + wobble * (vnoise(t * 7 + seed, seed * 3.1) - 0.5));
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      dir.set(0, 0, 0).addScaledVector(N, Math.cos(a)).addScaledVector(B, Math.sin(a));
      pos.push(c.x + dir.x * r, c.y + dir.y * r, c.z + dir.z * r);
      nor.push(dir.x, dir.y, dir.z);
      uv.push(j / radial, t * uvY);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = (i + 1) * (radial + 1) + j;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/* ================= shared GLSL ================= */
const GLSL_NOISE = `
float hash3(vec3 p){ p = fract(p*0.3183099 + vec3(0.1,0.2,0.3)); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash3(i), hash3(i+vec3(1,0,0)), f.x),
                 mix(hash3(i+vec3(0,1,0)), hash3(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash3(i+vec3(0,0,1)), hash3(i+vec3(1,0,1)), f.x),
                 mix(hash3(i+vec3(0,1,1)), hash3(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm3(vec3 p){ float v=0.0,a=0.5; for(int i=0;i<3;i++){ v+=a*noise3(p); p*=2.03; a*=0.5; } return v; }
`;
const VERT_BASIC = `
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  vUv = uv; vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

/* ================= particle system factory ================= */
function makePoints(count, fill, driftSpeed) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const dat = new Float32Array(count * 4);   // speed, phase, amp, twinkle
  const siz = new Float32Array(count);
  const v = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const o = fill(i, v, c);
    pos.set([v.x, v.y, v.z], i * 3);
    col.set([c.r, c.g, c.b], i * 3);
    dat.set([o.speed, o.phase, o.amp, o.tw], i * 4);
    siz[i] = o.size;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aData', new THREE.BufferAttribute(dat, 4));
  g.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uProj: { value: 1000 }, uDrift: { value: driftSpeed } },
    vertexShader: `
      attribute vec3 aColor; attribute vec4 aData; attribute float aSize;
      uniform float uTime, uProj, uDrift;
      varying vec3 vC; varying float vTw;
      void main(){
        float sp = aData.x * uDrift, ph = aData.y;
        vec3 p = position + vec3(
          sin(uTime*sp + ph),
          sin(uTime*sp*0.83 + ph*1.7),
          cos(uTime*sp*0.71 + ph*2.3)) * aData.z;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(aSize * uProj / max(0.1, -mv.z), 1.2, 100.0);
        vTw = 0.62 + 0.38 * sin(uTime * (1.5 + aData.w) + ph * 13.0);
        vC = aColor;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vC; varying float vTw;
      void main(){
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.25, d);
        float core = smoothstep(0.35, 0.0, d);
        gl_FragColor = vec4(vC, (a * 0.55 + core * 1.6) * vTw);
      }`,
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 10;
  return pts;
}

/* ============================================================
   BUILD THE WORLD
============================================================ */
export function buildWorld(renderer) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060913, 0.0042);
  const timeU = { value: 0 };

  /* ---------- environment map (procedural studio void) ---------- */
  {
    const env = new THREE.Scene();
    const grad = new THREE.Mesh(
      new THREE.SphereGeometry(50, 24, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: `varying vec3 vP; void main(){
          float y = normalize(vP).y;
          vec3 c = mix(vec3(0.008,0.012,0.03), vec3(0.03,0.06,0.14), smoothstep(-1.0,1.0,y));
          gl_FragColor = vec4(c, 1.0); }`,
      }));
    env.add(grad);
    const strip = (color, x, y, z, w, h) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
    };
    strip(new THREE.Color(2.5, 7, 8), 18, 14, 8, 16, 3);
    strip(new THREE.Color(4, 2.2, 8), -16, 6, -14, 12, 2.4);
    strip(new THREE.Color(8, 5.5, 2.2), 4, -16, 16, 8, 1.6);
    strip(new THREE.Color(1.2, 2.5, 7), -6, 20, -4, 10, 2);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(env, 0.05).texture;
    pmrem.dispose();
    env.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }

  /* ---------- nebula backdrop ---------- */
  const nebula = new THREE.Mesh(
    new THREE.SphereGeometry(420, 32, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { uTime: timeU },
      vertexShader: 'varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: GLSL_NOISE + `
        uniform float uTime; varying vec3 vP;
        void main(){
          vec3 d = normalize(vP);
          vec3 c = vec3(0.012, 0.018, 0.05);
          float n1 = fbm3(d * 2.2 + vec3(0.0, uTime*0.004, 0.0));
          float n2 = fbm3(d * 3.1 - vec3(uTime*0.006, 0.0, 3.0));
          float n3 = fbm3(d * 5.0 + vec3(7.0));
          c += vec3(0.16, 0.10, 0.36) * n1 * smoothstep(0.7, 0.0, abs(d.y - 0.2)) * 0.55;
          c += vec3(0.05, 0.22, 0.27) * n2 * smoothstep(0.8, 0.1, abs(d.y + 0.15)) * 0.5;
          c += vec3(0.28, 0.2, 0.08) * n3 * smoothstep(0.5, 0.0, abs(d.y - 0.55)) * 0.35;
          c += vec3(0.05, 0.09, 0.22) * smoothstep(0.3, -0.4, d.y);
          gl_FragColor = vec4(c * 0.9, 1.0);
        }`,
    }));
  nebula.renderOrder = -10;
  scene.add(nebula);

  /* ---------- stars & exterior dust ---------- */
  const stars = makePoints(1400, (i, v, c) => {
    const r = 260 + rng() * 120, th = rng() * Math.PI * 2, ph = Math.acos(rng() * 2 - 1);
    v.set(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    const k = rng();
    if (k < 0.12) c.setRGB(1.9, 1.5, 0.9); else if (k < 0.24) c.setRGB(1.5, 1.1, 2.0); else c.setRGB(1.1, 1.3, 1.7);
    c.multiplyScalar(0.5 + rng() * 0.9);
    return { speed: 0.02, phase: rng() * 20, amp: 0, tw: 0.4 + rng() * 2, size: 0.6 + rng() * 1.8 };
  }, 1);
  scene.add(stars);

  const dust = makePoints(340, (i, v, c) => {
    const r = 14 + rng() * 46, th = rng() * Math.PI * 2, y = (rng() * 2 - 1) * 30;
    v.set(Math.cos(th) * r, y, Math.sin(th) * r);
    c.setRGB(0.5, 0.9, 1.1).multiplyScalar(0.3 + rng() * 0.6);
    return { speed: 0.05 + rng() * 0.1, phase: rng() * 20, amp: 0.6, tw: 0.3 + rng(), size: 0.05 + rng() * 0.09 };
  }, 1);
  scene.add(dust);

  /* ---------- THE GLASS ARTIFACT ---------- */
  const glassGeo = new THREE.SphereGeometry(10, 96, 64);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xeaf6ff, metalness: 0, roughness: 0.06,
    transmission: 1, thickness: 1.2, ior: 1.45,
    attenuationColor: new THREE.Color(0x9fd8ff), attenuationDistance: 32,
    clearcoat: 1, clearcoatRoughness: 0.1,
    iridescence: 0.25, iridescenceIOR: 1.3, iridescenceThicknessRange: [100, 400],
    envMapIntensity: 0.3, depthWrite: false,
  });
  const glassFallback = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: timeU },
    vertexShader: VERT_BASIC,
    fragmentShader: `
      varying vec3 vN; varying vec3 vV; varying vec2 vUv; uniform float uTime;
      void main(){
        float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4);
        vec3 tint = mix(vec3(0.35,0.9,1.1), vec3(0.7,0.5,1.2), 0.5+0.5*sin(vUv.y*9.0+uTime*0.2));
        vec3 c = mix(vec3(0.02,0.05,0.09), tint, fr);
        gl_FragColor = vec4(c, 0.1 + fr * 0.55);
      }`,
  });
  const glass = new THREE.Mesh(glassGeo, glassMat);
  scene.add(glass);

  /* inner dome — hex containment field, seen from inside */
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
    uniforms: { uTime: timeU, uAlpha: { value: 0 } },
    vertexShader: VERT_BASIC,
    fragmentShader: GLSL_NOISE + `
      uniform float uTime, uAlpha;
      varying vec3 vN; varying vec3 vV; varying vec3 vP; varying vec2 vUv;
      void main(){
        vec3 d = normalize(vP);
        float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        vec2 sph = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y,-1.0,1.0)) / 3.14159265 + 0.5);
        vec2 p = sph * vec2(64.0, 32.0);
        vec2 s = vec2(1.0, 1.732);
        vec2 a = mod(p, s) - s * 0.5;
        vec2 b = mod(p - s * 0.5, s) - s * 0.5;
        vec2 gv = dot(a,a) < dot(b,b) ? a : b;
        float hd = max(abs(gv.x) * 0.866 + abs(gv.y) * 0.5, abs(gv.y));
        float line = smoothstep(0.43, 0.485, hd);
        float aur = fbm3(vec3(d.x * 2.0, d.y * 3.0 + uTime * 0.05, d.z * 2.0));
        vec3 c = vec3(0.4, 1.6, 1.9) * (fr * 0.35 + line * 0.10)
               + vec3(0.8, 0.5, 1.8) * aur * 0.12;
        gl_FragColor = vec4(c, uAlpha * (fr * 0.8 + line * 0.35 + aur * 0.25));
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(9.72, 48, 32), domeMat);
  dome.renderOrder = 10;
  scene.add(dome);

  /* tech bands + tick marks */
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x1a2233, metalness: 0.9, roughness: 0.35, envMapIntensity: 1.2 });
  const band1 = new THREE.Mesh(new THREE.TorusGeometry(10.07, 0.05, 8, 128), bandMat);
  band1.rotation.x = Math.PI / 2;
  const band2 = new THREE.Mesh(new THREE.TorusGeometry(10.07, 0.035, 8, 128), bandMat);
  band2.rotation.x = Math.PI / 2; band2.rotation.y = 0.44;
  scene.add(band1, band2);

  const tickMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const ticks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.05, 0.1), tickMat, 48);
  {
    const d = new THREE.Object3D(), c = new THREE.Color();
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      d.position.set(Math.cos(a) * 10.07, 0, Math.sin(a) * 10.07);
      d.rotation.set(0, -a, 0);
      d.scale.setScalar(i % 6 === 0 ? 1.5 : 0.8);
      d.updateMatrix();
      ticks.setMatrixAt(i, d.matrix);
      ticks.setColorAt(i, i % 7 === 0 ? c.setRGB(2.4, 1.7, 0.7) : c.setRGB(0.5, 1.9, 2.2));
    }
    ticks.instanceColor.needsUpdate = true;
  }
  scene.add(ticks);

  /* gyroscopic containment rings */
  const ringMatA = new THREE.MeshStandardMaterial({ color: 0x131a2c, metalness: 0.9, roughness: 0.3, envMapIntensity: 1.4, emissive: 0xffb84d, emissiveIntensity: 0 });
  const ringGroupA = new THREE.Group(), ringGroupB = new THREE.Group();
  const ringA = new THREE.Mesh(new THREE.TorusGeometry(13.2, 0.07, 8, 160), ringMatA);
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(15.6, 0.05, 8, 160), ringMatA);
  ringGroupA.add(ringA); ringGroupB.add(ringB);
  ringGroupA.rotation.x = 0.42; ringGroupB.rotation.x = -0.3; ringGroupB.rotation.z = 0.2;
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const dashesA = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.06, 0.12), dashMat, 40);
  const dashesB = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.05, 0.1), dashMat, 32);
  {
    const d = new THREE.Object3D(), c = new THREE.Color();
    const fill = (mesh, R, n) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        d.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
        d.rotation.set(0, 0, a + Math.PI / 2);
        d.scale.setScalar(i % 5 === 0 ? 1.4 : 0.7);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        mesh.setColorAt(i, i % 6 === 0 ? c.setRGB(2.4, 1.7, 0.7) : c.setRGB(0.5, 1.9, 2.2));
      }
      mesh.instanceColor.needsUpdate = true;
    };
    fill(dashesA, 13.2, 40); fill(dashesB, 15.6, 32);
  }
  ringGroupA.add(dashesA); ringGroupB.add(dashesB);
  scene.add(ringGroupA, ringGroupB);

  /* ---------- THE ISLAND ---------- */
  const island = new THREE.Group();
  island.position.y = -4.3;
  scene.add(island);

  const groundMap = makeTex(1024, (ctx, S) => {
    ctx.fillStyle = '#10142a'; ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) {
      const x = rng() * S, y = rng() * S, v = 18 + rng() * 30;
      ctx.fillStyle = `rgba(${v},${v + 8},${v + 26},${0.25 + rng() * 0.4})`;
      ctx.fillRect(x, y, 1.5, 1.5);
    }
    const pool = (wx, wz, r, col) => {
      const px = (wx / 15.2 + 0.5) * S, py = (wz / 15.2 + 0.5) * S;
      const g = ctx.createRadialGradient(px, py, 0, px, py, r * S / 15.2);
      g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    };
    for (let i = 0; i < 26; i++) pool((rng() * 2 - 1) * 6.5, (rng() * 2 - 1) * 6.5, 0.8 + rng() * 1.6, 'rgba(30,80,74,0.20)');
    pool(0, 0, 2.4, 'rgba(2,3,8,0.85)');
    pool(2.9, 1.4, 1.6, 'rgba(4,4,12,0.7)');
    pool(-3.6, 3.1, 1.3, 'rgba(4,4,12,0.6)');
    pool(-1.2, -3.8, 1.2, 'rgba(4,4,12,0.6)');
  }, { flipY: false });
  const groundEmissive = makeTex(512, (ctx, S) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = '#3fe8ff'; ctx.shadowColor = '#3fe8ff'; ctx.shadowBlur = 5; ctx.lineWidth = 1.4;
    for (let i = 0; i < 14; i++) {
      let a = (i / 14) * Math.PI * 2 + rng() * 0.4;
      let x = S / 2, y = S / 2;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let s = 0; s < 22; s++) {
        a += (rng() - 0.5) * 0.9;
        x += Math.cos(a) * 9; y += Math.sin(a) * 9;
        ctx.lineTo(x, y);
      }
      ctx.globalAlpha = 0.5 + rng() * 0.5; ctx.stroke();
    }
  }, { flipY: false });
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundMap, emissiveMap: groundEmissive, emissive: 0x66f6ff, emissiveIntensity: 0.15,
    roughness: 0.88, metalness: 0, envMapIntensity: 0.3, vertexColors: true,
  });
  {
    const RINGS = 44, SECT = 96, R = 7.6;
    const pos = [0, groundH(0, 0), 0], uv = [0.5, 0.5], col = [], idx = [];
    const cc = new THREE.Color();
    const pushCol = (x, z) => {
      const moss = fbm(x * 0.8 + 9, z * 0.8 + 3);
      cc.setRGB(0.75 + moss * 0.4, 0.8 + moss * 0.55, 0.9 + moss * 0.3);
      const gd = Math.hypot(x - 2.9, z - 1.4);
      if (gd < 2) { const k = (1 - gd / 2) * 0.35; cc.r += k * 0.8; cc.b += k; }
      col.push(cc.r, cc.g, cc.b);
    };
    pushCol(0, 0);
    for (let i = 1; i <= RINGS; i++) {
      const r = (i / RINGS) * R;
      for (let j = 0; j < SECT; j++) {
        const a = (j / SECT) * Math.PI * 2;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        pos.push(x, groundH(x, z), z);
        uv.push(x / 15.2 + 0.5, z / 15.2 + 0.5);
        pushCol(x, z);
      }
    }
    const at = (i, j) => 1 + (i - 1) * SECT + (j % SECT);
    for (let j = 0; j < SECT; j++) idx.push(0, at(1, j + 1), at(1, j));
    for (let i = 1; i < RINGS; i++) for (let j = 0; j < SECT; j++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      idx.push(a, d, b, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    island.add(new THREE.Mesh(g, groundMat));
  }
  /* rocky underside */
  {
    const prof = [[7.55, -0.9], [6.8, -1.5], [4.5, -2.4], [2, -3.3], [0.05, -4.0]]
      .map(p => new THREE.Vector2(p[0], p[1]));
    const g = new THREE.LatheGeometry(prof, 64);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1 + (fbm(Math.atan2(z, x) * 3 + 5, y * 1.5) - 0.5) * 0.35;
      p.setXYZ(i, x * n, y, z * n);
    }
    g.computeVertexNormals();
    island.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x141a2c, roughness: 0.95, envMapIntensity: 0.2 })));
  }

  /* ---------- THE HERO TREE ---------- */
  const tree = new THREE.Group();
  tree.position.y = -4.3;
  scene.add(tree);

  const barkMap = makeTex(512, (ctx, S) => {
    ctx.fillStyle = '#171430'; ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 260; i++) {
      const x = rng() * S, w = 1 + rng() * 4, v = 14 + rng() * 34;
      ctx.strokeStyle = `rgba(${v},${v + 4},${v + 30},0.5)`; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x, 0);
      let xx = x;
      for (let y = 0; y <= S; y += 32) { xx += (rng() - 0.5) * 14; ctx.lineTo(xx, y); }
      ctx.stroke();
    }
  }, { repeat: true });
  const barkGlow = makeTex(512, (ctx, S) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = '#46e6ff'; ctx.shadowColor = '#46e6ff'; ctx.shadowBlur = 6; ctx.lineWidth = 1.6;
    for (let i = 0; i < 26; i++) {
      let x = rng() * S;
      ctx.beginPath(); ctx.moveTo(x, S);
      for (let y = S; y >= 0; y -= 24) { x += (rng() - 0.5) * 22; ctx.lineTo(x, y); }
      ctx.globalAlpha = 0.35 + rng() * 0.6; ctx.stroke();
    }
  }, { repeat: true });
  const barkMat = new THREE.MeshStandardMaterial({
    map: barkMap, emissiveMap: barkGlow, emissive: 0x46e6ff, emissiveIntensity: 1.1,
    roughness: 0.65, metalness: 0.05, envMapIntensity: 0.35,
  });

  const trunkPts = [
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.18, 1.6, 0.12),
    new THREE.Vector3(-0.14, 3.2, 0.2), new THREE.Vector3(0.22, 4.6, -0.12),
    new THREE.Vector3(0, 5.4, 0),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  const barkParts = [tube(trunkPts, 0.62, 0.22, 26, 12, 4.4, 0.25, 1)];
  const podSpots = [];   // {p, s, hue}
  const tendrilAnchors = [];

  for (let w = 0; w < 3; w++) {
    const n = 5 + (w === 2 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const frac = 0.42 + w * 0.2 + rng() * 0.12;
      const base = trunkCurve.getPointAt(Math.min(frac, 0.97));
      const a = (i / n) * Math.PI * 2 + w * 0.8 + rng() * 0.5;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const len = 1.5 + rng() * 1.1, rise = 1.2 + rng() * 1.5;
      const end = base.clone().addScaledVector(dir, len).add(new THREE.Vector3(0, rise, 0));
      const pts = [
        base.clone(),
        base.clone().addScaledVector(dir, len * 0.35).add(new THREE.Vector3(0, rise * 0.3, 0)),
        base.clone().addScaledVector(dir, len * 0.75).add(new THREE.Vector3(0, rise * 0.72, 0)),
        end,
      ];
      barkParts.push(tube(pts, 0.13, 0.028, 14, 7, len * 1.2, 0.3, i + w * 9));
      const pods = 3 + Math.floor(rng() * 3);
      for (let k = 0; k < pods; k++) {
        const t = 0.7 + (k / pods) * 0.3;
        const p = new THREE.CatmullRomCurve3(pts).getPointAt(t);
        p.x += (rng() - 0.5) * 0.3; p.y += (rng() - 0.2) * 0.25; p.z += (rng() - 0.5) * 0.3;
        podSpots.push({ p, s: 0.09 + rng() * 0.11, hue: rng() });
      }
      tendrilAnchors.push({ p: end.clone(), len: 0.8 + rng() * 1.4 });
      if (rng() < 0.5) tendrilAnchors.push({ p: end.clone().addScaledVector(dir, -0.4).add(new THREE.Vector3(0, -0.2, 0)), len: 0.6 + rng() * 1.0 });
    }
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    barkParts.push(tube([
      d.clone().multiplyScalar(0.2).setY(0.35),
      d.clone().multiplyScalar(0.8).setY(0.08),
      d.clone().multiplyScalar(1.6).setY(-0.2),
    ], 0.26, 0.05, 10, 7, 1.6, 0.3, 40 + i));
  }
  tree.add(new THREE.Mesh(mergeGeometries(barkParts), barkMat));

  /* crown helix pods */
  for (let i = 0; i < 26; i++) {
    const t = i / 26, a = t * Math.PI * 5;
    const r = 0.35 + 0.55 * Math.sin(t * Math.PI);
    podSpots.push({
      p: new THREE.Vector3(Math.cos(a) * r, 5.6 + t * 2.5, Math.sin(a) * r),
      s: 0.14 + rng() * 0.1, hue: rng(),
    });
  }
  const podMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pods = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), podMat, podSpots.length);
  {
    const d = new THREE.Object3D(), c = new THREE.Color();
    podSpots.forEach((o, i) => {
      d.position.copy(o.p);
      d.scale.set(o.s, o.s * 1.35, o.s);
      d.rotation.set(rng() * 0.6, rng() * Math.PI, rng() * 0.6);
      d.updateMatrix();
      pods.setMatrixAt(i, d.matrix);
      if (o.hue < 0.45) c.setRGB(0.35, 2.1, 2.0);
      else if (o.hue < 0.8) c.setRGB(0.4, 1.7, 2.6);
      else c.setRGB(1.4, 0.8, 2.4);
      pods.setColorAt(i, c.multiplyScalar(0.75 + rng() * 0.5));
    });
    pods.instanceColor.needsUpdate = true;
  }
  tree.add(pods);

  /* crown petal fins */
  {
    const parts = [];
    for (let i = 0; i < 10; i++) {
      const g = new THREE.PlaneGeometry(1.1, 2.0, 4, 8);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k) + 1.0, v = y / 2.0;
        p.setX(k, p.getX(k) * (0.12 + Math.pow(Math.sin(v * Math.PI), 0.7)));
        p.setY(k, y);
        p.setZ(k, Math.sin(v * Math.PI) * 0.4);
      }
      g.computeVertexNormals();
      const a = (i / 10) * Math.PI * 2;
      const m = new THREE.Matrix4()
        .makeRotationY(a)
        .multiply(new THREE.Matrix4().makeRotationX(-0.55))
        .setPosition(Math.cos(a) * 1.05, 5.9, Math.sin(a) * 1.05);
      g.applyMatrix4(m);
      parts.push(g);
    }
    const petalMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
      uniforms: { uTime: timeU },
      vertexShader: VERT_BASIC,
      fragmentShader: `
        uniform float uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main(){
          float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5);
          float shim = 0.7 + 0.3 * sin(uTime * 0.8 + vP.x * 2.0 + vP.z * 2.0);
          vec3 c = mix(vec3(1.0, 0.55, 2.0), vec3(0.4, 1.6, 2.0), vUv.y);
          float a = sin(vUv.y * 3.14159) * (0.16 + fr * 0.3) * shim;
          gl_FragColor = vec4(c, a);
        }`,
    });
    const mesh = new THREE.Mesh(mergeGeometries(parts), petalMat);
    mesh.renderOrder = 10; mesh.frustumCulled = false;
    tree.add(mesh);
  }

  /* hanging luminous tendrils */
  {
    const parts = tendrilAnchors.map((o, i) => tube([
      o.p,
      o.p.clone().add(new THREE.Vector3(0.04, -o.len * 0.5, 0.03)),
      o.p.clone().add(new THREE.Vector3(0.1, -o.len, 0.06)),
    ], 0.018, 0.006, 12, 5, 1, 0, i));
    const tendrilMat = new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: false, side: THREE.DoubleSide,
      uniforms: { uTime: timeU },
      vertexShader: `
        uniform float uTime; varying vec2 vUv;
        void main(){
          vUv = uv;
          vec3 p = position;
          float ph = p.x * 2.1 + p.z * 1.7;
          p.x += sin(uTime * 1.2 + ph) * 0.12 * uv.y;
          p.z += cos(uTime * 0.9 + ph * 1.3) * 0.09 * uv.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform float uTime; varying vec2 vUv;
        void main(){
          vec3 c = mix(vec3(0.4, 1.8, 2.1), vec3(1.1, 0.6, 2.2), vUv.y);
          float pulse = 0.7 + 0.3 * sin(uTime * 1.5 + vUv.y * 6.0);
          gl_FragColor = vec4(c, pow(1.0 - vUv.y, 1.4) * 0.65 * pulse);
        }`,
    });
    const mesh = new THREE.Mesh(mergeGeometries(parts), tendrilMat);
    mesh.renderOrder = 10; mesh.frustumCulled = false;
    tree.add(mesh);
  }

  /* halo sprite texture */
  const haloTex = makeTex(128, (ctx, S) => {
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  });
  const makeHalo = (color, scale) => {
    const m = new THREE.SpriteMaterial({ map: haloTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false });
    const s = new THREE.Sprite(m);
    s.scale.set(scale, scale, 1);
    s.renderOrder = 10;
    return s;
  };

  /* energy core in the crown */
  const coreHalo = makeHalo(new THREE.Color(0.5, 1.6, 1.9), 2);
  coreHalo.position.set(0, 6.7, 0);
  tree.add(coreHalo);
  const coreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 3.2, 3.6) }));
  coreOrb.position.copy(coreHalo.position);
  tree.add(coreOrb);
  const wisps = [];
  for (let i = 0; i < 3; i++) {
    const w = makeHalo(new THREE.Color(1.2, 2.4, 2.6), 0.4);
    w.userData = { ph: i * 2.1, r: 0.55 + i * 0.2, sp: 0.6 + i * 0.25 };
    tree.add(w); wisps.push(w);
  }
  /* discovery spark */
  const spark = makeHalo(new THREE.Color(1.6, 2.6, 3.0), 1);
  spark.position.set(0, 6.7, 0);
  tree.add(spark);

  /* ---------- MUSHROOMS ---------- */
  const capMap = makeTex(256, (ctx, S) => {
    ctx.fillStyle = '#2a1440'; ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 90; i++) {
      const x = rng() * S, y = rng() * S, r = 2 + rng() * 8;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(140,90,200,0.8)'); g.addColorStop(1, 'rgba(140,90,200,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  }, { repeat: true });
  const capGlow = makeTex(256, (ctx, S) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 60; i++) {
      const x = rng() * S, y = rng() * S, r = 1.5 + rng() * 5;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(200,140,255,1)'); g.addColorStop(1, 'rgba(200,140,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
  }, { repeat: true });

  const stemGeo = tube([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.04, 0.4, 0.02),
    new THREE.Vector3(-0.03, 0.75, 0.05), new THREE.Vector3(0.02, 1.0, 0),
  ], 0.09, 0.05, 10, 7, 1.4, 0.2, 3);
  const capGeo = new THREE.LatheGeometry([
    [0.02, 0], [0.42, 0.06], [0.5, 0.16], [0.38, 0.34], [0.12, 0.44], [0.02, 0.46],
  ].map(p => new THREE.Vector2(p[0], p[1])), 20);
  capGeo.translate(0, 0.95, 0);
  const gillGeo = new THREE.CircleGeometry(0.44, 20);
  gillGeo.rotateX(Math.PI / 2);
  gillGeo.translate(0, 1.0, 0);

  const mushSpots = [];
  const addCluster = (cx, cz, n, s0, s1, hue) => {
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2, r = i === 0 ? 0 : 0.4 + rng() * 1.1;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      mushSpots.push({ x, y: groundH(x, z), z, s: i === 0 ? s1 : lerp(s0, s1 * 0.7, rng()), hue, ph: rng() * 9 });
    }
  };
  addCluster(2.9, 1.4, 8, 0.3, 1.6, 0);     // hero grotto (camera flies under the giant cap)
  addCluster(-3.6, 3.1, 6, 0.25, 0.85, 1);
  addCluster(-1.2, -3.8, 5, 0.2, 0.7, 2);
  addCluster(4.6, -1.9, 4, 0.2, 0.55, 1);

  /* path clearance for scattered flora */
  const pathSamples = [];
  { const v = new THREE.Vector3(); for (let i = 0; i <= 160; i++) { INTERIOR_CURVE.getPoint(i / 160, v); pathSamples.push(v.clone()); } }
  const clearOfPath = (x, y, z, r) => {
    for (const p of pathSamples) {
      const dx = p.x - x, dy = p.y - y, dz = p.z - z;
      if (dx * dx + dy * dy * 0.5 + dz * dz < r * r) return false;
    }
    return true;
  };
  let tries = 0;
  while (mushSpots.length < 40 && tries++ < 300) {
    const a = rng() * Math.PI * 2, r = 1.6 + rng() * 5.0;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, y = groundH(x, z);
    if (clearOfPath(x, y - 4.3 + 0.5, z, 0.9)) mushSpots.push({ x, y, z, s: 0.15 + rng() * 0.35, hue: Math.floor(rng() * 3), ph: rng() * 9 });
  }
  /* mushrooms on floating islets */
  const islets = [
    { p: new THREE.Vector3(-2.2, -0.55, -1.6), r: 0.7 },
    { p: new THREE.Vector3(3.8, 1.8, -2.8), r: 0.6 },
    { p: new THREE.Vector3(-4.2, 2.6, 2.2), r: 0.55 },
    { p: new THREE.Vector3(1.2, 3.6, 3.4), r: 0.45 },
  ];
  islets.forEach((o, i) => {
    if (i > 0) mushSpots.push({ x: o.p.x + 0.1, y: o.p.y + o.r * 0.5 + 4.3, z: o.p.z, s: 0.22, hue: i % 3, ph: rng() * 9, world: true });
  });

  const stemMat = new THREE.MeshStandardMaterial({ color: 0x2b2440, roughness: 0.8, emissive: 0x40306a, emissiveIntensity: 0.25 });
  const capMat = new THREE.MeshStandardMaterial({ map: capMap, emissiveMap: capGlow, emissive: 0xa55bff, emissiveIntensity: 0.5, roughness: 0.5, envMapIntensity: 0.4 });
  const gillMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const stems = new THREE.InstancedMesh(stemGeo, stemMat, mushSpots.length);
  const caps = new THREE.InstancedMesh(capGeo, capMat, mushSpots.length);
  const gills = new THREE.InstancedMesh(gillGeo, gillMat, mushSpots.length);
  const gillBase = [];
  {
    const d = new THREE.Object3D(), c = new THREE.Color();
    mushSpots.forEach((o, i) => {
      const parentY = o.world ? 0 : -4.3;
      d.position.set(o.x, o.y + parentY, o.z);
      d.rotation.set(0, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
      d.scale.set(o.s, o.s * (0.9 + rng() * 0.3), o.s);
      d.updateMatrix();
      stems.setMatrixAt(i, d.matrix);
      caps.setMatrixAt(i, d.matrix);
      gills.setMatrixAt(i, d.matrix);
      if (o.hue === 0) c.setRGB(2.2, 0.6, 2.4);
      else if (o.hue === 1) c.setRGB(0.5, 2.2, 2.4);
      else c.setRGB(1.5, 0.7, 2.6);
      gillBase.push({ c: c.clone(), ph: o.ph });
      gills.setColorAt(i, c);
    });
    gills.instanceColor.needsUpdate = true;
  }
  scene.add(stems, caps, gills);

  /* ---------- spiral ferns (instanced, GPU sway) ---------- */
  const fernMap = makeTex(64, (ctx, S) => {
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, '#4ffbe4'); g.addColorStop(0.4, '#134b46'); g.addColorStop(1, '#0a1626');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  });
  const fernGlow = makeTex(64, (ctx, S) => {
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, '#3cfade'); g.addColorStop(0.5, '#0a3a34'); g.addColorStop(1, '#000000');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  });
  const fernGeo = new THREE.PlaneGeometry(0.18, 1.15, 1, 6);
  {
    const p = fernGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) + 0.575, v = y / 1.15;
      p.setX(i, p.getX(i) * (1 - v * 0.75));
      p.setY(i, y);
      p.setZ(i, Math.pow(v, 2) * 0.35);
    }
    fernGeo.computeVertexNormals();
  }
  const fernMat = new THREE.MeshStandardMaterial({
    map: fernMap, emissiveMap: fernGlow, emissive: 0x2fe8d0, emissiveIntensity: 0.8,
    side: THREE.DoubleSide, roughness: 0.7,
  });
  fernMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeU;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        float swPh = instanceMatrix[3][0] * 1.7 + instanceMatrix[3][2] * 2.3;
        float swA = pow(max(uv.y, 0.0), 1.6);
        transformed.x += sin(uTime * 1.35 + swPh) * 0.09 * swA;
        transformed.z += cos(uTime * 1.1 + swPh * 1.3) * 0.06 * swA;
      #endif`);
  };
  const fernSpots = [];
  tries = 0;
  while (fernSpots.length < 88 && tries++ < 900) {
    const a = rng() * Math.PI * 2, r = 1.2 + rng() * 5.6;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, y = groundH(x, z);
    if (clearOfPath(x, y - 4.3 + 0.5, z, 0.85)) fernSpots.push({ x, y: y - 4.3, z, s: 0.5 + rng() * 0.9 });
  }
  islets.forEach(o => {
    for (let i = 0; i < 2; i++) fernSpots.push({ x: o.p.x + (rng() - 0.5) * 0.4, y: o.p.y + o.r * 0.5, z: o.p.z + (rng() - 0.5) * 0.4, s: 0.3 + rng() * 0.3 });
  });
  const ferns = new THREE.InstancedMesh(fernGeo, fernMat, fernSpots.length);
  {
    const d = new THREE.Object3D();
    fernSpots.forEach((o, i) => {
      d.position.set(o.x, o.y, o.z);
      d.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
      d.scale.setScalar(o.s);
      d.updateMatrix();
      ferns.setMatrixAt(i, d.matrix);
    });
  }
  scene.add(ferns);

  /* ---------- orb lilies ---------- */
  const orbSpots = [];
  tries = 0;
  while (orbSpots.length < 26 && tries++ < 400) {
    const a = rng() * Math.PI * 2, r = 1.4 + rng() * 5.2;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, y = groundH(x, z) - 4.3;
    if (clearOfPath(x, y + 0.5, z, 0.6)) orbSpots.push({ x, y, z, h: 0.4 + rng() * 0.5, ph: rng() * 9, gold: rng() < 0.3 });
  }
  {
    const stemsParts = orbSpots.map(o => tube([
      new THREE.Vector3(o.x, o.y, o.z),
      new THREE.Vector3(o.x + 0.1, o.y + o.h * 0.5, o.z + 0.05),
      new THREE.Vector3(o.x + 0.05, o.y + o.h, o.z + 0.12),
    ], 0.02, 0.012, 8, 5, 1));
    scene.add(new THREE.Mesh(mergeGeometries(stemsParts), stemMat));
  }
  const orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const orbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 10, 8), orbMat, orbSpots.length);
  {
    const c = new THREE.Color();
    orbSpots.forEach((o, i) => orbs.setColorAt(i, o.gold ? c.setRGB(2.4, 1.7, 0.7) : c.setRGB(0.5, 2.2, 1.9)));
    orbs.instanceColor.needsUpdate = true;
  }
  scene.add(orbs);

  /* ---------- rocks & islets ---------- */
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x232b42, roughness: 0.95, flatShading: true, envMapIntensity: 0.2 });
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), rockMat, 55);
  {
    const d = new THREE.Object3D();
    for (let i = 0; i < 55; i++) {
      const a = rng() * Math.PI * 2, r = 0.9 + rng() * 6.2;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      d.position.set(x, groundH(x, z) - 0.04, z);
      d.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      d.scale.setScalar(0.08 + rng() * 0.3);
      d.updateMatrix();
      rocks.setMatrixAt(i, d.matrix);
    }
  }
  island.add(rocks);
  const mossMat = new THREE.MeshStandardMaterial({ color: 0x14332e, emissive: 0x1f8a74, emissiveIntensity: 0.4, roughness: 0.9 });
  islets.forEach(o => {
    const g = new THREE.IcosahedronGeometry(o.r, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1 + (fbm(x * 2 + o.p.x, z * 2 + y) - 0.5) * 0.5;
      p.setXYZ(i, x * n, y * n * 0.7, z * n);
    }
    g.computeVertexNormals();
    const rock = new THREE.Mesh(g, rockMat);
    rock.position.copy(o.p);
    scene.add(rock);
    const moss = new THREE.Mesh(new THREE.CircleGeometry(o.r * 0.55, 16), mossMat);
    moss.rotation.x = -Math.PI / 2;
    moss.position.set(o.p.x, o.p.y + o.r * 0.52, o.p.z);
    scene.add(moss);
  });

  /* ---------- crystals ---------- */
  const crystalGeo = mergeGeometries([
    new THREE.CylinderGeometry(0, 0.22, 0.65, 6, 1).translate(0, 0.325, 0),
    new THREE.CylinderGeometry(0.22, 0, 0.35, 6, 1).translate(0, -0.175, 0),
  ]);
  const cyanCrystalMat = new THREE.MeshStandardMaterial({ color: 0x0a2530, emissive: 0x3fe8ff, emissiveIntensity: 1.6, roughness: 0.2, metalness: 0.3, envMapIntensity: 1.5 });
  const smallCrystals = new THREE.InstancedMesh(crystalGeo, cyanCrystalMat, 8);
  {
    const d = new THREE.Object3D();
    const clusters = [[-4.9, -0.6], [1.8, -4.6]];
    for (let i = 0; i < 8; i++) {
      const cl = clusters[i % 2];
      const x = cl[0] + (rng() - 0.5) * 0.9, z = cl[1] + (rng() - 0.5) * 0.9;
      d.position.set(x, groundH(x, z), z);
      d.rotation.set((rng() - 0.5) * 0.6, rng() * 3, (rng() - 0.5) * 0.6);
      d.scale.setScalar(0.25 + rng() * 0.35);
      d.updateMatrix();
      smallCrystals.setMatrixAt(i, d.matrix);
    }
  }
  island.add(smallCrystals);

  const goldCrystalMat = new THREE.MeshPhysicalMaterial({ color: 0x241505, emissive: 0xffb050, emissiveIntensity: 2.0, roughness: 0.18, metalness: 0.3, envMapIntensity: 2.2, clearcoat: 0.8 });
  const heroCrystal = new THREE.Group();
  const hc = new THREE.Mesh(crystalGeo, goldCrystalMat);
  hc.scale.setScalar(1.5);
  const hcCore = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 1.9, 0.8) }));
  const hcHalo = makeHalo(new THREE.Color(2.2, 1.5, 0.6), 1.6);
  heroCrystal.add(hc, hcCore, hcHalo);
  heroCrystal.position.set(-2.2, 1.15, -1.6);
  scene.add(heroCrystal);

  /* ---------- floating jellyfish creatures ---------- */
  const bellGeo = new THREE.LatheGeometry([
    [0.02, 0.42], [0.2, 0.4], [0.36, 0.3], [0.45, 0.14], [0.42, 0.02], [0.34, 0],
  ].map(p => new THREE.Vector2(p[0], p[1])), 20);
  const tentGeo = (() => {
    const parts = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2, r = 0.24;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      parts.push(tube([
        new THREE.Vector3(x, 0.05, z),
        new THREE.Vector3(x * 1.15, -0.7, z * 1.15),
        new THREE.Vector3(x * 1.05, -1.5 - (i % 2) * 0.4, z * 1.05),
      ], 0.014, 0.004, 14, 4, 1));
    }
    return mergeGeometries(parts);
  })();
  const jellies = [];
  for (let i = 0; i < 7; i++) {
    const phase = rng() * 20;
    const bellMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
      uniforms: { uTime: timeU, uPhase: { value: phase } },
      vertexShader: VERT_BASIC,
      fragmentShader: `
        uniform float uTime, uPhase;
        varying vec3 vN; varying vec3 vV; varying vec2 vUv;
        void main(){
          float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
          float pulse = 0.6 + 0.4 * sin(uTime * 1.1 + uPhase);
          float inner = smoothstep(0.15, 0.9, vUv.y) * pulse;
          vec3 c = mix(vec3(0.35, 1.6, 1.9), vec3(1.1, 0.55, 2.0), vUv.y);
          gl_FragColor = vec4(c * 1.4, fr * 0.7 + inner * 0.35);
        }`,
    });
    const tentMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
      uniforms: { uTime: timeU, uPhase: { value: phase } },
      vertexShader: `
        uniform float uTime, uPhase; varying vec2 vUv;
        void main(){
          vUv = uv;
          vec3 p = position;
          p.x += sin(uTime * 1.4 + p.y * 3.0 + uPhase) * 0.14 * uv.y;
          p.z += cos(uTime * 1.1 + p.y * 2.4 + uPhase * 1.3) * 0.11 * uv.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `
        uniform float uTime, uPhase; varying vec2 vUv;
        void main(){
          vec3 c = mix(vec3(0.5, 1.7, 2.0), vec3(1.2, 0.6, 2.2), vUv.y);
          float tw = 0.7 + 0.3 * sin(uTime * 2.0 + vUv.y * 8.0 + uPhase);
          gl_FragColor = vec4(c, pow(1.0 - vUv.y, 1.2) * 0.55 * tw);
        }`,
    });
    const g = new THREE.Group();
    const bell = new THREE.Mesh(bellGeo, bellMat);
    const tent = new THREE.Mesh(tentGeo, tentMat);
    bell.renderOrder = 10; tent.renderOrder = 10;
    bell.frustumCulled = false; tent.frustumCulled = false;
    g.add(bell, tent);
    g.userData = {
      r: 4.4 + rng() * 1.2, y0: 1.6 + rng() * 2.6,
      sp: 0.05 + rng() * 0.07, ph: phase, bob: 0.3 + rng() * 0.4, s: 0.7 + rng() * 0.6,
    };
    g.scale.setScalar(g.userData.s);
    scene.add(g);
    jellies.push(g);
  }

  /* ---------- interior particles ---------- */
  const spores = makePoints(850, (i, v, c) => {
    let x, y, z;
    do {
      const r = Math.cbrt(rng()) * 8.6, th = rng() * Math.PI * 2, ph = Math.acos(rng() * 2 - 1);
      x = r * Math.sin(ph) * Math.cos(th); y = r * Math.cos(ph); z = r * Math.sin(ph) * Math.sin(th);
    } while (y < -3.4 && Math.hypot(x, z) < 7.5);
    v.set(x, y, z);
    const k = rng();
    if (k < 0.5) c.setRGB(0.35, 1.1, 1.2); else if (k < 0.8) c.setRGB(0.3, 1.2, 0.95); else c.setRGB(0.8, 0.5, 1.3);
    c.multiplyScalar(0.35 + rng() * 0.7);
    return { speed: 0.1 + rng() * 0.2, phase: rng() * 20, amp: 0.35, tw: 0.2 + rng() * 0.8, size: 0.025 + rng() * 0.045 };
  }, 1);
  scene.add(spores);

  const attractors = [
    { p: new THREE.Vector3(0, 1.2, 0), r: 2.8, w: 0.55 },
    { p: new THREE.Vector3(2.9, -2.6, 1.4), r: 1.5, w: 0.25 },
    { p: new THREE.Vector3(-2.2, 1.15, -1.6), r: 1.2, w: 0.2 },
  ];
  const fireflies = makePoints(480, (i, v, c) => {
    let a = attractors[0], k = rng();
    if (k > a.w) a = k > a.w + attractors[1].w ? attractors[2] : attractors[1];
    const th = rng() * Math.PI * 2, ph = Math.acos(rng() * 2 - 1), r = 0.4 + rng() * a.r;
    v.set(a.p.x + r * Math.sin(ph) * Math.cos(th), a.p.y + r * Math.cos(ph) * 0.7, a.p.z + r * Math.sin(ph) * Math.sin(th));
    const g = rng();
    if (g < 0.35) c.setRGB(2.4, 1.8, 0.7); else if (g < 0.7) c.setRGB(0.6, 2.4, 2.2); else c.setRGB(0.5, 2.0, 2.8);
    c.multiplyScalar(0.6 + rng() * 0.8);
    return { speed: 0.5 + rng() * 0.9, phase: rng() * 20, amp: 0.3 + rng() * 0.6, tw: 1.5 + rng() * 3, size: 0.02 + rng() * 0.025 };
  }, 1);
  scene.add(fireflies);

  /* ---------- volumetric light beams ---------- */
  const beamMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
    uniforms: { uTime: timeU, uIntensity: { value: 0 } },
    vertexShader: VERT_BASIC,
    fragmentShader: GLSL_NOISE + `
      uniform float uTime, uIntensity;
      varying vec3 vN; varying vec3 vV; varying vec2 vUv;
      void main(){
        float face = pow(max(dot(normalize(vN), normalize(vV)), 0.0), 1.6);
        float vert = smoothstep(0.0, 0.25, vUv.y) * pow(vUv.y, 1.2);
        float streaks = 0.55 + 0.45 * noise3(vec3(vUv.x * 6.0, vUv.y * 2.0 - uTime * 0.05, uTime * 0.06));
        vec3 c = mix(vec3(0.2, 0.9, 1.1), vec3(0.35, 1.3, 1.5), vUv.y);
        gl_FragColor = vec4(c, face * vert * streaks * uIntensity);
      }`,
  });
  {
    const parts = [];
    for (let i = 0; i < 4; i++) {
      const a = 0.4 + i * 1.55;
      const g = new THREE.CylinderGeometry(0.22, 1.15, 6.8, 18, 1, true);
      const tangent = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
      const q = new THREE.Quaternion().setFromAxisAngle(tangent, 0.12);
      const m = new THREE.Matrix4().makeRotationFromQuaternion(q)
        .setPosition(Math.cos(a) * 2.1, -0.1, Math.sin(a) * 2.1);
      g.applyMatrix4(m);
      parts.push(g);
    }
    const beams = new THREE.Mesh(mergeGeometries(parts), beamMat);
    beams.renderOrder = 10; beams.frustumCulled = false;
    scene.add(beams);
  }

  /* energy circles at the trunk base */
  const circleMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 1.8, 2.1), blending: THREE.AdditiveBlending, depthWrite: false, transparent: false, opacity: 0.4, side: THREE.DoubleSide });
  [1.3, 2.2].forEach(r => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.02, 6, 72), circleMat);
    m.rotation.x = Math.PI / 2;
    m.position.y = groundH(0, 0) + 0.06;
    m.renderOrder = 10;
    island.add(m);
  });

  /* ---------- finale shockwave + crossing rings ---------- */
  const shockMat = new THREE.ShaderMaterial({
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: false, side: THREE.DoubleSide,
    uniforms: { uAlpha: { value: 0 }, uGold: { value: 0.4 } },
    vertexShader: VERT_BASIC,
    fragmentShader: `
      uniform float uAlpha, uGold;
      varying vec3 vN; varying vec3 vV;
      void main(){
        float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
        vec3 c = mix(vec3(0.5, 1.8, 2.2), vec3(2.4, 1.8, 0.9), uGold);
        gl_FragColor = vec4(c * (fr * 2.0 + 0.2), fr * uAlpha);
      }`,
  });
  const shock = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), shockMat);
  shock.renderOrder = 10; shock.visible = false; shock.frustumCulled = false;
  scene.add(shock);

  const ringDecalMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 2.4, 2.8), blending: THREE.AdditiveBlending, depthWrite: false, transparent: false, opacity: 0 });
  const ringDecalGeo = new THREE.TorusGeometry(1, 0.03, 8, 48);
  const entryRing = new THREE.Mesh(ringDecalGeo, ringDecalMat.clone());
  entryRing.position.copy(ENTRY_DIR_LOCAL()).multiplyScalar(10.05);
  entryRing.lookAt(0, 0, 0);
  const exitRing = new THREE.Mesh(ringDecalGeo, ringDecalMat.clone());
  exitRing.position.copy(new THREE.Vector3(0.35, 0.25, 1).normalize()).multiplyScalar(10.05);
  exitRing.lookAt(0, 0, 0);
  entryRing.renderOrder = 10; exitRing.renderOrder = 10;
  entryRing.visible = false; exitRing.visible = false;
  scene.add(entryRing, exitRing);
  function ENTRY_DIR_LOCAL() { return new THREE.Vector3(0.15, 0.12, -1).normalize(); }

  /* ---------- lights ---------- */
  const key = new THREE.DirectionalLight(0x7fd8ff, 0); key.position.set(18, 26, 10);
  const rim = new THREE.DirectionalLight(0x7a5cff, 0); rim.position.set(-22, 8, -18);
  const goldKick = new THREE.DirectionalLight(0xffd9a0, 0); goldKick.position.set(6, -14, 22);
  const hemi = new THREE.HemisphereLight(0x1b2a4a, 0x050308, 0.25);
  const coreLight = new THREE.PointLight(0x59f6ff, 0.25, 20, 2); coreLight.position.set(0, 2.3, 0);
  const grottoLight = new THREE.PointLight(0xc86bff, 0.2, 10, 2); grottoLight.position.set(2.9, -2.5, 1.4);
  const crystalLight = new THREE.PointLight(0xffc46b, 0.3, 9, 2); crystalLight.position.copy(heroCrystal.position);
  scene.add(key, rim, goldKick, hemi, coreLight, grottoLight, crystalLight);

  /* ---------- per-frame update ---------- */
  const _dummy = new THREE.Object3D();
  const _c = new THREE.Color();
  const _next = new THREE.Vector3();

  function update(wt, s, projScale) {
    timeU.value = wt;

    stars.material.uniforms.uProj.value = projScale;
    dust.material.uniforms.uProj.value = projScale;
    spores.material.uniforms.uProj.value = projScale;
    fireflies.material.uniforms.uProj.value = projScale;

    scene.fog.color.copy(s.fogColor);
    scene.fog.density = s.fogDensity;

    key.intensity = s.lights.key;
    rim.intensity = s.lights.rim;
    goldKick.intensity = s.lights.gold;
    hemi.intensity = s.lights.hemi;
    coreLight.intensity = s.lights.core;
    grottoLight.intensity = s.lights.grotto;
    crystalLight.intensity = s.lights.crystal;

    glass.visible = s.glassVisible;
    glassMat.envMapIntensity = s.glassEnv;
    domeMat.uniforms.uAlpha.value = s.domeAlpha;
    beamMat.uniforms.uIntensity.value = s.beamI;

    ringGroupA.rotation.z = wt * 0.04;
    ringGroupB.rotation.z = -wt * 0.03;
    ringGroupA.rotation.y = wt * 0.01;
    ringGroupB.rotation.y = -wt * 0.008;
    dashMat.color.setScalar(s.ringGlow);
    tickMat.color.setScalar(s.tickGlow);
    ringMatA.emissiveIntensity = s.ringGold * 2;

    groundMat.emissiveIntensity = s.veinGlow;
    circleMat.opacity = 0.15 + s.veinGlow * 0.5;

    spark.scale.setScalar(Math.max(0.0001, s.sparkScale));
    spark.visible = s.sparkScale > 0.001;
    const halo = s.coreHalo * (1 + Math.sin(wt * 1.6) * 0.08);
    coreHalo.scale.set(halo, halo, 1);
    coreOrb.scale.setScalar(0.8 + Math.sin(wt * 1.6) * 0.15 + s.pulse * 2);
    wisps.forEach(w => {
      const u = w.userData;
      w.position.set(
        Math.cos(wt * u.sp + u.ph) * u.r,
        6.7 + Math.sin(wt * u.sp * 1.4 + u.ph) * 0.35,
        Math.sin(wt * u.sp + u.ph) * u.r);
    });

    /* gill bioluminescence pulse */
    for (let i = 0; i < gillBase.length; i++) {
      const o = gillBase[i];
      const k = 0.7 + 0.4 * Math.sin(wt * 1.3 + o.ph) + s.pulse * 1.5;
      _c.copy(o.c).multiplyScalar(k);
      gills.setColorAt(i, _c);
    }
    gills.instanceColor.needsUpdate = true;
    capMat.emissiveIntensity = 0.4 + 0.15 * Math.sin(wt * 0.9);

    /* orb lilies bob */
    orbSpots.forEach((o, i) => {
      _dummy.position.set(o.x + 0.05, o.y + o.h + 0.05 + Math.sin(wt * 1.2 + o.ph) * 0.04, o.z + 0.12);
      _dummy.scale.setScalar(1 + Math.sin(wt * 2 + o.ph) * 0.15);
      _dummy.rotation.set(0, 0, 0);
      _dummy.updateMatrix();
      orbs.setMatrixAt(i, _dummy.matrix);
    });
    orbs.instanceMatrix.needsUpdate = true;

    /* hero crystal */
    heroCrystal.rotation.y = wt * 0.4;
    heroCrystal.position.y = 1.15 + Math.sin(wt * 0.7) * 0.12;
    crystalLight.position.copy(heroCrystal.position);
    const ch = 1.4 + Math.sin(wt * 1.1) * 0.25 + s.pulse * 2;
    hcHalo.scale.set(ch, ch, 1);

    /* jellyfish drift */
    jellies.forEach(j => {
      const u = j.userData;
      const a = wt * u.sp + u.ph;
      const y = u.y0 + Math.sin(wt * 0.23 + u.ph) * u.bob;
      j.position.set(Math.cos(a) * u.r, y, Math.sin(a) * u.r);
      _next.set(Math.cos(a + 0.1) * u.r, y, Math.sin(a + 0.1) * u.r);
      j.lookAt(_next);
      j.rotateX(Math.PI / 2 * 0.12);
      const sq = 1 + Math.sin(wt * 1.1 + u.ph) * 0.07;
      j.scale.set(u.s * (2 - sq), u.s * sq, u.s * (2 - sq));
    });

    /* finale shockwave & glass-crossing decals */
    shock.visible = s.shockOn;
    if (s.shockOn) {
      shock.scale.setScalar(s.shockScale);
      shockMat.uniforms.uAlpha.value = s.shockAlpha;
    }
    entryRing.visible = s.ring1a > 0.01;
    entryRing.scale.setScalar(s.ring1s);
    entryRing.material.opacity = s.ring1a;
    exitRing.visible = s.ring2a > 0.01;
    exitRing.scale.setScalar(s.ring2s);
    exitRing.material.opacity = s.ring2a;
  }

  function setQuality(level) {
    glass.material = level >= 2 ? glassFallback : glassMat;
  }

  return { scene, update, setQuality };
}
