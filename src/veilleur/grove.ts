export interface Point { x: number; y: number }
export type Spirit = Point & {
  kind: 'wisp' | 'swift' | 'giant' | 'queen';
  hp: number; max: number; speed: number; radius: number; stun: number; flash: number; angle: number;
}
export type Effect = Point & { type: 'bark' | 'dash' | 'hit' | 'heal' | 'breach'; radius: number };
export const center = { x: 500, y: 380 };
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const upgrades = {
  claws: ['Griffes lunaires', '+1 dégât par frappe automatique'],
  voice: ['Écho sauvage', 'Onde élargie et +1 dégât par aboiement'],
  paws: ['Pas de brume', 'Ruée rechargée 35 % plus vite'],
  heart: ['Cœur de sève', '+3 points de cristal et réparation complète'],
  halo: ['Aura solaire', 'Frappe automatique sur toutes les ombres proches'],
  breeze: ['Vent du nord', 'Vitesse +20 % et portée de frappe +20'],
} as const;
export type Upgrade = keyof typeof upgrades;

export class Grove {
  state: 'title' | 'play' | 'choice' | 'lost' | 'won' | 'pause' = 'title';
  dog = { x: 500, y: 525 };
  facing = 1;
  moving = false;
  hp = 10;
  maxHp = 10;
  wave = 0;
  kills = 0;
  remaining = 0;
  time = 0;
  spirits: Spirit[] = [];
  sparks: Point[] = [];
  choices: Upgrade[] = [];
  picked: Upgrade[] = [];
  attack = 0;
  howl = 0;
  dash = 0;
  dashDelay = 2.4;
  howlRange = 190;
  speed = 305;
  range = 106;
  damage = 1;
  voice = 2;
  private spawnDelay = 0;
  private entry = 0;

  constructor(private effect: (event: Effect) => void = () => {}, private random = Math.random) {}

  startWave(choice?: Upgrade) {
    if (this.state === 'choice') {
      if (!choice || !this.choices.includes(choice)) return;
      this.picked.push(choice);
      if (choice === 'claws') this.damage++;
      if (choice === 'voice') { this.howlRange += 65; this.voice++; }
      if (choice === 'paws') this.dashDelay *= 0.65;
      if (choice === 'heart') { this.maxHp += 3; this.hp = this.maxHp; }
      if (choice === 'breeze') { this.speed *= 1.2; this.range += 20; }
    } else if (this.state !== 'title') return;
    this.wave++;
    this.state = 'play';
    this.remaining = 6 + this.wave * 3;
    this.spawnDelay = 0.5;
    this.dash = this.howl = this.attack = 0;
    this.sparks = [];
    this.dog = { x: 500, y: 525 };
    this.moving = false;
  }

  private spawn() {
    // Spiral around the clearing, alternating flanks rather than stacking enemies.
    const angle = ++this.entry * 2.4 + this.wave * 0.75;
    const boss = this.wave === 5 && this.remaining === 12;
    const heavy = this.wave >= 3 && this.remaining % 5 === 0;
    const swift = this.wave >= 2 && this.remaining % 3 === 0;
    const max = boss ? 32 : heavy ? 6 : swift ? 1 : this.wave >= 4 ? 3 : 2;
    this.spirits.push({
      x: center.x + Math.cos(angle) * 425, y: center.y + Math.sin(angle) * 323,
      hp: max, max, angle, flash: 0, stun: 0,
      speed: boss ? 18 : heavy ? 32 : swift ? 99 : 45 + this.wave * 4,
      kind: boss ? 'queen' : heavy ? 'giant' : swift ? 'swift' : 'wisp',
      radius: boss ? 46 : heavy ? 32 : swift ? 17 : 23,
    });
    this.remaining--;
    this.spawnDelay = 1.65 - this.wave * 0.17;
  }

  private strike(spirit: Spirit, power: number) {
    if (spirit.hp <= 0) return;
    spirit.hp -= power;
    spirit.flash = 0.12;
    this.effect({ x: spirit.x, y: spirit.y, radius: spirit.radius, type: 'hit' });
    if (spirit.hp <= 0) {
      this.kills++;
      if (this.kills % 5 === 0 || spirit.kind === 'giant') this.sparks.push({ x: spirit.x, y: spirit.y });
    }
  }

  bark() {
    if (this.state !== 'play' || this.howl > 0) return;
    this.howl = 5;
    this.effect({ ...this.dog, type: 'bark', radius: this.howlRange });
    for (const s of this.spirits) {
      if (distance(this.dog, s) > this.howlRange + s.radius) continue;
      this.strike(s, this.voice);
      s.stun = s.kind === 'queen' ? 0.35 : 1;
      const push = s.kind === 'queen' ? 10 : 55;
      const d = Math.max(1, distance(s, center));
      s.x = Math.max(42, Math.min(958, s.x + (s.x - center.x) / d * push));
      s.y = Math.max(42, Math.min(718, s.y + (s.y - center.y) / d * push));
    }
  }

  rush(direction: Point) {
    if (this.state !== 'play' || this.dash > 0) return;
    this.dash = this.dashDelay;
    let { x, y } = direction;
    if (!x && !y) {
      const target = this.nearest()[0];
      x = target ? target.x - this.dog.x : this.facing;
      y = target ? target.y - this.dog.y : 0;
    }
    const length = Math.hypot(x, y) || 1;
    const start = { ...this.dog };
    const crossed = new Set<Spirit>();
    // Sample the dash so a small enemy between the endpoints is hit exactly once.
    for (let i = 1; i <= 14; i++) {
      this.move(x / length * 18, y / length * 18);
      if (i % 2 === 0) this.effect({ ...this.dog, type: 'dash', radius: i * 2 });
      for (const s of this.spirits) {
        if (crossed.has(s) || distance(this.dog, s) > 42 + s.radius) continue;
        crossed.add(s);
        this.strike(s, 3);
      }
    }
    if (this.dog.x !== start.x) this.facing = Math.sign(this.dog.x - start.x);
  }

  private nearest() {
    return this.spirits.filter(s => s.hp > 0).sort((a, b) => distance(a, this.dog) - distance(b, this.dog));
  }

  private move(x: number, y: number) {
    this.dog.x = Math.max(52, Math.min(948, this.dog.x + x));
    this.dog.y = Math.max(55, Math.min(715, this.dog.y + y));
    const d = distance(this.dog, center);
    if (d < 115) {
      // Slide around the plinth even when aiming directly through its centre.
      const turn = (this.dog.x - center.x) * y - (this.dog.y - center.y) * x;
      const angle = Math.atan2(this.dog.y - center.y, this.dog.x - center.x)
        + (turn < 0 ? -1 : 1) * (115 - d) / 160;
      this.dog.x = center.x + Math.cos(angle) * 115;
      this.dog.y = center.y + Math.sin(angle) * 115;
    }
    if (Math.abs(x) > 0.1) this.facing = Math.sign(x);
    this.sparks = this.sparks.filter(s => {
      if (distance(s, this.dog) > 60 || this.hp === this.maxHp) return true;
      this.hp++;
      this.effect({ ...s, type: 'heal', radius: 65 });
      return false;
    });
  }

  step(dt: number, direction: Point) {
    if (this.state !== 'play') return;
    this.time += dt;
    this.attack = Math.max(0, this.attack - dt);
    this.dash = Math.max(0, this.dash - dt);
    this.howl = Math.max(0, this.howl - dt);
    this.spawnDelay -= dt;
    if (this.spawnDelay <= 0 && this.remaining) this.spawn();

    const length = Math.hypot(direction.x, direction.y);
    this.moving = length > 0;
    const scale = this.speed * dt / (length || 1);
    this.move(direction.x * scale, direction.y * scale);
    if (!this.attack) {
      for (const s of this.nearest()) {
        if (distance(this.dog, s) > this.range + s.radius) continue;
        this.strike(s, this.damage);
        this.attack = 0.38;
        this.facing = s.x < this.dog.x ? -1 : 1;
        if (!this.picked.includes('halo')) break;
      }
    }

    for (const s of this.spirits) {
      if (s.hp <= 0) continue;
      s.flash = Math.max(0, s.flash - dt);
      s.stun = Math.max(0, s.stun - dt);
      if (s.stun) continue;
      const d = distance(s, center);
      if (d <= 32 + s.radius) {
        this.hp = Math.max(0, this.hp - (s.kind === 'queen' ? 10 : s.kind === 'giant' ? 3 : 1));
        s.hp = 0;
        this.effect({ ...center, type: 'breach', radius: 130 });
        if (!this.hp) { this.state = 'lost'; return; }
        continue;
      }
      const sway = s.kind === 'swift' ? Math.sin(this.time * 6 + s.angle) * 0.8 : 0;
      const dx = (center.x - s.x) / d, dy = (center.y - s.y) / d;
      s.x += (dx - dy * sway) * s.speed * dt;
      s.y += (dy + dx * sway) * s.speed * dt;
    }
    this.spirits = this.spirits.filter(s => s.hp > 0);
    if (!this.remaining && !this.spirits.length) {
      this.state = this.wave === 5 ? 'won' : 'choice';
      if (this.state === 'won') return;
      const pool = (Object.keys(upgrades) as Upgrade[]).filter(key => !this.picked.includes(key));
      this.choices = Array.from({ length: 3 }, () => pool.splice(Math.floor(this.random() * pool.length), 1)[0]);
    }
  }
}
