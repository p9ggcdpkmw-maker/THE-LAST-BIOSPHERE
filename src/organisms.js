/* Organism: bağımsız ajan. Enerji, sağlık, yaş, genom, davranış. */

const SPECIES = {
  HERBIVORE: 'herbivore',
  CARNIVORE: 'carnivore',
  DECOMPOSER: 'decomposer',
};

/* Genom: kalıtsal özellikler. Mutasyonla değişir. */
export function createGenome(species, mutationRate = 0.05, parent = null) {
  if (parent) {
    const g = { ...parent };
    const mutate = (v, range) => Math.random() < mutationRate ? v + (Math.random() - 0.5) * range : v;
    g.speed = Math.max(0.3, Math.min(3, mutate(g.speed, 0.4)));
    g.sense = Math.max(1, Math.min(6, mutate(g.sense, 0.8)));
    g.metabolism = Math.max(0.3, Math.min(2, mutate(g.metabolism, 0.2)));
    g.reproThreshold = Math.max(40, Math.min(120, mutate(g.reproThreshold, 10)));
    g.size = Math.max(0.4, Math.min(1.6, mutate(g.size, 0.15)));
    return g;
  }
  const base = {
    [SPECIES.HERBIVORE]: { speed: 1.2, sense: 3, metabolism: 0.8, reproThreshold: 70, size: 0.7 },
    [SPECIES.CARNIVORE]: { speed: 1.8, sense: 4, metabolism: 1.2, reproThreshold: 90, size: 0.9 },
    [SPECIES.DECOMPOSER]: { speed: 0.6, sense: 2.5, metabolism: 0.4, reproThreshold: 50, size: 0.5 },
  }[species];
  return { ...base };
}

export class Organism {
  constructor(species, position, genome) {
    this.id = Math.random().toString(36).slice(2, 9);
    this.species = species;
    this.position = position.clone();
    this.velocity = new THREE.Vector3((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.5);
    this.energy = 50;
    this.health = 100;
    this.age = 0;
    this.maxAge = 80 + Math.random() * 60;
    this.genome = genome;
    this.alive = true;
    this.reproCooldown = 0;
    this.target = null;
    this.mesh = null;
  }

  /* Davranış güncelleme */
  update(dt, ecosystem, lab) {
    if (!this.alive) return;

    this.age += dt * 0.1;
    this.reproCooldown = Math.max(0, this.reproCooldown - dt);

    /* Çevresel stres */
    const tempOptimal = 22;
    const tempStress = Math.abs(lab.params.temperature - tempOptimal) / 30;
    const waterStress = 1 - lab.params.water / 100;
    const toxStress = lab.params.toxicity / 100;

    /* Enerji tüketimi */
    const moveCost = this.velocity.lengthSq() * this.genome.metabolism * 0.3;
    const baseCost = this.genome.metabolism * 0.5;
    this.energy -= (baseCost + moveCost) * dt;
    this.energy -= (tempStress + waterStress * 0.5 + toxStress * 2) * dt * 3;

    /* Sağlık */
    if (this.energy <= 0) {
      this.health -= dt * 30;
    } else if (this.energy > 30) {
      this.health = Math.min(100, this.health + dt * 5);
    }
    if (toxStress > 0.3) this.health -= toxStress * dt * 20;
    if (this.age > this.maxAge * 0.8) this.health -= dt * 8;

    if (this.health <= 0) {
      this.alive = false;
      return;
    }

    /* Davranış */
    this.behavior(dt, ecosystem, lab);

    /* Hareket */
    this.position.addScaledVector(this.velocity, dt);

    /* Sınır: küre içinde kal */
    const dist = this.position.length();
    if (dist > 8.5) {
      this.position.normalize().multiplyScalar(8.5);
      this.velocity.multiplyScalar(-0.5);
    }
    /* Yer: groundH üstünde */
    const gy = groundHAt(this.position.x, this.position.z) - 4.3;
    if (this.position.y < gy + 0.1) {
      this.position.y = gy + 0.1;
      this.velocity.y = Math.max(0, this.velocity.y);
    }
  }

  behavior(dt, ecosystem, lab) {
    const sense = this.genome.sense;
    const speed = this.genome.speed;

    /* Hedef seçimi */
    let desired = new THREE.Vector3();

    if (this.species === SPECIES.HERBIVORE) {
      /* Besin ara */
      const food = ecosystem.findNearestFood(this.position, sense);
      if (food) {
        desired.subVectors(food, this.position).normalize();
        if (this.position.distanceTo(food) < 0.4) {
          ecosystem.consumeFood(food);
          this.energy = Math.min(100, this.energy + 25);
        }
      } else {
        /* Rastgele dolaş */
        desired.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
      }
      /* Etçilden kaç */
      const threat = ecosystem.findNearestThreat(this.position, sense * 0.8, SPECIES.CARNIVORE);
      if (threat) {
        const away = new THREE.Vector3().subVectors(this.position, threat).normalize();
        desired.lerp(away, 0.7);
      }
    } else if (this.species === SPECIES.CARNIVORE) {
      /* Av ara */
      const prey = ecosystem.findNearestPrey(this.position, sense, SPECIES.HERBIVORE);
      if (prey) {
        desired.subVectors(prey.position, this.position).normalize();
        if (this.position.distanceTo(prey.position) < 0.5) {
          prey.alive = false;
          this.energy = Math.min(100, this.energy + 40);
        }
      } else {
        desired.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
      }
    } else if (this.species === SPECIES.DECOMPOSER) {
      /* Ölü organizma ara */
      const corpse = ecosystem.findNearestCorpse(this.position, sense);
      if (corpse) {
        desired.subVectors(corpse, this.position).normalize();
        if (this.position.distanceTo(corpse) < 0.4) {
          ecosystem.removeCorpse(corpse);
          this.energy = Math.min(100, this.energy + 30);
        }
      } else {
        desired.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
      }
    }

    /* Hıza uygula */
    this.velocity.lerp(desired.multiplyScalar(speed), 0.1);
    if (this.velocity.lengthSq() > speed * speed) {
      this.velocity.normalize().multiplyScalar(speed);
    }
  }

  /* Üreme */
  tryReproduce(ecosystem, lab) {
    if (!this.alive) return null;
    if (this.energy < this.genome.reproThreshold) return null;
    if (this.reproCooldown > 0) return null;
    if (ecosystem.population() >= ecosystem.maxPopulation) return null;

    this.energy *= 0.5;
    this.reproCooldown = 5;
    const childGenome = createGenome(this.species, lab.params.mutationRate / 100, this.genome);
    const offset = new THREE.Vector3((Math.random() - 0.5) * 0.6, 0, (Math.random() - 0.5) * 0.6);
    const childPos = this.position.clone().add(offset);
    return new Organism(this.species, childPos, childGenome);
  }
}

function groundHAt(x, z) {
  /* world.js'teki groundH'a erişim — basitleştirilmiş versiyon */
  const r = Math.hypot(x, z) / 7.6;
  if (r > 1) return -0.5;
  return Math.max(-0.5, 0.3 - r * 0.4);
}
