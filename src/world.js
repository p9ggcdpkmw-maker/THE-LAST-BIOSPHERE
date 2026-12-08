import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/* ============ Noise ============ */
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(1337);
const hash2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y) { let v = 0, a = 0.5, f = 1; for (let i = 0; i < 4; i++) { v += a * vnoise(x * f, y * f); a *= 0.5; f *= 2.03; } return v; }

function groundH(x, z) {
  const r = Math.hypot(x, z) / 7.6;
  let h = fbm(x * 0.35 + 3, z * 0.35 + 7) * 0.85 + fbm(x * 1.2, z * 1.2) * 0.18;
  const fall = 1 - Math.min(1, Math.max(0, (r - 0.8) / 0.22));
  h *= fall * (0.1 + 0.9 * Math.min(1, Math.max(0, (Math.hypot(x, z) - 0.2) / 1.2)));
  h -= Math.pow(Math.max(0, r - 0.82) / 0.18, 2) * 1.2;
  return h;
}

function makeTex(size, draw, { srgb = true, repeat = false, flipY = true } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = flipY; t.anisotropy = 4;
  return t;
}

function tube(points, r0, r1, segs, radial, uvY, wobble = 0, seed = 0) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segs, false);
  const pos = [], nor = [], uv = [], idx = [];
  const c = new THREE.Vector3(), dir = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; curve.getPointAt(t, c);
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
const lerp = (a, b, t) => a + (b - a) * t;

const GLSL_NOISE = `
float hash3(vec3 p){p=fract(p*0.3183099+vec3(0.1,0.2,0.3));p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm3(vec3 p){float v=0.0,a=0.5;for(int i=0;i<3;i++){v+=a*noise3(p);p*=2.03;a*=0.5;}return v;}
`;
const VERT_BASIC = `varying vec2 vUv;varying vec3 vN;varying vec3 vV;varying vec3 vP;
void main(){vUv=uv;vP=position;vec4 mv=modelViewMatrix*vec4(position,1.0);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}`;

function makePoints(count, fill, driftSpeed) {
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const dat = new Float32Array(count * 4), siz = new Float32Array(count);
  const v = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const o = fill(i, v, c);
    pos.set([v.x, v.y, v.z], i * 3); col.set([c.r, c.g, c.b], i * 3);
    dat.set([o.speed, o.phase, o.amp, o.tw], i * 4); siz[i] = o.size;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aData', new THREE.BufferAttribute(dat, 4));
  g.setAttribute('aSize', new THREE.BufferAttribute(siz, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uProj: { value: 1000 }, uDrift: { value: driftSpeed } },
    vertexShader: `attribute vec3 aColor;attribute vec4 aData;attribute float aSize;
      uniform float uTime,uProj,uDrift;varying vec3 vC;varying float vTw;
      void main(){float sp=aData.x*uDrift,ph=aData.y;
        vec3 p=position+vec3(sin(uTime*sp+ph),sin(uTime*sp*0.83+ph*1.7),cos(uTime*sp*0.71+ph*2.3))*aData.z;
        vec4 mv=modelViewMatrix*vec4(p,1.0);
        gl_PointSize=clamp(aSize*uProj/max(0.1,-mv.z),1.2,100.0);
        vTw=0.62+0.38*sin(uTime*(1.5+aData.w)+ph*13.0);vC=aColor;gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `varying vec3 vC;varying float vTw;void main(){float d=length(gl_PointCoord-0.5)*2.0;float a=smoothstep(1.0,0.25,d);float core=smoothstep(0.35,0.0,d);gl_FragColor=vec4(vC,(a*0.55+core*1.6)*vTw);}`,
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 10;
  return pts;
}

export function buildWorld(renderer) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060913, 0.008);
  const timeU = { value: 0 };

  /* Environment map */
  {
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'varying vec3 vP;void main(){float y=normalize(vP).y;vec3 c=mix(vec3(0.008,0.012,0.03),vec3(0.03,0.06,0.14),smoothstep(-1.0,1.0,y));gl_FragColor=vec4(c,1.0);}',
    })));
    const strip = (color, x, y, z, w, h) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
      m.position.set(x, y, z); m.lookAt(0, 0, 0); env.add(m);
    };
    strip(new THREE.Color(2.5, 7, 8), 18, 14, 8, 16, 3);
    strip(new THREE.Color(4, 2.2, 8), -16, 6, -14, 12, 2.4);
    strip(new THREE.Color(8, 5.5, 2.2), 4, -16, 16, 8, 1.6);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(env, 0.05).texture;
    pmrem.dispose();
    env.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }

  /* Nebula */
  const nebula = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uTime: timeU },
    vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: GLSL_NOISE + `uniform float uTime;varying vec3 vP;
      void main(){vec3 d=normalize(vP);vec3 c=vec3(0.012,0.018,0.05);
        float n1=fbm3(d*2.2+vec3(0.0,uTime*0.004,0.0));
        float n2=fbm3(d*3.1-vec3(uTime*0.006,0.0,3.0));
        c+=vec3(0.16,0.10,0.36)*n1*smoothstep(0.7,0.0,abs(d.y-0.2))*0.55;
        c+=vec3(0.05,0.22,0.27)*n2*smoothstep(0.8,0.1,abs(d.y+0.15))*0.5;
        c+=vec3(0.05,0.09,0.22)*smoothstep(0.3,-0.4,d.y);
        gl_FragColor=vec4(c*0.9,1.0);}`,
  }));
  nebula.renderOrder = -10; scene.add(nebula);

  /* Stars */
  const stars = makePoints(1200, (i, v, c) => {
    const r = 260 + rng() * 120, th = rng() * Math.PI * 2, ph = Math.acos(rng() * 2 - 1);
    v.set(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    const k = rng();
    if (k < 0.12) c.setRGB(1.9, 1.5, 0.9); else if (k < 0.24) c.setRGB(1.5, 1.1, 2); else c.setRGB(1.1, 1.3, 1.7);
    c.multiplyScalar(0.5 + rng() * 0.9);
    return { speed: 0.02, phase: rng() * 20, amp: 0, tw: 0.4 + rng() * 2, size: 0.6 + rng() * 1.8 };
  }, 1);
  scene.add(stars);

  /* Glass sphere */
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xeaf6ff, metalness: 0, roughness: 0.06,
    transmission: 1, thickness: 1.2, ior: 1.45,
    attenuationColor: new THREE.Color(0x9fd8ff), attenuationDistance: 32,
    clearcoat: 1, clearcoatRoughness: 0.1,
    iridescence: 0.25, iridescenceIOR: 1.3, iridescenceThicknessRange: [100, 400],
    envMapIntensity: 0.4, depthWrite: false,
  });
  const glass = new THREE.Mesh(new THREE.SphereGeometry(10, 96, 64), glassMat);
  scene.add(glass);

  /* Dome */
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false,
    uniforms: { uTime: timeU, uAlpha: { value: 0.3 } },
    vertexShader: VERT_BASIC,
    fragmentShader: GLSL_NOISE + `uniform float uTime,uAlpha;varying vec3 vN;varying vec3 vV;varying vec3 vP;varying vec2 vUv;
      void main(){vec3 d=normalize(vP);float fr=pow(1.0-abs(dot(normalize(vN),normalize(vV))),2.0);
        vec2 sph=vec2(atan(d.z,d.x)/6.2831853+0.5,asin(clamp(d.y,-1.0,1.0))/3.14159265+0.5);
        vec2 p=sph*vec2(64.0,32.0);vec2 s=vec2(1.0,1.732);
        vec2 a=mod(p,s)-s*0.5;vec2 b=mod(p-s*0.5,s)-s*0.5;
        vec2 gv=dot(a,a)<dot(b,b)?a:b;
        float hd=max(abs(gv.x)*0.866+abs(gv.y)*0.5,abs(gv.y));
        float line=smoothstep(0.43,0.485,hd);
        float aur=fbm3(vec3(d.x*2.0,d.y*3.0+uTime*0.05,d.z*2.0));
        vec3 c=vec3(0.4,1.6,1.9)*(fr*0.35+line*0.10)+vec3(0.8,0.5,1.8)*aur*0.12;
        gl_FragColor=vec4(c,uAlpha*(fr*0.8+line*0.35+aur*0.25));}`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(9.72, 48, 32), domeMat);
  dome.renderOrder = 10; scene.add(dome);

  /* Rings & ticks */
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x1a2233, metalness: 0.9, roughness: 0.35, envMapIntensity: 1.2 });
  const band1 = new THREE.Mesh(new THREE.TorusGeometry(10.07, 0.05, 8, 128), bandMat); band1.rotation.x = Math.PI / 2;
  const band2 = new THREE.Mesh(new THREE.TorusGeometry(10.07, 0.035, 8, 128), bandMat); band2.rotation.x = Math.PI / 2; band2.rotation.y = 0.44;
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
      d.updateMatrix(); ticks.setMatrixAt(i, d.matrix);
      ticks.setColorAt(i, i % 7 === 0 ? c.setRGB(2.4, 1.7, 0.7) : c.setRGB(0.5, 1.9, 2.2));
    }
    ticks.instanceColor.needsUpdate = true;
  }
  scene.add(ticks);

  const ringMatA = new THREE.MeshStandardMaterial({ color: 0x131a2c, metalness: 0.9, roughness: 0.3, envMapIntensity: 1.4, emissive: 0xffb84d, emissiveIntensity: 0.15 });
  const ringGroupA = new THREE.Group(), ringGroupB = new THREE.Group();
  ringGroupA.add(new THREE.Mesh(new THREE.TorusGeometry(13.2, 0.07, 8, 160), ringMatA));
  ringGroupB.add(new THREE.Mesh(new THREE.TorusGeometry(15.6, 0.05, 8, 160), ringMatA));
  ringGroupA.rotation.x = 0.42; ringGroupB.rotation.x = -0.3; ringGroupB.rotation.z = 0.2;
  scene.add(ringGroupA, ringGroupB);

  /* Island */
  const island = new THREE.Group(); island.position.y = -4.3; scene.add(island);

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
  }, { flipY: false });
  const groundEmissive = makeTex(512, (ctx, S) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = '#3fe8ff'; ctx.shadowColor = '#3fe8ff'; ctx.shadowBlur = 5; ctx.lineWidth = 1.4;
    for (let i = 0; i < 14; i++) {
      let a = (i / 14) * Math.PI * 2 + rng() * 0.4, x = S / 2, y = S / 2;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let s = 0; s < 22; s++) { a += (rng() - 0.5) * 0.9; x += Math.cos(a) * 9; y += Math.sin(a) * 9; ctx.lineTo(x, y); }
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
      col.push(cc.r, cc.g, cc.b);
    };
    pushCol(0, 0);
    for (let i = 1; i <= RINGS; i++) {
      const r = (i / RINGS) * R;
      for (let j = 0; j < SECT; j++) {
        const a = (j / SECT) * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        pos.push(x, groundH(x, z), z); uv.push(x / 15.2 + 0.5, z / 15.2 + 0.5);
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
    g.setIndex(idx); g.computeVertexNormals();
    island.add(new THREE.Mesh(g, groundMat));
  }

  /* Hero Tree */
  const tree = new THREE.Group(); tree.position.y = -4.3; scene.add(tree);
  const barkMap = makeTex(512, (ctx, S) => {
    ctx.fillStyle = '#171430'; ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 260; i++) {
      const x = rng() * S, w = 1 + rng() * 4, v = 14 + rng() * 34;
      ctx.strokeStyle = `rgba(${v},${v + 4},${v + 30},0.5)`; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x, 0); let xx = x;
      for (let y = 0; y <= S; y += 32) { xx += (rng() - 0.5) * 14; ctx.lineTo(xx, y); }
      ctx.stroke();
    }
  }, { repeat: true });
  const barkGlow = makeTex(512, (ctx, S) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = '#46e6ff'; ctx.shadowColor = '#46e6ff'; ctx.shadowBlur = 6; ctx.lineWidth = 1.6;
    for (let i = 0; i < 26; i++) {
      let x = rng() * S; ctx.beginPath(); ctx.moveTo(x, S);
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
  const podSpots = [], tendrilAnchors = [];
  for (let w = 0; w < 3; w++) {
    const n = 5 + (w === 2 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const frac = 0.42 + w * 0.2 + rng() * 0.12;
      const base = trunkCurve.getPointAt(Math.min(frac, 0.97));
      const a = (i / n) * Math.PI * 2 + w * 0.8 + rng() * 0.5;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const len = 1.5 + rng() * 1.1, rise = 1.2 + rng() * 1.5;
      const end = base.clone().addScaledVector(dir, len).add(new THREE.Vector3(0, rise, 0));
      const pts = [base.clone(), base.clone().addScaledVector(dir, len * 0.35).add(new THREE.Vector3(0, rise * 0.3, 0)),
        base.clone().addScaledVector(dir, len * 0.75).add(new THREE.Vector3(0, rise * 0.72, 0)), end];
      barkParts.push(tube(pts, 0.13, 0.028, 14, 7, len * 1.2, 0.3, i + w * 9));
      const pods = 3 + Math.floor(rng() * 3);
      for (let k = 0; k < pods; k++) {
        const t = 0.7 + (k / pods) * 0.3;
        const p = new THREE.CatmullRomCurve3(pts).getPointAt(t);
        p.x += (rng() - 0.5) * 0.3; p.y += (rng() - 0.2) * 0.25; p.z += (rng() - 0.5) * 0.3;
        podSpots.push({ p, s: 0.09 + rng() * 0.11, hue: rng() });
      }
      tendrilAnchors.push({ p: end.clone(), len: 0.8 + rng() * 1.4 });
    }
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    barkParts.push(tube([d.clone().multiplyScalar(0.2).setY(0.35), d.clone().multiplyScalar(0.8).setY(0.08), d.clone().multiplyScalar(1.6).setY(-0.2)], 0.26, 0.05, 10, 7, 1.6, 0.3, 40 + i));
  }
  tree.add(new THREE.Mesh(mergeGeometries(barkParts), barkMat));

  for (let i = 0; i < 26; i++) {
    const t = i / 26, a = t * Math.PI * 5, r = 0.35 + 0.55 * Math.sin(t * Math.PI);
    podSpots.push({ p: new THREE.Vector3(Math.cos(a) * r, 5.6 + t * 2.5, Math.sin(a) * r), s: 0.14 + rng() * 0.1, hue: rng() });
  }
  const podMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pods = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), podMat, podSpots.length);
  {
    const d = new THREE.Object3D(), c = new THREE.Color();
    podSpots.forEach((o, i) => {
      d.position.copy(o.p); d.scale.set(o.s, o.s * 1.35, o.s);
      d.rotation.set(rng() * 0.6, rng() * Math.PI, rng() * 0.6);
      d.updateMatrix(); pods.setMatrixAt(i, d.matrix);
      if (o.hue < 0.45) c.setRGB(0.35, 2.1, 2); else if (o.hue < 0.8) c.setRGB(0.4, 1.7, 2.6); else c.setRGB(1.4, 0.8, 2.4);
      pods.setColorAt(i, c.multiplyScalar(0.75 + rng() * 0.5));
    });
    pods.instanceColor.needsUpdate = true;
  }
  tree.add(pods);

  const haloTex = makeTex(128, (ctx, S) => {
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.45)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  });
  const makeHalo = (color, scale) => {
    const m = new THREE.SpriteMaterial({ map: haloTex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: false });
    const s = new THREE.Sprite(m); s.scale.set(scale, scale, 1); s.renderOrder = 10; return s;
  };
  const coreHalo = makeHalo(new THREE.Color(0.5, 1.6, 1.9), 2); coreHalo.position.set(0, 6.7, 0); tree.add(coreHalo);
  const coreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 3.2, 3.6) }));
  coreOrb.position.copy(coreHalo.position); tree.add(coreOrb);

  /* Crystals */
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
      d.updateMatrix(); smallCrystals.setMatrixAt(i, d.matrix);
    }
  }
  island.add(smallCrystals);

  const goldCrystalMat = new THREE.MeshPhysicalMaterial({ color: 0x241505, emissive: 0xffb050, emissiveIntensity: 2, roughness: 0.18, metalness: 0.3, envMapIntensity: 2.2, clearcoat: 0.8 });
  const heroCrystal = new THREE.Group();
  heroCrystal.add(new THREE.Mesh(crystalGeo, goldCrystalMat));
  heroCrystal.children[0].scale.setScalar(1.5);
  heroCrystal.add(makeHalo(new THREE.Color(2.2, 1.5, 0.6), 1.6));
  heroCrystal.position.set(-2.2, 1.15, -1.6);
  scene.add(heroCrystal);

  /* Particles */
  const spores = makePoints(600, (i, v, c) => {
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

  /* Lights */
  const key = new THREE.DirectionalLight(0x7fd8ff, 1.2); key.position.set(18, 26, 10);
  const rim = new THREE.DirectionalLight(0x7a5cff, 0.8); rim.position.set(-22, 8, -18);
  const goldKick = new THREE.DirectionalLight(0xffd9a0, 0.5); goldKick.position.set(6, -14, 22);
  const hemi = new THREE.HemisphereLight(0x1b2a4a, 0x050308, 0.3);
  const coreLight = new THREE.PointLight(0x59f6ff, 1.2, 20, 2); coreLight.position.set(0, 2.3, 0);
  const crystalLight = new THREE.PointLight(0xffc46b, 1.0, 9, 2); crystalLight.position.copy(heroCrystal.position);
  scene.add(key, rim, goldKick, hemi, coreLight, crystalLight);

  function update(wt) {
    timeU.value = wt;
    ringGroupA.rotation.z = wt * 0.04;
    ringGroupB.rotation.z = -wt * 0.03;
    heroCrystal.rotation.y = wt * 0.4;
    heroCrystal.position.y = 1.15 + Math.sin(wt * 0.7) * 0.12;
    crystalLight.position.copy(heroCrystal.position);
    const halo = 1.4 + Math.sin(wt * 1.1) * 0.25;
    coreHalo.scale.set(halo, halo, 1);
    coreOrb.scale.setScalar(0.8 + Math.sin(wt * 1.6) * 0.15);
  }

  return { scene, update };
}
