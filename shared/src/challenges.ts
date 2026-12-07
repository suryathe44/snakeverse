import type { ChallengeDefinition, MapId } from './types.js';

export const STATIC_CHALLENGES: ChallengeDefinition[] = [
  {
    id: 'time-trial-apple-dash',
    title: 'Hyper Apple Dash',
    description: 'Devour 25 apples within 60 seconds on Neon Cyber.',
    kind: 'time_trial',
    mapId: 'neon-cyber',
    targetApples: 25,
    timeLimitSec: 60,
    speedPreset: 'fast',
    obstaclePreset: 'pillars',
    xpReward: 250,
    coinReward: 140,
    badgeIcon: '⏱️',
  },
  {
    id: 'mission-lava-gauntlet',
    title: 'Volcanic Gauntlet',
    description: 'Score 450+ points navigating Lava World obstacles.',
    kind: 'mission',
    mapId: 'lava-world',
    targetScore: 450,
    speedPreset: 'normal',
    obstaclePreset: 'maze',
    xpReward: 320,
    coinReward: 180,
    badgeIcon: '🌋',
  },
  {
    id: 'mission-ice-precision',
    title: 'Glacier Precision',
    description: 'Eat 35 apples on Ice World at Hyper speed.',
    kind: 'mission',
    mapId: 'ice-world',
    targetApples: 35,
    speedPreset: 'hyper',
    obstaclePreset: 'scattered',
    xpReward: 400,
    coinReward: 240,
    badgeIcon: '❄️',
  },
  {
    id: 'weekly-space-tournament',
    title: 'Weekly Cosmic Cup',
    description: 'Post your highest score on Space Arena to climb the Weekly Tournament.',
    kind: 'weekly_tournament',
    mapId: 'space-arena',
    targetScore: 300,
    timeLimitSec: 90,
    speedPreset: 'fast',
    obstaclePreset: 'pillars',
    xpReward: 500,
    coinReward: 300,
    badgeIcon: '🚀',
  },
];

export function getDailyChallenge(date = new Date()): ChallengeDefinition {
  const key = date.toISOString().slice(0, 10);
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const maps: MapId[] = [
    'classic-grid',
    'neon-cyber',
    'lava-world',
    'ice-world',
    'jungle-arena',
    'space-arena',
    'candy-world',
    'retro-arcade',
  ];
  const mapId = maps[hash % maps.length];
  const targetApples = 20 + (hash % 4) * 5;
  const timeLimitSec = 65 + (hash % 3) * 15;
  return {
    id: `daily-${key}`,
    title: `Daily Circuit (${key})`,
    description: `Eat ${targetApples} apples in ${timeLimitSec}s on ${mapId.replace('-', ' ')}.`,
    kind: 'daily',
    mapId,
    targetApples,
    timeLimitSec,
    speedPreset: hash % 2 === 0 ? 'fast' : 'normal',
    obstaclePreset: hash % 3 === 0 ? 'maze' : 'pillars',
    xpReward: 350,
    coinReward: 200,
    badgeIcon: '📅',
  };
}
