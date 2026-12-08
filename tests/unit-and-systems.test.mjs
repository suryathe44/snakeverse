import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMultiplayerEloDeltas,
  getCurrentSeason,
  getRankTier,
  getSeasonalChallenges,
} from '../shared/dist/index.js';
import { validateMatchSubmission } from '../server/dist/db/storage.js';
import { GameRoom } from '../server/dist/game/GameRoom.js';

test('ELO calculation rewards winner and penalizes lower placement symmetrically', () => {
  const deltas = computeMultiplayerEloDeltas([
    { playerId: 'p1', elo: 1000, placement: 1 },
    { playerId: 'p2', elo: 1000, placement: 2 },
  ]);
  assert.equal(deltas.p1, 16);
  assert.equal(deltas.p2, -16);
});

test('Rank tier mapping covers Bronze through Grandmaster', () => {
  assert.equal(getRankTier(900), 'Bronze');
  assert.equal(getRankTier(1100), 'Silver');
  assert.equal(getRankTier(1250), 'Gold');
  assert.equal(getRankTier(1500), 'Platinum');
  assert.equal(getRankTier(1700), 'Diamond');
  assert.equal(getRankTier(2000), 'Master');
  assert.equal(getRankTier(2300), 'Grandmaster');
});

test('Seasonal events & limited-time challenges generate valid active season', () => {
  const season = getCurrentSeason(new Date('2026-12-08T10:00:00Z'));
  assert.ok(season.id.startsWith('s2026-'));
  assert.ok(season.xpMultiplier >= 1.2);
  const challenges = getSeasonalChallenges(new Date('2026-12-08T10:00:00Z'));
  assert.ok(challenges.length >= 2);
  assert.equal(challenges[0].kind, 'seasonal_event');
});

test('Server-side validation blocks forged or impossible solo scores', () => {
  const valid = validateMatchSubmission({
    mode: 'classic',
    mapId: 'neon-cyber',
    score: 420,
    length: 28,
    kills: 0,
    durationSec: 60,
  });
  assert.equal(valid.valid, true);

  const impossibleRate = validateMatchSubmission({
    mode: 'classic',
    mapId: 'neon-cyber',
    score: 99999,
    length: 20,
    kills: 0,
    durationSec: 5,
  });
  assert.equal(impossibleRate.valid, false);

  const invalidMap = validateMatchSubmission({
    mode: 'classic',
    mapId: 'fake-map',
    score: 100,
    length: 10,
    kills: 0,
    durationSec: 20,
  });
  assert.equal(invalidMap.valid, false);
});

test('GameRoom enforces zero bots in ranked mode and computes ELO deltas on completion', () => {
  let endPayload = null;
  const room = new GameRoom(
    'unit-ranked-1',
    {
      mode: 'ranked',
      subMode: 'arena',
      mapId: 'neon-cyber',
      arenaSize: 'small',
      maxPlayers: 10,
      isPrivate: false,
      isRanked: true,
      allowBots: true, // Should be overridden to false in ranked
      botCount: 5,
      matchDurationSec: 120,
    },
    () => {},
    (payload) => {
      endPayload = payload;
    },
  );
  room.destroy();

  const custom = { skinId: 'cyber-neon', trailId: 'neon-pulse', foodSkinId: 'energy-orb' };
  const s1 = room.addOrReconnectPlayer('u1', 'PlayerOne', custom, undefined, false, false, undefined, 1100);
  const s2 = room.addOrReconnectPlayer('u2', 'PlayerTwo', custom, undefined, false, false, undefined, 1000);
  assert.ok(s1 && s2);
  assert.equal(room.buildSnapshot().snakes.some((s) => s.isBot), false, 'Ranked room must have zero bots');

  s1.score = 300;
  s2.score = 120;
  room.forceEndForValidation();
  assert.ok(endPayload);
  const p1Res = endPayload.snakes.find((s) => s.playerId === 'u1');
  const p2Res = endPayload.snakes.find((s) => s.playerId === 'u2');
  assert.ok(p1Res.eloDelta > 0);
  assert.ok(p2Res.eloDelta < 0);
});
