export class Laboratory {
  constructor() {
    this.params = {
      temperature: 22,
      foodDensity: 50,
      water: 60,
      toxicity: 0,
      mutationRate: 5,
      speed: 1.0,
    };
  }

  set(key, value) {
    if (key in this.params) this.params[key] = value;
  }
}
