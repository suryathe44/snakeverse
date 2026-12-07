import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { createClient, type RedisClientType } from 'redis';
import {
  ACHIEVEMENTS,
  INITIAL_UNLOCKED_MAPS,
  MISSIONS,
  xpRequiredForLevel,
  type GlobalLeaderboardRow,
  type MatchResultSummary,
  type PlayerProfile,
} from '@snakeverse/shared';

interface LocalDatabase {
  players: Record<string, PlayerProfile>;
  leaderboard: GlobalLeaderboardRow[];
  friends: Record<string, string[]>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'snakeverse-db.json');

function createDefaultProfile(playerId: string, username?: string): PlayerProfile {
  return {
    playerId,
    username: (username || `Viper_${playerId.slice(-4)}`).slice(0, 18),
    level: 1,
    xp: 0,
    xpToNext: xpRequiredForLevel(1),
    coins: 150,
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

export class StorageService {
  private pgPool: Pool | null = null;
  private redis: RedisClientType | null = null;
  private localDb: LocalDatabase = { players: {}, leaderboard: [], friends: {} };
  private usePg = false;

  async init(): Promise<void> {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DATA_FILE)) {
      try {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        this.localDb = JSON.parse(raw) as LocalDatabase;
      } catch {
        this.localDb = { players: {}, leaderboard: [], friends: {} };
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
        const profile: PlayerProfile = {
          playerId: r.player_id,
          username: username && username.trim() ? username.trim().slice(0, 18) : r.username,
          level: r.level,
          xp: r.xp,
          xpToNext: xpRequiredForLevel(r.level),
          coins: r.coins,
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
        };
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
    } else if (username && username.trim()) {
      this.localDb.players[playerId].username = username.trim().slice(0, 18);
      this.saveLocal();
    }
    return this.localDb.players[playerId];
  }

  async saveProfile(profile: PlayerProfile): Promise<void> {
    if (this.usePg && this.pgPool) {
      await this.pgPool.query(
        `INSERT INTO players (
          player_id, username, level, xp, coins,
          selected_skin, selected_trail, selected_food_skin,
          custom_primary_color, custom_secondary_color,
          unlocked_skins, unlocked_trails, unlocked_food_skins, unlocked_maps,
          achievements, completed_missions, daily_streak, last_daily_claim_date, stats, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16::jsonb,$17,$18,$19::jsonb,NOW())
        ON CONFLICT (player_id) DO UPDATE SET
          username=EXCLUDED.username, level=EXCLUDED.level, xp=EXCLUDED.xp, coins=EXCLUDED.coins,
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
    },
  ): Promise<{ profile: PlayerProfile; summary: MatchResultSummary }> {
    const profile = await this.getOrCreateProfile(playerId, username);

    const baseXp = Math.max(25, Math.min(800, Math.round(input.score * 0.35 + input.kills * 45 + (input.won ? 120 : 20))));
    const baseCoins = Math.max(15, Math.min(400, Math.round(input.score * 0.12 + input.kills * 20 + (input.won ? 60 : 10))));

    profile.stats.gamesPlayed += 1;
    if (input.won) profile.stats.wins += 1;
    profile.stats.totalKills += input.kills;
    profile.stats.totalFoodEaten += input.foodEaten ?? Math.max(1, Math.round(input.score / 10));
    profile.stats.totalPlayTimeSec += input.durationSec;

    if (input.mode === 'classic' && input.score > profile.stats.bestClassicScore) {
      profile.stats.bestClassicScore = input.score;
    }
    if ((input.mode === 'arena' || input.mode === 'team' || input.mode === 'friends') && input.score > profile.stats.bestArenaScore) {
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
    tryUnlockAchievement('survivor_royale', input.won && (input.mode === 'battle_royale' || input.mode === 'arena'));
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
      timestamp: Date.now(),
      unlockedAchievements,
    };

    profile.matchHistory = [summary, ...profile.matchHistory].slice(0, 25);
    await this.saveProfile(profile);

    // Record leaderboard entry
    const lbRow: GlobalLeaderboardRow = {
      playerId: profile.playerId,
      username: profile.username,
      level: profile.level,
      mode: input.mode,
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
      this.localDb.leaderboard = this.localDb.leaderboard.slice(0, 300);
      this.saveLocal();
    }

    if (this.redis) {
      try {
        await this.redis.del(`lb:${input.mode}`);
        await this.redis.del('lb:all');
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
    if (this.usePg && this.pgPool) {
      const q =
        mode === 'all'
          ? 'SELECT player_id, username, level, mode, score, kills, map_id, achieved_at FROM leaderboard_entries ORDER BY score DESC LIMIT $1'
          : 'SELECT player_id, username, level, mode, score, kills, map_id, achieved_at FROM leaderboard_entries WHERE mode = $1 ORDER BY score DESC LIMIT $2';
      const res = mode === 'all' ? await this.pgPool.query(q, [limit]) : await this.pgPool.query(q, [mode, limit]);
      rows = res.rows.map((r: Record<string, any>) => ({
        playerId: r.player_id,
        username: r.username,
        level: r.level,
        mode: r.mode,
        score: r.score,
        kills: r.kills,
        mapId: r.map_id,
        achievedAt: new Date(r.achieved_at).toISOString(),
      }));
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
}
