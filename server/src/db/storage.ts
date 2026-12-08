import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { createClient, type RedisClientType } from 'redis';
import {
  ACHIEVEMENTS,
  INITIAL_UNLOCKED_MAPS,
  MAP_THEMES,
  MISSIONS,
  getCurrentSeason,
  getRankTier,
  xpRequiredForLevel,
  type GameModeId,
  type GlobalLeaderboardRow,
  type GlobalTournament,
  type MapId,
  type MatchReplay,
  type MatchReplayMeta,
  type MatchResultSummary,
  type PlayerProfile,
} from '@snakeverse/shared';

interface LocalDatabase {
  players: Record<string, PlayerProfile>;
  leaderboard: GlobalLeaderboardRow[];
  friends: Record<string, string[]>;
  replays: MatchReplay[];
  tournaments: GlobalTournament[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'snakeverse-db.json');

const VALID_MODES = new Set<GameModeId>([
  'classic',
  'arena',
  'battle_royale',
  'team',
  'friends',
  'infinite',
  'challenge',
  'ranked',
  'tournament',
]);

function createDefaultTournaments(): GlobalTournament[] {
  const now = Date.now();
  const season = getCurrentSeason();
  return [
    {
      id: `tourney-${season.id}-grand-arena`,
      title: 'Snakeverse Grand Championship',
      description: 'Global Arena points tournament. Top players earn massive Coins, XP & Glory.',
      mode: 'arena',
      mapId: 'neon-cyber',
      status: 'active',
      startsAt: new Date(now - 3600000).toISOString(),
      endsAt: new Date(now + 7 * 86400000).toISOString(),
      prizeCoins: 2500,
      prizeXp: 1500,
      maxPlayers: 128,
      entries: [],
    },
    {
      id: `tourney-${season.id}-royale-open`,
      title: 'Volcanic Battle Royale Cup',
      description: 'High-stakes Battle Royale survival circuit on Lava World.',
      mode: 'battle_royale',
      mapId: 'lava-world',
      status: 'active',
      startsAt: new Date(now - 1800000).toISOString(),
      endsAt: new Date(now + 5 * 86400000).toISOString(),
      prizeCoins: 2000,
      prizeXp: 1200,
      maxPlayers: 128,
      entries: [],
    },
    {
      id: `tourney-${season.id}-cosmic-teams`,
      title: 'Cosmic Squad Clash',
      description: 'Team Snake championship across Space Arena.',
      mode: 'team',
      mapId: 'space-arena',
      status: 'upcoming',
      startsAt: new Date(now + 86400000).toISOString(),
      endsAt: new Date(now + 10 * 86400000).toISOString(),
      prizeCoins: 1800,
      prizeXp: 1000,
      maxPlayers: 64,
      entries: [],
    },
  ];
}

function createDefaultProfile(playerId: string, username?: string): PlayerProfile {
  return {
    playerId,
    username: (username || `Viper_${playerId.slice(-4)}`).slice(0, 18),
    level: 1,
    xp: 0,
    xpToNext: xpRequiredForLevel(1),
    coins: 150,
    elo: 1000,
    rankTier: getRankTier(1000),
    rankedWins: 0,
    rankedMatches: 0,
    selectedSkin: 'cyber-neon',
    selectedTrail: 'neon-pulse',
    selectedFoodSkin: 'energy-orb',
    customPrimaryColor: '#00f5d4',
    customSecondaryColor: '#f72585',
    unlockedSkins: ['cyber-neon', 'emerald-viper', 'custom-chroma'],
    unlockedTrails: ['none', 'neon-pulse'],
    unlockedFoodSkins: ['energy-orb', 'arcade-apple'],
    unlockedMaps: [...INITIAL_UNLOCKED_MAPS],
    achievements: [],
    completedMissions: [],
    dailyStreak: 0,
    lastDailyClaimDate: null,
    stats: {
      gamesPlayed: 0,
      wins: 0,
      totalKills: 0,
      totalFoodEaten: 0,
      bestClassicScore: 0,
      bestArenaScore: 0,
      bestInfiniteScore: 0,
      bestBattleRoyaleRank: null,
      totalPlayTimeSec: 0,
    },
    matchHistory: [],
  };
}

function hydrateProfile(p: PlayerProfile): PlayerProfile {
  if (typeof p.elo !== 'number' || !Number.isFinite(p.elo)) p.elo = 1000;
  p.rankTier = getRankTier(p.elo);
  if (typeof p.rankedWins !== 'number') p.rankedWins = 0;
  if (typeof p.rankedMatches !== 'number') p.rankedMatches = 0;
  p.xpToNext = xpRequiredForLevel(p.level);
  return p;
}

export function validateMatchSubmission(input: {
  mode: GameModeId;
  mapId: MapId;
  score: number;
  length: number;
  kills: number;
  durationSec: number;
  foodEaten?: number;
}): { valid: boolean; reason?: string } {
  if (!VALID_MODES.has(input.mode)) {
    return { valid: false, reason: 'Invalid game mode.' };
  }
  if (!MAP_THEMES[input.mapId]) {
    return { valid: false, reason: 'Invalid map ID.' };
  }
  if (!Number.isFinite(input.score) || input.score < 0 || input.score > 250000) {
    return { valid: false, reason: 'Score out of valid bounds.' };
  }
  if (!Number.isFinite(input.durationSec) || input.durationSec < 1 || input.durationSec > 14400) {
    return { valid: false, reason: 'Duration out of valid bounds.' };
  }
  // Competitive anti-cheat plausibility check on client-reported solo runs
  const maxPlausibleScore = input.durationSec * 140 + 350;
  if ((input.mode === 'classic' || input.mode === 'infinite' || input.mode === 'challenge') && input.score > maxPlausibleScore) {
    return { valid: false, reason: 'Score exceeds plausible rate validation.' };
  }
  if (input.length < 1 || input.length > 2500) {
    return { valid: false, reason: 'Length out of valid bounds.' };
  }
  if (input.kills < 0 || input.kills > 500) {
    return { valid: false, reason: 'Kills out of valid bounds.' };
  }
  return { valid: true };
}

export class StorageService {
  private pgPool: Pool | null = null;
  private redis: RedisClientType | null = null;
  private localDb: LocalDatabase = {
    players: {},
    leaderboard: [],
    friends: {},
    replays: [],
    tournaments: createDefaultTournaments(),
  };
  private usePg = false;

  async init(): Promise<void> {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DATA_FILE)) {
      try {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LocalDatabase>;
        this.localDb = {
          players: parsed.players || {},
          leaderboard: parsed.leaderboard || [],
          friends: parsed.friends || {},
          replays: parsed.replays || [],
          tournaments: parsed.tournaments && parsed.tournaments.length > 0 ? parsed.tournaments : createDefaultTournaments(),
        };
      } catch {
        this.localDb = {
          players: {},
          leaderboard: [],
          friends: {},
          replays: [],
          tournaments: createDefaultTournaments(),
        };
      }
    }

    if (process.env.DATABASE_URL) {
      try {
        this.pgPool = new Pool({ connectionString: process.env.DATABASE_URL });
        await this.pgPool.query('SELECT 1');
        const schemaPath = path.resolve(process.cwd(), 'db', 'schema.sql');
        if (fs.existsSync(schemaPath)) {
          await this.pgPool.query(fs.readFileSync(schemaPath, 'utf8'));
        }
        this.usePg = true;
        console.log('[Storage] Connected to PostgreSQL');
      } catch (err) {
        console.warn('[Storage] PostgreSQL unavailable, using local JSON persistence:', (err as Error).message);
        this.pgPool = null;
        this.usePg = false;
      }
    } else {
      console.log('[Storage] Using local persistent JSON database:', DATA_FILE);
    }

    if (process.env.REDIS_URL) {
      try {
        this.redis = createClient({ url: process.env.REDIS_URL });
        await this.redis.connect();
        console.log('[Storage] Connected to Redis');
      } catch (err) {
        console.warn('[Storage] Redis unavailable, using in-memory pub/cache:', (err as Error).message);
        this.redis = null;
      }
    }
  }

  private saveLocal(): void {
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(this.localDb, null, 2), 'utf8');
    } catch (err) {
      console.error('[Storage] Failed saving local DB:', err);
    }
  }

  async getOrCreateProfile(playerId: string, username?: string): Promise<PlayerProfile> {
    if (this.usePg && this.pgPool) {
      const res = await this.pgPool.query('SELECT * FROM players WHERE player_id = $1', [playerId]);
      if (res.rows.length > 0) {
        const r = res.rows[0];
        const historyRes = await this.pgPool.query(
          'SELECT * FROM match_history WHERE player_id = $1 ORDER BY created_at DESC LIMIT 20',
          [playerId],
        );
        const elo = typeof r.elo === 'number' ? r.elo : 1000;
        const profile: PlayerProfile = hydrateProfile({
          playerId: r.player_id,
          username: username && username.trim() ? username.trim().slice(0, 18) : r.username,
          level: r.level,
          xp: r.xp,
          xpToNext: xpRequiredForLevel(r.level),
          coins: r.coins,
          elo,
          rankTier: getRankTier(elo),
          rankedWins: r.ranked_wins ?? 0,
          rankedMatches: r.ranked_matches ?? 0,
          selectedSkin: r.selected_skin,
          selectedTrail: r.selected_trail,
          selectedFoodSkin: r.selected_food_skin,
          customPrimaryColor: r.custom_primary_color,
          customSecondaryColor: r.custom_secondary_color,
          unlockedSkins: r.unlocked_skins,
          unlockedTrails: r.unlocked_trails,
          unlockedFoodSkins: r.unlocked_food_skins,
          unlockedMaps: r.unlocked_maps,
          achievements: r.achievements,
          completedMissions: r.completed_missions,
          dailyStreak: r.daily_streak,
          lastDailyClaimDate: r.last_daily_claim_date,
          stats: r.stats,
          matchHistory: historyRes.rows.map((h: Record<string, any>) => ({
            matchId: h.match_id,
            mode: h.mode,
            mapId: h.map_id,
            score: h.score,
            length: h.length,
            kills: h.kills,
            placement: h.placement ?? undefined,
            durationSec: h.duration_sec,
            won: h.won,
            xpEarned: h.xp_earned,
            coinsEarned: h.coins_earned,
            timestamp: new Date(h.created_at).getTime(),
          })),
        });
        if (username && username.trim() && username.trim() !== r.username) {
          await this.saveProfile(profile);
        }
        return profile;
      }
      const created = createDefaultProfile(playerId, username);
      await this.saveProfile(created);
      return created;
    }

    if (!this.localDb.players[playerId]) {
      this.localDb.players[playerId] = createDefaultProfile(playerId, username);
      this.saveLocal();
    } else {
      hydrateProfile(this.localDb.players[playerId]);
      if (username && username.trim()) {
        this.localDb.players[playerId].username = username.trim().slice(0, 18);
        this.saveLocal();
      }
    }
    return this.localDb.players[playerId];
  }

  async saveProfile(profile: PlayerProfile): Promise<void> {
    hydrateProfile(profile);
    if (this.usePg && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO players (
          player_id, username, level, xp, coins, elo, rank_tier, ranked_wins, ranked_matches,
          selected_skin, selected_trail, selected_food_skin,
          custom_primary_color, custom_secondary_color,
          unlocked_skins, unlocked_trails, unlocked_food_skins, unlocked_maps,
          achievements, completed_missions, daily_streak, last_daily_claim_date, stats, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,$19::jsonb,$20::jsonb,$21,$22,$23::jsonb,NOW())
        ON CONFLICT (player_id) DO UPDATE SET
          username=EXCLUDED.username, level=EXCLUDED.level, xp=EXCLUDED.xp, coins=EXCLUDED.coins,
          elo=EXCLUDED.elo, rank_tier=EXCLUDED.rank_tier, ranked_wins=EXCLUDED.ranked_wins, ranked_matches=EXCLUDED.ranked_matches,
          selected_skin=EXCLUDED.selected_skin, selected_trail=EXCLUDED.selected_trail,
          selected_food_skin=EXCLUDED.selected_food_skin,
          custom_primary_color=EXCLUDED.custom_primary_color,
          custom_secondary_color=EXCLUDED.custom_secondary_color,
          unlocked_skins=EXCLUDED.unlocked_skins, unlocked_trails=EXCLUDED.unlocked_trails,
          unlocked_food_skins=EXCLUDED.unlocked_food_skins, unlocked_maps=EXCLUDED.unlocked_maps,
          achievements=EXCLUDED.achievements, completed_missions=EXCLUDED.completed_missions,
          daily_streak=EXCLUDED.daily_streak, last_daily_claim_date=EXCLUDED.last_daily_claim_date,
          stats=EXCLUDED.stats, updated_at=NOW()`,
        [
          profile.playerId,
          profile.username,
          profile.level,
          profile.xp,
          profile.coins,
          profile.elo,
          profile.rankTier,
          profile.rankedWins,
          profile.rankedMatches,
          profile.selectedSkin,
          profile.selectedTrail,
          profile.selectedFoodSkin,
          profile.customPrimaryColor,
          profile.customSecondaryColor,
          JSON.stringify(profile.unlockedSkins),
          JSON.stringify(profile.unlockedTrails),
          JSON.stringify(profile.unlockedFoodSkins),
          JSON.stringify(profile.unlockedMaps),
          JSON.stringify(profile.achievements),
          JSON.stringify(profile.completedMissions),
          profile.dailyStreak,
          profile.lastDailyClaimDate,
          JSON.stringify(profile.stats),
        ],
      );
      return;
    }

    this.localDb.players[profile.playerId] = profile;
    for (const row of this.localDb.leaderboard) {
      if (row.playerId === profile.playerId) {
        row.username = profile.username;
        row.level = profile.level;
        row.elo = profile.elo;
        row.rankTier = profile.rankTier;
      }
    }
    this.saveLocal();
  }

  private applyXpAndRewards(profile: PlayerProfile, xpGain: number, coinGain: number): void {
    profile.xp += xpGain;
    profile.coins += coinGain;
    while (profile.xp >= xpRequiredForLevel(profile.level)) {
      profile.xp -= xpRequiredForLevel(profile.level);
      profile.level += 1;
      profile.coins += 50;
    }
    profile.xpToNext = xpRequiredForLevel(profile.level);
  }

  async recordMatchResult(
    playerId: string,
    username: string,
    input: Omit<MatchResultSummary, 'xpEarned' | 'coinsEarned' | 'timestamp' | 'unlockedAchievements'> & {
      foodEaten?: number;
      isRanked?: boolean;
    },
  ): Promise<{ profile: PlayerProfile; summary: MatchResultSummary }> {
    const profile = await this.getOrCreateProfile(playerId, username);
    const season = getCurrentSeason();

    const rawXp = Math.max(25, Math.min(800, Math.round(input.score * 0.35 + input.kills * 45 + (input.won ? 120 : 20))));
    const baseXp = Math.round(rawXp * season.xpMultiplier);
    const baseCoins = Math.max(15, Math.min(400, Math.round(input.score * 0.12 + input.kills * 20 + (input.won ? 60 : 10))));

    profile.stats.gamesPlayed += 1;
    if (input.won) profile.stats.wins += 1;
    profile.stats.totalKills += input.kills;
    profile.stats.totalFoodEaten += input.foodEaten ?? Math.max(1, Math.round(input.score / 10));
    profile.stats.totalPlayTimeSec += input.durationSec;

    if (input.isRanked || input.mode === 'ranked') {
      profile.rankedMatches += 1;
      if (input.won) profile.rankedWins += 1;
      if (typeof input.eloDelta === 'number') {
        profile.elo = Math.max(100, profile.elo + input.eloDelta);
        profile.rankTier = getRankTier(profile.elo);
      }
    }

    if (input.mode === 'classic' && input.score > profile.stats.bestClassicScore) {
      profile.stats.bestClassicScore = input.score;
    }
    if ((input.mode === 'arena' || input.mode === 'team' || input.mode === 'friends' || input.mode === 'ranked' || input.mode === 'tournament') && input.score > profile.stats.bestArenaScore) {
      profile.stats.bestArenaScore = input.score;
    }
    if (input.mode === 'infinite' && input.score > profile.stats.bestInfiniteScore) {
      profile.stats.bestInfiniteScore = input.score;
    }
    if (input.mode === 'battle_royale' && input.placement) {
      if (profile.stats.bestBattleRoyaleRank === null || input.placement < profile.stats.bestBattleRoyaleRank) {
        profile.stats.bestBattleRoyaleRank = input.placement;
      }
    }

    let bonusXp = 0;
    let bonusCoins = 0;
    const unlockedAchievements: string[] = [];

    const tryUnlockAchievement = (id: string, condition: boolean) => {
      if (condition && !profile.achievements.includes(id)) {
        const def = ACHIEVEMENTS.find((a) => a.id === id);
        if (def) {
          profile.achievements.push(id);
          unlockedAchievements.push(id);
          bonusXp += def.xpReward;
          bonusCoins += def.coinReward;
        }
      }
    };

    tryUnlockAchievement('first_bite', profile.stats.gamesPlayed >= 1);
    tryUnlockAchievement('hunter_5', profile.stats.totalKills >= 5);
    tryUnlockAchievement('classic_500', profile.stats.bestClassicScore >= 500);
    tryUnlockAchievement('survivor_royale', input.won && (input.mode === 'battle_royale' || input.mode === 'arena' || input.mode === 'ranked'));
    tryUnlockAchievement('feast_250', profile.stats.totalFoodEaten >= 250);
    tryUnlockAchievement('infinite_1000', profile.stats.bestInfiniteScore >= 1000);

    for (const mission of MISSIONS) {
      if (!profile.completedMissions.includes(mission.id)) {
        const val = profile.stats[mission.metric];
        if (typeof val === 'number' && val >= mission.target) {
          profile.completedMissions.push(mission.id);
          bonusXp += mission.xpReward;
          bonusCoins += mission.coinReward;
        }
      }
    }

    const totalXp = baseXp + bonusXp;
    const totalCoins = baseCoins + bonusCoins;
    this.applyXpAndRewards(profile, totalXp, totalCoins);

    const summary: MatchResultSummary = {
      matchId: input.matchId,
      mode: input.mode,
      mapId: input.mapId,
      score: input.score,
      length: input.length,
      kills: input.kills,
      placement: input.placement,
      durationSec: input.durationSec,
      won: input.won,
      xpEarned: totalXp,
      coinsEarned: totalCoins,
      eloDelta: input.eloDelta,
      newElo: profile.elo,
      replayId: input.replayId,
      tournamentId: input.tournamentId,
      timestamp: Date.now(),
      unlockedAchievements,
    };

    profile.matchHistory = [summary, ...profile.matchHistory].slice(0, 25);
    await this.saveProfile(profile);

    const lbRow: GlobalLeaderboardRow = {
      playerId: profile.playerId,
      username: profile.username,
      level: profile.level,
      elo: profile.elo,
      rankTier: profile.rankTier,
      mode: input.isRanked ? 'ranked' : input.mode,
      score: input.score,
      kills: input.kills,
      mapId: input.mapId,
      achievedAt: new Date().toISOString(),
    };

    if (this.usePg && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO match_history (match_id, player_id, mode, map_id, score, length, kills, placement, duration_sec, won, xp_earned, coins_earned)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
        [
          summary.matchId,
          profile.playerId,
          summary.mode,
          summary.mapId,
          summary.score,
          summary.length,
          summary.kills,
          summary.placement ?? null,
          summary.durationSec,
          summary.won,
          summary.xpEarned,
          summary.coinsEarned,
        ],
      );
      await this.pgPool.query(
        `INSERT INTO leaderboard_entries (player_id, username, level, mode, score, kills, map_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [lbRow.playerId, lbRow.username, lbRow.level, lbRow.mode, lbRow.score, lbRow.kills, lbRow.mapId],
      );
    } else {
      this.localDb.leaderboard.push(lbRow);
      this.localDb.leaderboard.sort((a, b) => b.score - a.score);
      this.localDb.leaderboard = this.localDb.leaderboard.slice(0, 400);
      this.saveLocal();
    }

    if (this.redis) {
      try {
        await this.redis.del(`lb:${input.mode}`);
        await this.redis.del('lb:all');
        await this.redis.del('lb:ranked');
      } catch {
        // ignore cache invalidation error
      }
    }

    return { profile, summary };
  }

  async claimDailyReward(playerId: string): Promise<{ profile: PlayerProfile; claimed: boolean; rewardCoins: number; rewardXp: number }> {
    const profile = await this.getOrCreateProfile(playerId);
    const today = new Date().toISOString().slice(0, 10);
    if (profile.lastDailyClaimDate === today) {
      return { profile, claimed: false, rewardCoins: 0, rewardXp: 0 };
    }
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    profile.dailyStreak = profile.lastDailyClaimDate === yesterday ? profile.dailyStreak + 1 : 1;
    profile.lastDailyClaimDate = today;

    const rewardCoins = 75 + Math.min(profile.dailyStreak, 7) * 25;
    const rewardXp = 100 + Math.min(profile.dailyStreak, 7) * 35;
    this.applyXpAndRewards(profile, rewardXp, rewardCoins);
    await this.saveProfile(profile);
    return { profile, claimed: true, rewardCoins, rewardXp };
  }

  async getLeaderboard(mode = 'all', limit = 30): Promise<GlobalLeaderboardRow[]> {
    if (this.redis) {
      try {
        const cached = await this.redis.get(`lb:${mode}`);
        if (cached) return JSON.parse(cached) as GlobalLeaderboardRow[];
      } catch {
        // ignore
      }
    }

    let rows: GlobalLeaderboardRow[] = [];
    if (mode === 'ranked') {
      if (this.usePg && this.pgPool) {
        const res = await this.pgPool.query(
          'SELECT player_id, username, level, elo, rank_tier, ranked_wins, stats FROM players WHERE ranked_matches > 0 ORDER BY elo DESC LIMIT $1',
          [limit],
        );
        rows = res.rows.map((r: Record<string, any>) => ({
          playerId: r.player_id,
          username: r.username,
          level: r.level,
          elo: r.elo ?? 1000,
          rankTier: getRankTier(r.elo ?? 1000),
          mode: 'ranked',
          score: r.elo ?? 1000,
          kills: r.stats?.totalKills ?? 0,
          mapId: 'neon-cyber',
          achievedAt: new Date().toISOString(),
        }));
      } else {
        rows = Object.values(this.localDb.players)
          .filter((p) => (p.rankedMatches || 0) > 0)
          .sort((a, b) => (b.elo || 1000) - (a.elo || 1000))
          .slice(0, limit)
          .map((p) => ({
            playerId: p.playerId,
            username: p.username,
            level: p.level,
            elo: p.elo,
            rankTier: p.rankTier,
            mode: 'ranked',
            score: p.elo,
            kills: p.stats.totalKills,
            mapId: 'neon-cyber',
            achievedAt: new Date().toISOString(),
          }));
      }
    } else if (this.usePg && this.pgPool) {
      const q =
        mode === 'all'
          ? 'SELECT DISTINCT ON (player_id) player_id, username, level, mode, score, kills, map_id, achieved_at FROM leaderboard_entries ORDER BY player_id, score DESC'
          : 'SELECT DISTINCT ON (player_id) player_id, username, level, mode, score, kills, map_id, achieved_at FROM leaderboard_entries WHERE mode = $1 ORDER BY player_id, score DESC';
      const res = mode === 'all' ? await this.pgPool.query(q) : await this.pgPool.query(q, [mode]);
      rows = res.rows
        .map((r: Record<string, any>) => ({
          playerId: r.player_id,
          username: r.username,
          level: r.level,
          mode: r.mode,
          score: r.score,
          kills: r.kills,
          mapId: r.map_id,
          achievedAt: new Date(r.achieved_at).toISOString(),
        }))
        .sort((a: GlobalLeaderboardRow, b: GlobalLeaderboardRow) => b.score - a.score)
        .slice(0, limit);
    } else {
      const bestByPlayer = new Map<string, GlobalLeaderboardRow>();
      for (const r of this.localDb.leaderboard) {
        if (mode !== 'all' && r.mode !== mode) continue;
        const prev = bestByPlayer.get(r.playerId);
        if (!prev || r.score > prev.score) {
          const prof = this.localDb.players[r.playerId];
          bestByPlayer.set(r.playerId, {
            ...r,
            username: prof?.username || r.username,
            level: prof?.level || r.level,
            elo: prof?.elo ?? r.elo,
            rankTier: prof?.rankTier ?? r.rankTier,
          });
        }
      }
      rows = Array.from(bestByPlayer.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
    }

    if (this.redis) {
      try {
        await this.redis.setEx(`lb:${mode}`, 10, JSON.stringify(rows));
      } catch {
        // ignore
      }
    }
    return rows;
  }

  async getFriendsLeaderboard(playerId: string): Promise<GlobalLeaderboardRow[]> {
    const friendIds = new Set([playerId, ...(this.localDb.friends[playerId] || [])]);
    const all = await this.getLeaderboard('all', 200);
    const bestByPlayer = new Map<string, GlobalLeaderboardRow>();
    for (const row of all) {
      if (!friendIds.has(row.playerId)) continue;
      const prev = bestByPlayer.get(row.playerId);
      if (!prev || row.score > prev.score) {
        bestByPlayer.set(row.playerId, row);
      }
    }
    return Array.from(bestByPlayer.values()).sort((a, b) => b.score - a.score);
  }

  async addFriend(playerId: string, friendCodeOrId: string): Promise<string[]> {
    const list = this.localDb.friends[playerId] || [];
    if (friendCodeOrId && friendCodeOrId !== playerId && !list.includes(friendCodeOrId)) {
      list.push(friendCodeOrId);
      this.localDb.friends[playerId] = list;
      this.saveLocal();
    }
    return list;
  }

  // Replays
  async saveReplay(replay: MatchReplay): Promise<void> {
    if (this.usePg && this.pgPool) {
      const meta: MatchReplayMeta = {
        replayId: replay.replayId,
        roomId: replay.roomId,
        mode: replay.mode,
        mapId: replay.mapId,
        isRanked: replay.isRanked,
        tournamentId: replay.tournamentId,
        arenaWidth: replay.arenaWidth,
        arenaHeight: replay.arenaHeight,
        durationSec: replay.durationSec,
        recordedAt: replay.recordedAt,
        winnerName: replay.winnerName,
        playerNames: replay.playerNames,
        frameCount: replay.frameCount,
      };
      await this.pgPool.query(
        'INSERT INTO match_replays (replay_id, meta, payload) VALUES ($1, $2::jsonb, $3::jsonb) ON CONFLICT DO NOTHING',
        [replay.replayId, JSON.stringify(meta), JSON.stringify(replay)],
      );
      return;
    }

    this.localDb.replays.unshift(replay);
    this.localDb.replays = this.localDb.replays.slice(0, 35);
    this.saveLocal();
  }

  async listReplays(limit = 20): Promise<MatchReplayMeta[]> {
    if (this.usePg && this.pgPool) {
      const res = await this.pgPool.query(
        'SELECT meta FROM match_replays ORDER BY created_at DESC LIMIT $1',
        [limit],
      );
      return res.rows.map((r: Record<string, any>) => r.meta as MatchReplayMeta);
    }
    return this.localDb.replays.slice(0, limit).map((r) => ({
      replayId: r.replayId,
      roomId: r.roomId,
      mode: r.mode,
      mapId: r.mapId,
      isRanked: r.isRanked,
      tournamentId: r.tournamentId,
      arenaWidth: r.arenaWidth,
      arenaHeight: r.arenaHeight,
      durationSec: r.durationSec,
      recordedAt: r.recordedAt,
      winnerName: r.winnerName,
      playerNames: r.playerNames,
      frameCount: r.frameCount,
    }));
  }

  async getReplay(replayId: string): Promise<MatchReplay | null> {
    if (this.usePg && this.pgPool) {
      const res = await this.pgPool.query('SELECT payload FROM match_replays WHERE replay_id = $1', [replayId]);
      return res.rows.length > 0 ? (res.rows[0].payload as MatchReplay) : null;
    }
    return this.localDb.replays.find((r) => r.replayId === replayId) || null;
  }

  // Global Tournaments
  async listTournaments(): Promise<GlobalTournament[]> {
    if (this.usePg && this.pgPool) {
      const res = await this.pgPool.query('SELECT payload FROM global_tournaments');
      if (res.rows.length > 0) {
        return res.rows.map((r: Record<string, any>) => r.payload as GlobalTournament);
      }
      const defaults = createDefaultTournaments();
      for (const t of defaults) {
        await this.saveTournament(t);
      }
      return defaults;
    }
    return this.localDb.tournaments;
  }

  async getTournament(tournamentId: string): Promise<GlobalTournament | null> {
    const all = await this.listTournaments();
    return all.find((t) => t.id === tournamentId) || null;
  }

  private async saveTournament(t: GlobalTournament): Promise<void> {
    if (this.usePg && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO global_tournaments (tournament_id, payload, updated_at) VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (tournament_id) DO UPDATE SET payload=EXCLUDED.payload, updated_at=NOW()`,
        [t.id, JSON.stringify(t)],
      );
      return;
    }
    const idx = this.localDb.tournaments.findIndex((x) => x.id === t.id);
    if (idx >= 0) this.localDb.tournaments[idx] = t;
    else this.localDb.tournaments.push(t);
    this.saveLocal();
  }

  async joinTournament(tournamentId: string, profile: PlayerProfile): Promise<GlobalTournament | null> {
    const t = await this.getTournament(tournamentId);
    if (!t || t.status === 'completed') return null;
    if (!t.entries.some((e) => e.playerId === profile.playerId)) {
      if (t.entries.length >= t.maxPlayers) return t;
      t.entries.push({
        playerId: profile.playerId,
        username: profile.username,
        elo: profile.elo,
        points: 0,
        wins: 0,
        matchesPlayed: 0,
        bestScore: 0,
        totalKills: 0,
      });
      await this.saveTournament(t);
    }
    return t;
  }

  async recordTournamentMatch(
    tournamentId: string,
    participants: Array<{ playerId: string; name: string; elo: number; score: number; kills: number; won: boolean }>,
  ): Promise<GlobalTournament | null> {
    const t = await this.getTournament(tournamentId);
    if (!t) return null;
    for (const p of participants) {
      let entry = t.entries.find((e) => e.playerId === p.playerId);
      if (!entry) {
        entry = {
          playerId: p.playerId,
          username: p.name,
          elo: p.elo,
          points: 0,
          wins: 0,
          matchesPlayed: 0,
          bestScore: 0,
          totalKills: 0,
        };
        t.entries.push(entry);
      }
      entry.username = p.name;
      entry.elo = p.elo;
      entry.matchesPlayed += 1;
      if (p.won) entry.wins += 1;
      if (p.score > entry.bestScore) entry.bestScore = p.score;
      entry.totalKills += p.kills;
      entry.points += Math.round(p.score * 0.25 + p.kills * 35 + (p.won ? 150 : 25));
    }
    t.entries.sort((a, b) => b.points - a.points || b.bestScore - a.bestScore);
    await this.saveTournament(t);
    return t;
  }
}
