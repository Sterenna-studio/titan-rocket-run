import './style.css';
import { soundSystem as sound } from '../systems/SoundSystem';
import { Grove, upgrades, type Effect, type Point } from './grove';
import { loadDog, paint, type Flash } from './draw';

const el = (id: string) => document.getElementById(id) as HTMLButtonElement;
const canvas = document.querySelector('canvas')!;
const keys = new Set<string>();
const effects: Flash[] = [];
let pointer: Point | null = null;
let game = new Grove(feedback);
const saveKey = 'titan-veilleur-record';
let best = 0;
try { best = Number(localStorage.getItem(saveKey)) || 0; } catch { /* private browsing */ }

function feedback(event: Effect) {
  effects.push({ ...event, age: 0 });
  if (event.type === 'hit') sound.land();
  if (event.type === 'breach') sound.hit();
  if (event.type === 'heal') sound.collect();
  if (event.type === 'bark') sound.bark();
}

function begin() {
  sound.unlock();
  game = new Grove(feedback);
  game.startWave();
  renderState();
}

function togglePause() {
  if (game.state === 'pause') game.state = 'play';
  else if (game.state === 'play') game.state = 'pause';
  else return;
  renderState();
}

function option(label: string, action: () => void, description?: string) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = action;
  if (description) {
    const detail = document.createElement('small');
    detail.textContent = description;
    button.append(detail);
  }
  el('buttons').append(button);
}

function renderState() {
  el('portrait').hidden = true;
  keys.clear();
  pointer = null;
  effects.length = 0;
  const state = game.state;
  const live = state === 'play';
  el('overlay').hidden = live;
  el('pause').disabled = !live && state !== 'pause';
  el('pause').textContent = state === 'pause' ? 'Reprendre' : 'Pause';
  el('status').hidden = state !== 'play';
  if (live) {
    el('tip').textContent = [
      'Approche-toi des ombres pour les frapper. La ruée traverse les groupes.',
      'Les ombres orange zigzaguent. Intercepte-les avant le cristal.',
      'Les géantes violettes coûtent trois points. Repousse-les avec ton aboiement.',
      'Ramasse les lueurs dorées avant la fin de la vague pour réparer le cristal.',
      'La reine rouge approche. Si elle atteint le cristal, il perd dix points.',
    ][game.wave - 1];
    return;
  }
  el('buttons').replaceChildren();
  el('best').textContent = '';
  if (state === 'pause') {
    el('title').textContent = 'En pause';
    el('desc').textContent = 'Espace pour traverser les ombres, E pour les repousser. Sans direction, la ruée vise l’ombre la plus proche.';
    option('Reprendre', togglePause);
    option('Repartir de la première vague', begin);
  } else if (state === 'choice') {
    sound.upgrade();
    el('title').textContent = 'Clairière protégée';
    el('desc').textContent = `Cristal ${game.hp}/${game.maxHp} · Choisis un don pour la vague ${game.wave + 1}.`;
    for (const key of game.choices) {
      const [name, detail] = upgrades[key];
      option(name, () => { game.startWave(key); renderState(); }, detail);
    }
  } else {
    if (state === 'won') sound.milestone();
    else sound.finish();
    best = Math.max(best, game.kills);
    try { localStorage.setItem(saveKey, String(best)); } catch { /* session only */ }
    el('title').textContent = state === 'won' ? 'Le jour se lève' : 'Cristal brisé';
    el('desc').textContent = `Vague ${game.wave}/5 · ${game.kills} ombres dissipées · Cristal ${game.hp}/${game.maxHp}`;
    el('best').textContent = `Record de la clairière · ${best} ombres`;
    option('Rejouer', begin);
  }
}

function direction(): Point {
  if (pointer) {
    const x = pointer.x - game.dog.x, y = pointer.y - game.dog.y;
    if (Math.hypot(x, y) > 10) return { x, y };
  }
  const down = (...codes: string[]) => Number(codes.some(key => keys.has(key)));
  return { x: down('ArrowRight','KeyD') - down('ArrowLeft','KeyA','KeyQ'),
    y: down('ArrowDown','KeyS') - down('ArrowUp','KeyW','KeyZ') };
}

function dash() {
  if (game.state === 'play' && game.dash <= 0) {
    sound.boost();
    game.rush(direction());
  }
}

function aim(e: PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  pointer = { x: (e.clientX - rect.left) / rect.width * canvas.width,
    y: (e.clientY - rect.top) / rect.height * canvas.height };
}
canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); aim(e); };
canvas.onpointermove = e => { if (canvas.hasPointerCapture(e.pointerId)) aim(e); };
canvas.onlostpointercapture = () => { pointer = null; };
window.onkeydown = e => {
  if (e.repeat) {
    if (game.state === 'play') e.preventDefault();
    return;
  }
  if (['Escape', 'KeyP'].includes(e.code)) togglePause();
  if (game.state !== 'play') return;
  keys.add(e.code);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'Space') dash();
  if (e.code === 'KeyE') game.bark();
};
window.onkeyup = e => keys.delete(e.code);
window.onblur = () => { if (game.state === 'play') togglePause(); };
el('dash').onclick = dash;
el('bark').onclick = () => game.bark();
el('pause').onclick = togglePause;
el('sound').onclick = () => {
  sound.setMuted(!sound.isMuted());
  el('sound').textContent = sound.isMuted() ? 'Muet' : 'Son';
  el('sound').setAttribute('aria-pressed', String(sound.isMuted()));
};

function cooldown(id: string, seconds: number) {
  const button = el(id);
  button.disabled = game.state !== 'play' || seconds > 0;
  button.querySelector('kbd')!.textContent = seconds > 0 ? seconds.toFixed(1) + ' s' : id === 'dash' ? 'Espace' : 'E';
  button.style.setProperty('--ready', `${100 - 100 * seconds / (id === 'dash' ? game.dashDelay : 5)}%`);
}

let lastPainted = '';
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.06, (now - last) / 1000);
  last = now;
  const state = game.state;
  if (state === 'play') {
    game.step(dt, direction());
    for (let i = effects.length - 1; i >= 0; i--) {
      effects[i].age += dt * 3;
      if (effects[i].age >= 1) effects.splice(i, 1);
    }
    if (game.state !== state) renderState();
    el('hp').textContent = `◆ ${game.hp}/${game.maxHp}`;
    el('wave').textContent = `Vague ${game.wave}/5`;
    el('kills').textContent = `${game.remaining + game.spirits.length} restantes`;
  }
  if (state === 'play' || lastPainted !== state) {
    cooldown('dash', game.dash);
    cooldown('bark', game.howl);
    paint(game, effects, game.time);
    lastPainted = state;
  }
  requestAnimationFrame(frame);
}

el('best').textContent = best ? `Record · ${best} ombres` : '5 vagues · 4 dons · 1 reine';
requestAnimationFrame(frame);
loadDog().then(() => {
  el('start').disabled = false;
  el('start').textContent = 'Garder la clairière';
  el('start').onclick = begin;
}).catch(() => { el('start').textContent = 'Recharger les images'; el('start').disabled = false; el('start').onclick = () => location.reload(); });
