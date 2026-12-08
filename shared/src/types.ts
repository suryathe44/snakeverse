export type GameModeId =
  | 'classic'
  | 'arena'
  | 'battle_royale'
  | 'team'
  | 'friends'
  | 'infinite'
  | 'challenge'
  | 'ranked'
  | 'tournament';

export type MultiplayerModeId = 'arena' | 'battle_royale' | 'team';

export type BotDifficulty = 'easy' | 'medium' | 'hard' | 'insane';

export type RankTier =
  | 'Bronze'
  | 'Silver'
  | 'Gold'
  | 'Platinum'
  | 'Diamond'
  | 'Master'
  | 'Grandmaster';

export type GraphicsQuality = 'high' | 'balanced' | 'low';

export type MapId =
  | 'classic-grid'
  | 'neon-cyber'
  | 'lava-world'
  | 'ice-world'
  | 'jungle-arena'
  | 'space-arena'
  | 'candy-world'
  | 'retro-arcade';

export type PowerUpType =
  | 'speed'
  | 'slowdown'
  | 'shield'
  | 'magnet'
  | 'invisibility'
  | 'golden_apple';

export type TeamId = 'red' | 'blue' | 'none';

export type ArenaEventType =
  | 'none'
  | 'food_frenzy'
  | 'golden_rush'
  | 'power_surge'
  | 'magnet_storm'
  | 'cyber_overdrive';

export type ClassicBoardSize = 'small' | 'medium' | 'large';
export type ClassicSpeed = 'chill' | 'normal' | 'fast' | 'hyper';
export type ClassicObstaclePreset = 'none' | 'pillars' | 'maze' | 'scattered';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Obstacle {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'wall' | 'pillar' | 'hazard' | 'crystal' | 'asteroid' | 'candy';
  pulsePhase?: number;
}

export interface FoodItem {
  id: string;
  x: number;
  y: number;
  value: number;
  radius: number;
  color: string;
  kind: 'normal' | 'dropped' | 'golden' | PowerUpType;
  powerUp?: PowerUpType;
  createdAt: number;
}

export interface ActivePowerUp {
  type: PowerUpType;
  expiresAt: number;
  durationMs: number;
}

export interface PowerUpCooldowns {
  boostReadyAt: number;
  abilityReadyAt: number;
}

export interface SnakeCustomization {
  skinId: string;
  trailId: string;
  foodSkinId: string;
  customPrimaryColor?: string;
  customSecondaryColor?: string;
}

export interface SnakeState {
  id: string;
  playerId: string;
  name: string;
  team: TeamId;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  elo?: number;
  alive: boolean;
  spectating: boolean;
  score: number;
  kills: number;
  length: number;
  angle: number;
  targetAngle: number;
  speed: number;
  boosting: boolean;
  segments: Vec2[];
  customization: SnakeCustomization;
  activePowerUps: ActivePowerUp[];
  shieldCharges: number;
  invisibleUntil: number;
  invulnerableUntil: number;
  slowedUntil: number;
  boostCooldownUntil: number;
  spawnTime: number;
  deathTime?: number;
  placement?: number;
}

export interface SafeZoneState {
  centerX: number;
  centerY: number;
  currentRadius: number;
  targetRadius: number;
  initialRadius: number;
  shrinkPhase: number;
  nextShrinkAt: number;
}

export interface RoomSettings {
  mode: GameModeId;
  subMode?: MultiplayerModeId;
  mapId: MapId;
  arenaSize: 'small' | 'medium' | 'large';
  maxPlayers: number;
  isPrivate: boolean;
  isRanked?: boolean;
  tournamentId?: string;
  allowBots: boolean;
  botCount: number;
  botDifficulty?: BotDifficulty;
  matchDurationSec: number;
  roomName?: string;
}

export interface RoomSummary {
  roomId: string;
  roomCode?: string;
  name: string;
  mode: MultiplayerModeId;
  mapId: MapId;
  playerCount: number;
  maxPlayers: number;
  isPrivate: boolean;
  isRanked?: boolean;
  tournamentId?: string;
  status: 'lobby' | 'playing' | 'ended';
}

export interface LeaderboardEntry {
  playerId: string;
  name: string;
  score: number;
  length: number;
  kills: number;
  team: TeamId;
  elo?: number;
  alive: boolean;
  isBot: boolean;
}

export interface KillFeedItem {
  id: string;
  killerName: string;
  victimName: string;
  reason: 'collision' | 'wall' | 'zone' | 'obstacle' | 'ability';
  timestamp: number;
}

export interface RoomSnapshot {
  roomId: string;
  roomCode?: string;
  tick: number;
  serverTime: number;
  mode: MultiplayerModeId;
  mapId: MapId;
  arenaWidth: number;
  arenaHeight: number;
  status: 'lobby' | 'playing' | 'ended';
  isRanked?: boolean;
  tournamentId?: string;
  matchEndsAt?: number;
  timeRemainingSec?: number;
  activeEvent: ArenaEventType;
  eventEndsAt?: number;
  safeZone?: SafeZoneState;
  teamScores?: {
    red: number;
    blue: number;
  };
  winnerTeam?: TeamId;
  winnerPlayerId?: string;
  winnerName?: string;
  obstacles: Obstacle[];
  foods: FoodItem[];
  snakes: SnakeState[];
  leaderboard: LeaderboardEntry[];
  killFeed: KillFeedItem[];
  connectedHumans: number;
  spectatorCount: number;
}

export interface PlayerInputPacket {
  seq: number;
  targetAngle: number;
  boosting: boolean;
  activateAbility?: boolean;
  timestamp: number;
}

export interface MatchResultSummary {
  matchId: string;
  mode: GameModeId;
  mapId: MapId;
  score: number;
  length: number;
  kills: number;
  placement?: number;
  durationSec: number;
  won: boolean;
  xpEarned: number;
  coinsEarned: number;
  eloDelta?: number;
  newElo?: number;
  replayId?: string;
  tournamentId?: string;
  timestamp: number;
  unlockedAchievements?: string[];
}

export interface PlayerProfile {
  playerId: string;
  username: string;
  level: number;
  xp: number;
  xpToNext: number;
  coins: number;
  elo: number;
  rankTier: RankTier;
  rankedWins: number;
  rankedMatches: number;
  selectedSkin: string;
  selectedTrail: string;
  selectedFoodSkin: string;
  customPrimaryColor: string;
  customSecondaryColor: string;
  unlockedSkins: string[];
  unlockedTrails: string[];
  unlockedFoodSkins: string[];
  unlockedMaps: MapId[];
  achievements: string[];
  completedMissions: string[];
  dailyStreak: number;
  lastDailyClaimDate: string | null;
  stats: {
    gamesPlayed: number;
    wins: number;
    totalKills: number;
    totalFoodEaten: number;
    bestClassicScore: number;
    bestArenaScore: number;
    bestInfiniteScore: number;
    bestBattleRoyaleRank: number | null;
    totalPlayTimeSec: number;
  };
  matchHistory: MatchResultSummary[];
}

export interface GlobalLeaderboardRow {
  playerId: string;
  username: string;
  level: number;
  elo?: number;
  rankTier?: RankTier;
  mode: string;
  score: number;
  kills: number;
  mapId: MapId;
  achievedAt: string;
}

export interface ChallengeDefinition {
  id: string;
  title: string;
  description: string;
  kind: 'daily' | 'time_trial' | 'mission' | 'weekly_tournament' | 'seasonal_event';
  mapId: MapId;
  targetScore?: number;
  targetApples?: number;
  timeLimitSec?: number;
  speedPreset: ClassicSpeed;
  obstaclePreset: ClassicObstaclePreset;
  xpReward: number;
  coinReward: number;
  badgeIcon: string;
  expiresAt?: string;
}

export interface SeasonInfo {
  id: string;
  name: string;
  badge: string;
  accentColor: string;
  xpMultiplier: number;
  startsAt: string;
  endsAt: string;
  daysRemaining: number;
}

export interface ReplayFrame {
  tick: number;
  tOffsetMs: number;
  snakes: Array<{
    playerId: string;
    name: string;
    team: TeamId;
    angle: number;
    score: number;
    kills: number;
    boosting: boolean;
    shieldCharges: number;
    invisibleUntil: number;
    customization: SnakeCustomization;
    segments: Vec2[];
  }>;
  foods: Array<{
    id: string;
    x: number;
    y: number;
    value: number;
    radius: number;
    color: string;
    kind: FoodItem['kind'];
    powerUp?: PowerUpType;
  }>;
  safeZone?: SafeZoneState;
  teamScores?: { red: number; blue: number };
  activeEvent: ArenaEventType;
}

export interface MatchReplayMeta {
  replayId: string;
  roomId: string;
  mode: MultiplayerModeId;
  mapId: MapId;
  isRanked?: boolean;
  tournamentId?: string;
  arenaWidth: number;
  arenaHeight: number;
  durationSec: number;
  recordedAt: string;
  winnerName?: string;
  playerNames: string[];
  frameCount: number;
}

export interface MatchReplay extends MatchReplayMeta {
  obstacles: Obstacle[];
  frames: ReplayFrame[];
}

export interface TournamentEntry {
  playerId: string;
  username: string;
  elo: number;
  points: number;
  wins: number;
  matchesPlayed: number;
  bestScore: number;
  totalKills: number;
}

export interface GlobalTournament {
  id: string;
  title: string;
  description: string;
  mode: MultiplayerModeId;
  mapId: MapId;
  status: 'active' | 'upcoming' | 'completed';
  startsAt: string;
  endsAt: string;
  prizeCoins: number;
  prizeXp: number;
  maxPlayers: number;
  entries: TournamentEntry[];
}

export interface RankedQueueStatus {
  queued: boolean;
  mode: MultiplayerModeId;
  queueSize: number;
  waitSec: number;
  elo: number;
  eloWindow: number;
}
