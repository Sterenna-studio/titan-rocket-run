import { GROUND_Y, START_X, WORLD_SCALE } from '../game/constants';
import type { ObstacleEntityKind, PlatformData, WorldEntity } from '../types/game';

type Feature = 'fork' | 'spring' | 'target' | 'boost' | ObstacleEntityKind;
type Section = [gap: number, width: number, elevation: number, feature?: Feature];

export interface Course {
  name: string;
  hint: string;
  bones: number;
  seconds: number;
  biome: number;
  sections: Section[];
}

export const courses: Course[] = [
  {
    name: 'Les remparts', biome: 0, bones: 34, seconds: 14,
    hint: 'Suis les os. Relâche le saut pour sauter moins haut.',
    sections: [
      [185, 940, 45], [210, 900, 85, 'target'], [190, 1080, 40, 'cable'],
      [200, 1050, 70, 'fork'], [220, 780, 110, 'boost'], [285, 990, 60, 'target'],
      [200, 920, 90, 'seagull'], [250, 800, 70], [230, 900, 90, 'target'],
    ],
  },
  {
    name: 'La canopée', biome: 1, bones: 54, seconds: 19,
    hint: 'Les tremplins roses propulsent Titan. Plonge sur les cibles dorées.',
    sections: [
      [220, 820, 55, 'target'], [250, 860, 110, 'fork'], [180, 640, 165, 'fork'],
      [205, 740, 100, 'gust'], [215, 540, 80, 'spring'], [370, 920, 190, 'target'],
      [245, 900, 130, 'menhir'], [265, 740, 90, 'boost'], [380, 880, 150, 'fork'],
      [210, 690, 180, 'seagull'], [195, 560, 110, 'spring'], [410, 940, 150, 'target'],
      [270, 660, 90, 'gust'], [280, 740, 115, 'target'],
    ],
  },
  {
    name: 'Les mégalithes', biome: 2, bones: 52, seconds: 24,
    hint: 'Aboie devant les obstacles. Garde assez de rocket pour les grands sauts.',
    sections: [
      [245, 870, 70, 'menhir'], [250, 640, 145, 'target'], [200, 570, 160, 'boost'],
      [420, 890, 110, 'cable'], [255, 750, 145, 'fork'], [300, 710, 200, 'fork'],
      [250, 620, 150, 'gust'], [225, 540, 80, 'spring'], [465, 760, 165, 'menhir'],
      [280, 660, 110, 'target'], [245, 620, 185, 'seagull'], [290, 730, 105, 'boost'],
      [440, 780, 170, 'fork'], [290, 670, 100, 'cable'], [245, 580, 80, 'spring'],
      [450, 730, 170, 'target'], [320, 750, 115, 'menhir'], [300, 640, 150, 'target'],
    ],
  },
];

export function finishX(course: Course): number {
  return course.sections.reduce((x, [gap, width]) => x + gap + width, 1160) + 580;
}

export function courseLength(course: Course): number {
  return Math.round((finishX(course) - START_X) * WORLD_SCALE);
}

export function buildCourse(course: Course, start: PlatformData) {
  const platforms = [start];
  const entities: WorldEntity[] = [];
  const add = (type: WorldEntity['type'], x: number, y: number, r: number, value = 0) => {
    const id = entities.length + 1;
    entities.push({ id, type, x, y, r, value, hit: false, grazed: false, bob: id * 0.6 });
  };
  const bones = (p: PlatformData, count: number) => {
    for (let i = 1; i <= count; i++) {
      add('bone', p.x + p.w * i / (count + 1), p.y - 62, 19, p.kind === 'bonus' ? 8 : 3);
    }
  };
  add('bone', 600, start.y - 62, 19, 3);
  add('bone', 785, start.y - 62, 19, 3);
  let previous = start;
  for (const [gap, w, elevation, feature] of course.sections) {
    const x = previous.x + previous.w + gap;
    const y = GROUND_Y - elevation;
    const platform: PlatformData = {
      x, y, w, id: platforms.length, h: 48,
      kind: feature === 'boost' ? 'boost' : 'normal',
      target: feature === 'target', spring: feature === 'spring',
    };
    platforms.push(platform);
    // A dotted arc marks the takeoff edge and the direction of the next landing.
    for (const t of [0, 0.5, 1]) {
      add('bone', x - gap + gap * t, previous.y + (y - previous.y) * t - 85 - 320 * t * (1 - t), 18, 4);
    }
    if (feature === 'fork') {
      const high: PlatformData = { id: platforms.length, x: x + 40, y: y - 215, w: w - 80, h: 26, kind: 'bonus' };
      platforms.push(high);
      bones(high, 5);
      add('menhir', x + w * 0.68, y - 55, 37);
    } else if (feature && feature !== 'boost' && feature !== 'spring' && feature !== 'target') {
      const height = { seagull: 168, gust: 106, cable: 24, menhir: 55, granny: 48 }[feature];
      add(feature, x + w * 0.65, y - height, 36);
    }
    bones(platform, 3);
    previous = platform;
  }
  platforms.push({ id: platforms.length, x: previous.x + previous.w, y: previous.y, w: 2400, h: 50, kind: 'path' });
  return { platforms, entities };
}

export interface MedalRecord {
  time: number;
  bones: boolean;
}

export function starCount(course: Course, record?: MedalRecord): number {
  return record ? 1 + Number(record.bones) + Number(record.time <= course.seconds) : 0;
}
