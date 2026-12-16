import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { createServer } from 'vite';

const storage = new Map();
globalThis.window = { localStorage: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
} };
const vite = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
beforeEach(() => storage.clear());

const { SaveSystem } = await vite.ssrLoadModule('/src/systems/SaveSystem.ts');
const { SAVE_KEY } = await vite.ssrLoadModule('/src/game/constants.ts');
const { leaderboardSystem } = await vite.ssrLoadModule('/src/systems/LeaderboardSystem.ts');
const { CollectibleSystem } = await vite.ssrLoadModule('/src/systems/CollectibleSystem.ts');
const { ChunkManager } = await vite.ssrLoadModule('/src/world/ChunkManager.ts');
const { courses, finishX, starCount } = await vite.ssrLoadModule('/src/world/Courses.ts');
const { Grove, distance, center } = await vite.ssrLoadModule('/src/veilleur/grove.ts');
const run = {
  courseIndex: -1, elapsed: 0, dodges: 0, perfects: 0,
  distance: 150, pickups: 10, bestCombo: 4, maxSpeed: 900, jumps: 2, landed: 1,
  bonusBones: 15, overdrives: 0, combo: 4, storyEvents: 1, bestMilestone: '',
  milestonesReached: ['sniky-garage'],
};

test('une sauvegarde V1 conserve les achats, les records et les signaux', () => {
  storage.set(SAVE_KEY, JSON.stringify({
    version: 1, coins: 25, upgrades: { shoes: 2 }, best: 800, milestones: { brest: true },
  }));
  const saves = new SaveSystem();
  const summary = saves.recordRun(run);
  const loaded = new SaveSystem().getSnapshot();
  assert.equal(loaded.coins, 25 + summary.reward);
  assert.equal(loaded.best, 800);
  assert.equal(loaded.upgrades.shoes, 2);
  assert.deepEqual(loaded.milestones, { brest: true, 'sniky-garage': true });
  assert.equal(summary.missionBonus, 90);
});

test('les récompenses sont uniques et ne changent pas le score arcade', () => {
  const first = new SaveSystem().recordRun(run);
  const replay = new SaveSystem().recordRun(run);
  assert.equal(replay.missionBonus, 0);
  assert.equal(first.reward - replay.reward, 90);
  assert.equal(leaderboardSystem.calculateScore(first), leaderboardSystem.calculateScore(replay));
});

test('plusieurs paliers en une course, sans cumul des courses courtes', () => {
  const saves = new SaveSystem();
  const short = { ...run, distance: 149.99, pickups: 9, bestCombo: 3 };
  assert.equal(saves.recordRun(short).missionBonus, 0);
  assert.equal(saves.recordRun(short).missionBonus, 0);
  assert.equal(saves.recordRun({ ...short, distance: 1000 }).missionBonus, 180);
  assert.equal(saves.recordRun(short).missionBonus, 0);
  assert.equal(saves.getSnapshot().progress.distance, 1000);
  assert.deepEqual(saves.reset().progress, { distance: 0, pickups: 0, bestCombo: 0 });
});

test('le flair attire uniquement les os disponibles à portée', () => {
  const entities = ['bone', 'bone', 'bone', 'undergroundBoost', 'seagull'].map((type, i) =>
    ({ x: i === 1 ? 300 : 180, y: 0, type, hit: i === 2 }));
  new CollectibleSystem().attractBones({ x: 0, y: 0, r: 30 }, entities, 1 / 60);
  assert.ok(entities[0].x > 0 && entities[0].x < 180);
  assert.deepEqual(entities.slice(1).map(e => e.x), [300, 180, 180, 180]);
});

test('parcours fixes reproductibles, arrivée sur la piste et objectifs disponibles', () => {
  for (const course of courses) {
    const route = new ChunkManager('alpha', course);
    const replay = new ChunkManager('beta', course);
    route.ensure(0, 50000);
    assert.deepEqual(route.platforms, replay.platforms);
    assert.deepEqual(route.entities, replay.entities);
    assert.ok(route.entities.filter(e => e.type === 'bone').length >= course.bones);
    assert.equal(new Set(route.entities.map(e => e.id)).size, route.entities.length);
    assert.ok(route.platforms.some(p => p.target));
    assert.ok(route.platforms.some(p => p.kind === 'bonus'));
    const last = route.platforms.at(-1);
    assert.ok(last.x < finishX(course) && last.x + last.w > finishX(course));
  }
});

test('la piste infinie continue au-delà des parcours et reste reproductible', () => {
  const routes = ['a', 'a', 'b'].map(seed => {
    const route = new ChunkManager(seed);
    for (let x = 0; x <= 30000; x += 1000) route.ensure(x);
    return route.platforms;
  });
  assert.deepEqual(routes[0], routes[1]);
  assert.notDeepEqual(routes[0], routes[2]);
  assert.ok(routes[0].at(-1).x > 30000);
});

test('les étoiles exigent une arrivée et peuvent être obtenues sur plusieurs essais', () => {
  const course = courses[0];
  const fast = { ...run, courseIndex: 0, elapsed: course.seconds, pickups: 0 };
  const slow = { ...fast, elapsed: 40, pickups: course.bones };
  const saves = new SaveSystem();
  assert.equal(saves.recordRun(slow, '', 'fall').stars, 0);
  assert.equal(saves.recordRun(fast, '', 'finish').stars, 2);
  assert.equal(new SaveSystem().recordRun(slow, '', 'finish').stars, 3);
  const loaded = new SaveSystem();
  assert.equal(loaded.getSnapshot().medals[0].time, course.seconds);
  assert.equal(starCount(course, loaded.getSnapshot().medals[0]), 3);
  assert.deepEqual(loaded.reset().medals, {});
});

test('la position visible des mouettes détermine les collisions', () => {
  const system = new CollectibleSystem();
  const bird = { type: 'seagull', bob: 0, x: 100, y: 120, r: 36 };
  const player = { x: 100, y: 225, r: 42 };
  assert.equal(system.findObstacleHits(player, [bird], 0).length, 0);
  assert.equal(system.findObstacleHits(player, [bird], Math.PI / 6).length, 1);
});

const still = { x: 0, y: 0 };

test('Veilleur · pause et recharge empêchent les doubles actions', () => {
  const game = new Grove(undefined, () => 0.42);
  game.startWave();
  game.rush({ x: 1, y: 0 });
  const position = { ...game.dog };
  game.rush({ x: 1, y: 0 });
  assert.deepEqual(game.dog, position);
  game.state = 'pause';
  game.bark();
  game.step(1, still);
  assert.equal(game.time, 0);
  assert.equal(game.howl, 0);
  assert.equal(game.dash, game.dashDelay);
});

test('Veilleur · le cristal tombe si Titan reste immobile', () => {
  const game = new Grove(undefined, () => 0.42);
  game.startWave();
  for (let i = 0; i < 3600 && game.state !== 'lost'; i++) {
    if (game.state === 'choice') game.startWave(game.choices[0]);
    game.step(1 / 60, still);
  }
  assert.equal(game.state, 'lost');
  assert.equal(game.hp, 0);
});

test('Veilleur · cinq vagues, quatre choix distincts et une reine', () => {
  const game = new Grove(undefined, () => 0.42);
  game.startWave();
  let queen = false;
  for (let i = 0; i < 12000; i++) {
    if (game.state === 'choice') {
      assert.equal(new Set(game.choices).size, 3);
      game.startWave(game.choices[0]);
    }
    if (game.state !== 'play') break;
    const urgency = s => (distance(s, center) - s.radius) / s.speed;
    const target = game.spirits.slice().sort((a, b) => urgency(a) - urgency(b))[0];
    queen ||= game.spirits.some(s => s.kind === 'queen');
    const direction = target ? { x: target.x - game.dog.x, y: target.y - game.dog.y } : still;
    if (target && distance(game.dog, target) > 220) game.rush(direction);
    if (target && distance(game.dog, target) < 190) game.bark();
    game.step(1 / 60, direction);
  }
  assert.equal(queen, true);
  assert.equal(new Set(game.picked).size, 4);
  assert.equal(game.state, 'won');
});
