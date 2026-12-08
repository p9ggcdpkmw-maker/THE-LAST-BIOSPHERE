const $ = id => document.getElementById(id);

export class UI {
  constructor(lab, ecosystem) {
    this.lab = lab;
    this.ecosystem = ecosystem;
    this.bindControls();
  }

  bindControls() {
    const bind = (sliderId, valueId, key, format = v => v) => {
      const slider = $(sliderId);
      const valueEl = $(valueId);
      slider.addEventListener('input', () => {
        const v = parseFloat(slider.value);
        this.lab.set(key, v);
        valueEl.textContent = format(v);
      });
    };
    bind('r-temp', 'v-temp', 'temperature', v => v + '°C');
    bind('r-food', 'v-food', 'foodDensity');
    bind('r-water', 'v-water', 'water');
    bind('r-tox', 'v-tox', 'toxicity');
    bind('r-mut', 'v-mut', 'mutationRate', v => v + '%');
    bind('r-speed', 'v-speed', 'speed', v => v.toFixed(1) + 'x');
  }

  update(fps) {
    const orgs = this.ecosystem.organisms;
    const pop = orgs.filter(o => o.alive).length;
    const herb = orgs.filter(o => o.alive && o.species === 'herbivore').length;
    const carn = orgs.filter(o => o.alive && o.species === 'carnivore').length;
    const deco = orgs.filter(o => o.alive && o.species === 'decomposer').length;
    const food = this.ecosystem.foods.length;

    $('s-pop').textContent = pop;
    $('s-herb').textContent = herb;
    $('s-carn').textContent = carn;
    $('s-deco').textContent = deco;
    $('s-food').textContent = food;
    $('s-gen').textContent = this.ecosystem.generation;
    $('s-fps').textContent = fps;

    /* Renk uyarıları */
    $('s-pop').className = 'stat-value' + (pop < 5 ? ' danger' : pop < 15 ? ' warn' : '');
  }
}
