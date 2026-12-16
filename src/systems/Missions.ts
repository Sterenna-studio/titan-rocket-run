import type { RunStats } from '../types/game';

export const missions = [
  { stat: 'distance', icon: 'flag', name: 'Sur la piste', verb: 'Parcours', unit: 'm', targets: [150, 500, 1000, 2000] },
  { stat: 'pickups', icon: 'bone', name: 'Chasse aux os', verb: 'Ramasse', unit: 'os', targets: [10, 25, 50, 100] },
  { stat: 'bestCombo', icon: 'bolt', name: 'En série', verb: 'Atteins un combo de', unit: '', targets: [4, 8, 16, 32] },
] as const;

export type MissionProgress = Record<typeof missions[number]['stat'], number>;

export function readProgress(raw?: Partial<MissionProgress>): MissionProgress {
  const progress = { distance: 0, pickups: 0, bestCombo: 0 };
  for (const { stat } of missions) {
    const value = raw?.[stat];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) progress[stat] = value;
  }
  return progress;
}

export function rewardForTier(index: number): number {
  return 30 * (index + 1);
}

export function completeMissions(progress: MissionProgress, stats: RunStats): number {
  let bonus = 0;
  for (const { stat, targets } of missions) {
    const best = Math.max(progress[stat], Math.floor(stats[stat]));
    targets.forEach((target, index) => {
      if (progress[stat] < target && best >= target) bonus += rewardForTier(index);
    });
    progress[stat] = best;
  }
  return bonus;
}
