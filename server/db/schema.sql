-- SNAKEVERSE PostgreSQL Schema (v2 - Ranked ELO, Replays, Tournaments)
CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 100,
  elo INTEGER NOT NULL DEFAULT 1000,
  rank_tier TEXT NOT NULL DEFAULT 'Bronze',
  ranked_wins INTEGER NOT NULL DEFAULT 0,
  ranked_matches INTEGER NOT NULL DEFAULT 0,
  selected_skin TEXT NOT NULL DEFAULT 'cyber-neon',
  selected_trail TEXT NOT NULL DEFAULT 'neon-pulse',
  selected_food_skin TEXT NOT NULL DEFAULT 'energy-orb',
  custom_primary_color TEXT NOT NULL DEFAULT '#00f5d4',
  custom_secondary_color TEXT NOT NULL DEFAULT '#f72585',
  unlocked_skins JSONB NOT NULL DEFAULT '["cyber-neon","emerald-viper","custom-chroma"]'::jsonb,
  unlocked_trails JSONB NOT NULL DEFAULT '["none","neon-pulse"]'::jsonb,
  unlocked_food_skins JSONB NOT NULL DEFAULT '["energy-orb","arcade-apple"]'::jsonb,
  unlocked_maps JSONB NOT NULL DEFAULT '["classic-grid","neon-cyber","lava-world","ice-world","jungle-arena","space-arena","candy-world","retro-arcade"]'::jsonb,
  achievements JSONB NOT NULL DEFAULT '[]'::jsonb,
  completed_missions JSONB NOT NULL DEFAULT '[]'::jsonb,
  daily_streak INTEGER NOT NULL DEFAULT 0,
  last_daily_claim_date TEXT,
  stats JSONB NOT NULL DEFAULT '{"gamesPlayed":0,"wins":0,"totalKills":0,"totalFoodEaten":0,"bestClassicScore":0,"bestArenaScore":0,"bestInfiniteScore":0,"bestBattleRoyaleRank":null,"totalPlayTimeSec":0}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE players ADD COLUMN IF NOT EXISTS elo INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE players ADD COLUMN IF NOT EXISTS rank_tier TEXT NOT NULL DEFAULT 'Bronze';
ALTER TABLE players ADD COLUMN IF NOT EXISTS ranked_wins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE players ADD COLUMN IF NOT EXISTS ranked_matches INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS leaderboard_entries (
  id SERIAL PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  mode TEXT NOT NULL,
  score INTEGER NOT NULL,
  kills INTEGER NOT NULL DEFAULT 0,
  map_id TEXT NOT NULL,
  achieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_mode_score ON leaderboard_entries (mode, score DESC);

CREATE TABLE IF NOT EXISTS match_history (
  match_id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  map_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  length INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  placement INTEGER,
  duration_sec INTEGER NOT NULL,
  won BOOLEAN NOT NULL DEFAULT FALSE,
  xp_earned INTEGER NOT NULL,
  coins_earned INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_match_history_player ON match_history (player_id, created_at DESC);

CREATE TABLE IF NOT EXISTS match_replays (
  replay_id TEXT PRIMARY KEY,
  meta JSONB NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS global_tournaments (
  tournament_id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
