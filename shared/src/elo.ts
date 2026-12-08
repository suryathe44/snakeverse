import type { RankTier } from './types.js';

export interface RankTierInfo {
  tier: RankTier;
  minElo: number;
  color: string;
  badge: string;
}

export const RANK_TIERS: RankTierInfo[] = [
  { tier: 'Bronze', minElo: 0, color: '#cd7f32', badge: '🥉' },
  { tier: 'Silver', minElo: 1050, color: '#cbd5e1', badge: '🥈' },
  { tier: 'Gold', minElo: 1200, color: '#facc15', badge: '🥇' },
  { tier: 'Platinum', minElo: 1400, color: '#22d3ee', badge: '💠' },
  { tier: 'Diamond', minElo: 1650, color: '#60a5fa', badge: '💎' },
  { tier: 'Master', minElo: 1900, color: '#c084fc', badge: '🔮' },
  { tier: 'Grandmaster', minElo: 2200, color: '#f43f5e', badge: '👑' },
];

export function getRankTierInfo(elo: number): RankTierInfo {
  for (let i = RANK_TIERS.length - 1; i >= 0; i--) {
    if (elo >= RANK_TIERS[i].minElo) {
      return RANK_TIERS[i];
    }
  }
  return RANK_TIERS[0];
}

export function getRankTier(elo: number): RankTier {
  return getRankTierInfo(elo).tier;
}

/**
 * Pairwise multiplayer ELO update based on final match placement.
 * Higher placements score 1.0 against lower placements and 0.5 on ties.
 */
export function computeMultiplayerEloDeltas(
  participants: Array<{ playerId: string; elo: number; placement: number }>,
): Record<string, number> {
  const deltas: Record<string, number> = {};
  if (participants.length < 2) {
    for (const p of participants) deltas[p.playerId] = 0;
    return deltas;
  }

  const n = participants.length;
  for (const p of participants) {
    let totalDelta = 0;
    const k = p.elo >= 2000 ? 24 : 32;
    for (const opp of participants) {
      if (opp.playerId === p.playerId) continue;
      const expected = 1 / (1 + Math.pow(10, (opp.elo - p.elo) / 400));
      const actual = p.placement < opp.placement ? 1 : p.placement > opp.placement ? 0 : 0.5;
      totalDelta += k * (actual - expected);
    }
    // Scale by (n - 1) so multi-player lobbies don't inflate ELO excessively
    deltas[p.playerId] = Math.round(totalDelta / (n - 1));
  }
  return deltas;
}
