import type { ChallengeDefinition, SeasonInfo } from './types.js';

export function getCurrentSeason(now = new Date()): SeasonInfo {
  const year = now.getUTCFullYear();
  const quarter = Math.floor(now.getUTCMonth() / 3) + 1;
  const startMonth = (quarter - 1) * 3;
  const startsAt = new Date(Date.UTC(year, startMonth, 1, 0, 0, 0));
  const endsAt = new Date(Date.UTC(year, startMonth + 3, 1, 0, 0, 0));

  const themes = [
    { name: 'Season of Cyber Solstice', badge: '⚡', accentColor: '#00f5d4', bonusMultiplier: 1.25 },
    { name: 'Season of Molten Fury', badge: '🌋', accentColor: '#ff5400', bonusMultiplier: 1.25 },
    { name: 'Season of Cosmic Eclipse', badge: '🌌', accentColor: '#a855f7', bonusMultiplier: 1.3 },
    { name: 'Season of Frost Sovereign', badge: '❄️', accentColor: '#38bdf8', bonusMultiplier: 1.25 },
  ];
  const theme = themes[(quarter - 1) % themes.length];

  return {
    id: `s${year}-q${quarter}`,
    name: theme.name,
    badge: theme.badge,
    accentColor: theme.accentColor,
    xpMultiplier: theme.bonusMultiplier,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    daysRemaining: Math.max(1, Math.ceil((endsAt.getTime() - now.getTime()) / 86400000)),
  };
}

export function getSeasonalChallenges(now = new Date()): ChallengeDefinition[] {
  const season = getCurrentSeason(now);
  return [
    {
      id: `${season.id}-limited-neon-blitz`,
      title: `${season.name}: Neon Blitz`,
      description: 'Limited-Time Event: Collect 30 apples in 65s with +25% Seasonal XP.',
      kind: 'seasonal_event',
      mapId: 'neon-cyber',
      targetApples: 30,
      timeLimitSec: 65,
      speedPreset: 'fast',
      obstaclePreset: 'pillars',
      xpReward: 480,
      coinReward: 260,
      badgeIcon: season.badge,
      expiresAt: season.endsAt,
    },
    {
      id: `${season.id}-limited-survival-trial`,
      title: `${season.name}: Core Overdrive`,
      description: 'Limited-Time Event: Score 600+ pts on Retro Arcade before time runs out.',
      kind: 'seasonal_event',
      mapId: 'retro-arcade',
      targetScore: 600,
      timeLimitSec: 95,
      speedPreset: 'hyper',
      obstaclePreset: 'scattered',
      xpReward: 620,
      coinReward: 340,
      badgeIcon: '🔥',
      expiresAt: season.endsAt,
    },
  ];
}
