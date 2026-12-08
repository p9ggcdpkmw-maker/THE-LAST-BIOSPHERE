import * as THREE from 'three';
import { Organism, SPECIES, createGenome } from './organisms.js';

export class Ecosystem {
  constructor(scene, lab) {
    this.scene = scene;
    this.lab = lab;
    this.organisms = [];
    this.foods = [];
    this.corpses = [];
    this.maxPopulation = 80;
    this.generation = 1;

    /* Görsel temsiller için instanced mesh'ler */
    this.meshes = {
      [SPECIES.HERBIVORE]: this.createInstancedMesh(0x3fe8d0, 60),
      [SPECIES.CARNIVORE]: this.createInstancedMesh(0xff6b9d, 30),
      [SPECIES.DECOMPOSER]: this.createInstancedMesh(0xa06bff, 40),
    };
    this.foodMesh = this.createFoodMesh(200);

    this.scene.add(this.meshes[SPECIES.HERBIVORE]);
    this.scene.add(this.meshes[SPECIES.CARNIVORE]);
    this.scene.add(this.meshes[SPECIES.DECOMPOSER]);
    this.scene.add(this.foodMesh);

    this.reset();
  }

  createInstancedMesh(color, maxCount) {
    const geo = new THREE.SphereGeometry(0.15, 8, 6);
    const mat = new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.2,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
  }

  createFoodMesh(maxCount) {
    const geo = new THREE.SphereGeometry(0.08, 6, 4);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd96b });
    const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
    mesh.count = 0;
    mesh.frustumCulled = false;
    return mesh;
  }

  reset() {
    this.organisms.forEach(o => { if (o.mesh) this.scene.remove(o.mesh); });
    this.organisms = [];
    this.foods = [];
    this.corpses = [];
    this.generation = 1;

    /* Başlangıç popülasyonu */
    for (let i = 0; i < 12; i++) this.spawn(SPECIES.HERBIVORE);
    for (let i = 0; i < 4; i++) this.spawn(SPECIES.CARNIVORE);
    for (let i = 0; i < 6; i++) this.spawn(SPECIES.DECOMPOSER);

    /* Başlangıç besin */
    for (let i = 0; i < 30; i++) this.spawnFood();
  }

  spawn(species) {
    const angle = Math.random() * Math.PI * 2;
    const r = 2 + Math.random() * 5;
    const pos = new THREE.Vector3(Math.cos(angle) * r, 0.5, Math.sin(angle) * r);
    const genome = createGenome(species);
    const org = new Organism(species, pos, genome);
    this.organisms.push(org);
  }

  spawnFood() {
    const angle = Math.random() * Math.PI * 2;
    const r = 1 + Math.random() * 6;
    const pos = new THREE.Vector3(Math.cos(angle) * r, 0.3, Math.sin(angle) * r);
    this.foods.push(pos);
  }

  population() { return this.organisms.filter(o => o.alive).length; }

  findNearestFood(pos, radius) {
    let best = null, bestD = radius;
    for (const f of this.foods) {
      const d = pos.distanceTo(f);
      if (d < bestD) { bestD = d; best = f; }
    }
    return best;
  }

  consumeFood(pos) {
    const idx = this.foods.indexOf(pos);
    if (idx >= 0) this.foods.splice(idx, 1);
  }

  findNearestThreat(pos, radius, species) {
    let best = null, bestD = radius;
    for (const o of this.organisms) {
      if (!o.alive || o.species !== species) continue;
      const d = pos.distanceTo(o.position);
      if (d < bestD) { bestD = d; best = o.position; }
    }
    return best;
  }

  findNearestPrey(pos, radius, species) {
    let best = null, bestD = radius;
    for (const o of this.organisms) {
      if (!o.alive || o.species !== species) continue;
      const d = pos.distanceTo(o.position);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  }

  findNearestCorpse(pos, radius) {
    let best = null, bestD = radius;
    for (const c of this.corpses) {
      const d = pos.distanceTo(c);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  removeCorpse(pos) {
    const idx = this.corpses.indexOf(pos);
    if (idx >= 0) this.corpses.splice(idx, 1);
  }

  update(dt) {
    /* Besin respawn */
    const targetFood = Math.floor(this.lab.params.foodDensity * 0.8);
    if (this.foods.length < targetFood && Math.random() < dt * 2) {
      this.spawnFood();
    }

    /* Organism güncelle */
    const newborns = [];
    for (const org of this.organisms) {
      org.update(dt, this, this.lab);
      if (org.alive) {
        const child = org.tryReproduce(this, this.lab);
        if (child) newborns.push(child);
      } else if (!org._deadProcessed) {
        org._deadProcessed = true;
        this.corpses.push(org.position.clone());
      }
    }
    this.organisms.push(...newborns);
    if (newborns.length > 0) this.generation++;

    /* Ölüleri temizle */
    this.organisms = this.organisms.filter(o => o.alive);

    /* Görsel güncelle */
    this.updateMeshes();
  }

  updateMeshes() {
    const dummy = new THREE.Object3D();
    for (const species of Object.values(SPECIES)) {
      const mesh = this.meshes[species];
      const orgs = this.organisms.filter(o => o.species === species);
      mesh.count = orgs.length;
      orgs.forEach((o, i) => {
        dummy.position.copy(o.position);
        const s = o.genome.size;
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }

    /* Besin */
    this.foodMesh.count = this.foods.length;
    this.foods.forEach((f, i) => {
      dummy.position.copy(f);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      this.foodMesh.setMatrixAt(i, dummy.matrix);
    });
    this.foodMesh.instanceMatrix.needsUpdate = true;
  }
}
