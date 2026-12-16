import { center, type Grove, type Effect } from './grove';
import { withAssetCacheBust } from '../game/cacheBust';

const ctx = document.querySelector('canvas')!.getContext('2d')!;
const field = document.createElement('canvas');
field.width = 1000;
field.height = 760;
const bg = field.getContext('2d')!;
type Brush = CanvasRenderingContext2D;

function disc(c: Brush, x: number, y: number, r: number, color: string, ratio = 1) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, r, r * ratio, 0, 0, 2 * Math.PI);
  c.fill();
}

function glow(c: Brush, x: number, y: number, r: number, color: string) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, color.slice(0, 7) + '00');
  c.fillStyle = gradient;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

function ring(x: number, y: number, r: number, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

function forest() {
  bg.fillStyle = '#091d2b';
  bg.fillRect(0, 0, 1000, 760);
  disc(bg, 500, 380, 473, '#144043', 0.745);
  glow(bg, 500, 385, 430, '#387662cc');
  for (let i = 0; i < 1600; i++) {
    const x = Math.random() * 1000, y = Math.random() * 760;
    disc(bg, x, y, 2 + Math.random() * 9, i % 2 ? '#a5ffc211' : '#030f251c', 0.45);
    if (i % 7 === 0) {
      bg.strokeStyle = '#81dea336';
      bg.lineWidth = 2;
      bg.beginPath();
      bg.moveTo(x - 5, y - 6);
      bg.lineTo(x, y);
      bg.lineTo(x + 2, y - 9);
      bg.stroke();
    }
  }
  for (let i = 0; i < 220; i++) {
    const a = i * 2.4, offset = 1 + Math.random() * 0.26;
    const x = 500 + Math.cos(a) * 484 * offset, y = 380 + Math.sin(a) * 370 * offset;
    const r = 28 + Math.random() * 55;
    disc(bg, x, y + 13, r, '#06142599');
    for (let j = 0; j < 5; j++) {
      const px = x + Math.cos(j * 1.25) * r / 2, py = y + Math.sin(j * 1.25) * r / 2;
      disc(bg, px, py, r * 0.55, '#09212d');
      disc(bg, px, py - 8, r * 0.5, ['#124040','#10303a','#0d2937'][i % 3]);
      disc(bg, px, py - 19, r * 0.22, '#38806755', 0.52);
    }
    if (i % 4 === 0) {
      glow(bg, x, y, 34, '#47ffbf77');
      disc(bg, x, y, 5, '#abffda');
    }
  }
  for (let i = 0; i < 18; i++) {
    bg.save();
    bg.translate(500, 380);
    bg.rotate(i * Math.PI / 9);
    bg.fillStyle = '#112935';
    bg.fillRect(-14, 89, 29, 22);
    bg.fillStyle = '#527b77';
    bg.fillRect(-13, 87, 26, 18);
    bg.fillStyle = '#90be9e';
    bg.fillRect(-9, 87, 18, 3);
    bg.restore();
  }
}
forest();

const sprites: Record<string, HTMLImageElement[]> = {};
export async function loadDog() {
  const data = await (await fetch(withAssetCacheBust('assets/titan_manifest.json'))).json();
  await Promise.all(['run', 'idle', 'attack_combo', 'bark_energy_blast', 'sit_rest'].map(async name => {
    sprites[name] = await Promise.all(data.animations[name].frames.map(async (url: string) => {
      const image = new Image();
      image.src = withAssetCacheBust(url);
      await image.decode();
      return image;
    }));
  }));
}

export type Flash = Effect & { age: number };
const colors = { bark: '#dab4ff', dash: '#84fbd7', hit: '#ffead2', heal: '#ffe695', breach: '#ff656c' };

export function paint(game: Grove, effects: Flash[], t: number) {
  const c = ctx;
  c.drawImage(field, 0, 0);
  for (let i = 0; i < 50; i++) {
    const x = (i * 197 + Math.sin(t + i) * 22) % 1000, y = (i * 73 + Math.cos(i * 5 + t) * 22) % 760;
    glow(c, x, y, 11, '#ffef8366');
    disc(c, x, y, 1.5 + Math.sin(t + i), '#faffab');
  }
  const { x, y } = center;
  glow(c, x, y, 147, game.hp <= 3 ? '#ff636888' : '#4bffcb99');
  ring(x, y, 76, '#a4ffdc66', 2);
  disc(c, x, y + 21, 49, '#08192988', 0.42);
  c.save();
  c.translate(x, y - 10 + Math.sin(t * 3) * 6);
  for (const side of [-1, 1]) {
    c.save();
    c.scale(side, 1);
    c.fillStyle = side < 0 ? '#35cdb9' : '#9affdc';
    c.fill(new Path2D('M0 -63L39 -12 0 42Z'));
    c.fillStyle = side < 0 ? '#209690' : '#59dac6';
    c.fill(new Path2D('M0 0L39 -12 0 42Z'));
    c.restore();
  }
  disc(c, 0, -18, 7, '#ecffdd', 2);
  c.restore();

  for (const p of game.sparks) {
    glow(c, p.x, p.y, 36, '#ffc040');
    disc(c, p.x, p.y, 10, '#fff3a1');
  }
  for (const s of game.spirits) {
    const r = s.radius;
    const color = { queen: '#ff476a', giant: '#aa88ff', swift: '#ffb65c', wisp: '#f369bc' }[s.kind];
    disc(c, s.x, s.y + r * 0.8, r, '#02192088', 0.34);
    c.save();
    c.translate(s.x, s.y + Math.sin(t * 5 + s.angle) * 4);
    glow(c, 0, 0, r * 1.9, color + '88');
    c.scale(r / 25, r / 25);
    c.fillStyle = s.flash ? '#fff' : '#241734';
    c.strokeStyle = s.stun ? '#fff' : color;
    c.lineWidth = 2;
    const body = new Path2D('M-25 22 L-24 -5 Q-21 -31 0 -29 Q21 -30 24 -5 L25 22 L13 14 2 24 -10 14Z');
    c.fill(body);
    c.stroke(body);
    if (s.kind === 'queen' || s.kind === 'giant') {
      c.fillStyle = color;
      c.fill(new Path2D('M-16 -23L-23 -43 -7 -34 0 -50 7 -34 23 -43 16 -23Z'));
    }
    for (const sign of [-1, 1]) {
      disc(c, sign * 10, -5, 5, color, 1.35);
      disc(c, sign * 10, -7, 2, 'white');
    }
    if (s.max > 2) {
      c.fillStyle = '#110e22';
      c.fillRect(-24, 28, 48, 5);
      c.fillStyle = color;
      c.fillRect(-24, 28, 48 * s.hp / s.max, 5);
    }
    c.restore();
  }
  const dog = game.dog;
  const name = game.state === 'title' ? 'sit_rest' : game.howl > 4.65 ? 'bark_energy_blast'
    : game.attack > 0.16 ? 'attack_combo' : game.moving ? 'run' : 'idle';
  const frames = sprites[name];
  if (frames && game.state !== 'title') {
    const index = Math.floor(t * (game.moving ? 13 : 7)) % frames.length;
    const image = frames[index];
    const h = 91, w = Math.min(154, h * image.width / image.height);
    disc(c, dog.x, dog.y + 32, 58, '#040d2299', 0.32);
    ring(dog.x, dog.y, game.range, '#baffec55', 2);
    c.save();
    c.translate(dog.x, dog.y);
    c.scale(game.facing * (name === 'run' && index === 0 ? -1 : 1), 1);
    c.drawImage(image, -w / 2, -54, w, h);
    c.restore();
  }
  for (const effect of effects) {
    c.globalAlpha = Math.max(0, 1 - effect.age);
    ring(effect.x, effect.y, effect.radius * (0.25 + effect.age * 0.75), colors[effect.type], 6);
  }
  c.globalAlpha = 1;
}
