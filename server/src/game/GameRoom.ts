import {
  clamp,
  computeMultiplayerEloDeltas,
  distanceSq,
  generateArenaObstacles,
  lerpAngle,
  normalizeAngle,
  type ArenaEventType,
  type BotDifficulty,
  type FoodItem,
  type KillFeedItem,
  type LeaderboardEntry,
  type MapId,
  type MatchReplay,
  type MultiplayerModeId,
  type Obstacle,
  type PlayerInputPacket,
  type PowerUpType,
  type ReplayFrame,
  type RoomSettings,
  type RoomSnapshot,
  type RoomSummary,
  type SafeZoneState,
  type SnakeCustomization,
  type SnakeState,
  type TeamId,
  type Vec2,
} from '@snakeverse/shared';

interface InternalSnake extends SnakeState {
  socketId?: string;
  trail: Vec2[];
  desiredLength: number;
  foodEaten: number;
  lastInputSeq: number;
  lastPacketAt: number;
  packetBurstCount: number;
  disconnectedAt?: number;
  zoneTickAccumulator: number;
}

const ARENA_DIMENSIONS: Record<'small' | 'medium' | 'large', { w: number; h: number }> = {
  small: { w: 2200, h: 2200 },
  medium: { w: 3200, h: 3200 },
  large: { w: 4200, h: 4200 },
};

const TICK_HZ = 25;
const TICK_DT = 1 / TICK_HZ;
const BASE_SPEED = 205;
const BOOST_SPEED = 375;
const TURN_RATE = 4.9;
const SEGMENT_SPACING = 11;
const INITIAL_LENGTH = 16;
const MIN_BOOST_LENGTH = 12;
const HEAD_RADIUS = 13;
const BODY_RADIUS = 11;

const POWERUP_COLORS: Record<PowerUpType, string> = {
  speed: '#38bdf8',
  slowdown: '#a78bfa',
  shield: '#22c55e',
  magnet: '#f472b6',
  invisibility: '#94a3b8',
  golden_apple: '#facc15',
};

const NORMAL_FOOD_COLORS = ['#00f5d4', '#f72585', '#fee440', '#00bbf9', '#9b5de5', '#4ade80'];

export interface MatchEndCallbackPayload {
  roomId: string;
  mode: MultiplayerModeId;
  mapId: MapId;
  isRanked?: boolean;
  tournamentId?: string;
  replay?: MatchReplay;
  snakes: Array<{
    playerId: string;
    name: string;
    elo: number;
    eloDelta?: number;
    score: number;
    length: number;
    kills: number;
    foodEaten: number;
    placement: number;
    won: boolean;
    durationSec: number;
    isBot: boolean;
  }>;
}

export class GameRoom {
  public readonly roomId: string;
  public readonly roomCode?: string;
  public readonly settings: RoomSettings;
  public readonly mode: MultiplayerModeId;
  public readonly mapId: MapId;
  public readonly arenaWidth: number;
  public readonly arenaHeight: number;
  public status: 'lobby' | 'playing' | 'ended' = 'lobby';
  public hostPlayerId?: string;

  private tick = 0;
  private snakes = new Map<string, InternalSnake>();
  private foods = new Map<string, FoodItem>();
  private obstacles: Obstacle[] = [];
  private killFeed: KillFeedItem[] = [];
  private activeEvent: ArenaEventType = 'none';
  private eventEndsAt = 0;
  private nextEventAt = 0;
  private matchStartedAt = 0;
  private matchEndsAt = 0;
  private safeZone?: SafeZoneState;
  private teamScores = { red: 0, blue: 0 };
  private winnerTeam?: TeamId;
  private winnerPlayerId?: string;
  private winnerName?: string;
  private spectators = new Set<string>();
  private intervalHandle?: NodeJS.Timeout;
  private idCounter = 0;
  private lastBoostDropTick = 0;
  private matchEndedReported = false;
  private replayFrames: ReplayFrame[] = [];

  private readonly onBroadcast: (roomId: string, snapshot: RoomSnapshot) => void;
  private readonly onMatchEnd: (payload: MatchEndCallbackPayload) => void;

  constructor(
    roomId: string,
    settings: RoomSettings,
    onBroadcast: (roomId: string, snapshot: RoomSnapshot) => void,
    onMatchEnd: (payload: MatchEndCallbackPayload) => void,
    roomCode?: string,
    hostPlayerId?: string,
  ) {
    this.roomId = roomId;
    this.roomCode = roomCode;
    this.hostPlayerId = hostPlayerId;
    this.settings = {
      ...settings,
      // Competitive Ranked / Tournament rooms strictly disallow bots
      allowBots: settings.isRanked || settings.tournamentId ? false : settings.allowBots,
    };
    this.mode = this.settings.subMode ?? (this.settings.mode === 'friends' ? 'arena' : (this.settings.mode as MultiplayerModeId));
    if (this.settings.mode === 'ranked' || this.settings.mode === 'tournament') {
      this.mode = this.settings.subMode ?? 'arena';
    }
    this.mapId = this.settings.mapId;
    const dims = ARENA_DIMENSIONS[this.settings.arenaSize || 'medium'];
    this.arenaWidth = dims.w;
    this.arenaHeight = dims.h;
    this.onBroadcast = onBroadcast;
    this.onMatchEnd = onMatchEnd;

    this.obstacles = generateArenaObstacles(this.mapId, this.arenaWidth, this.arenaHeight);
    if (!this.settings.isPrivate) {
      this.startMatch();
    }
  }

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}-${this.tick}-${this.idCounter}`;
  }

  public startLoop(): void {
    if (this.intervalHandle) return;
    this.intervalHandle = setInterval(() => this.step(), 1000 / TICK_HZ);
  }

  public destroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = undefined;
    }
  }

  public startMatch(): void {
    const now = Date.now();
    this.status = 'playing';
    this.matchStartedAt = now;
    this.matchEndedReported = false;
    this.winnerTeam = undefined;
    this.winnerPlayerId = undefined;
    this.winnerName = undefined;
    this.teamScores = { red: 0, blue: 0 };
    this.killFeed = [];
    this.foods.clear();
    this.replayFrames = [];
    this.activeEvent = 'none';
    this.nextEventAt = now + 26000;

    if (this.settings.isRanked || this.settings.tournamentId) {
      this.matchEndsAt = now + (this.settings.matchDurationSec || 120) * 1000;
      if (this.mode === 'battle_royale') {
        const initialRadius = Math.hypot(this.arenaWidth / 2, this.arenaHeight / 2) * 0.96;
        this.safeZone = {
          centerX: this.arenaWidth / 2,
          centerY: this.arenaHeight / 2,
          currentRadius: initialRadius,
          targetRadius: initialRadius * 0.72,
          initialRadius,
          shrinkPhase: 1,
          nextShrinkAt: now + 15000,
        };
      } else {
        this.safeZone = undefined;
      }
    } else if (this.mode === 'team') {
      this.matchEndsAt = now + (this.settings.matchDurationSec || 180) * 1000;
      this.safeZone = undefined;
    } else if (this.mode === 'battle_royale') {
      this.matchEndsAt = now + 300000;
      const initialRadius = Math.hypot(this.arenaWidth / 2, this.arenaHeight / 2) * 0.96;
      this.safeZone = {
        centerX: this.arenaWidth / 2,
        centerY: this.arenaHeight / 2,
        currentRadius: initialRadius,
        targetRadius: initialRadius * 0.72,
        initialRadius,
        shrinkPhase: 1,
        nextShrinkAt: now + 18000,
      };
    } else {
      this.matchEndsAt = 0;
      this.safeZone = undefined;
    }

    for (const snake of this.snakes.values()) {
      snake.score = 0;
      snake.kills = 0;
      snake.foodEaten = 0;
      if (!snake.spectating) {
        this.resetSnakeForSpawn(snake, now);
      }
    }

    if (this.settings.allowBots && this.settings.botCount > 0 && !this.settings.isRanked && !this.settings.tournamentId) {
      const existingBots = Array.from(this.snakes.values()).filter((s) => s.isBot).length;
      const needed = Math.max(0, Math.min(20, this.settings.botCount) - existingBots);
      for (let i = 0; i < needed; i++) {
        this.spawnBot(i + 1, this.settings.botDifficulty || 'medium');
      }
    }

    this.replenishFood();
    this.startLoop();
  }

  private spawnBot(index: number, difficulty: BotDifficulty): void {
    const botId = `bot-${this.roomId}-${index}-${Math.random().toString(36).slice(2, 6)}`;
    const names = ['NeonViper', 'ApexCobra', 'CyberMamba', 'FrostFang', 'MagmaWyrm', 'PulsePython', 'SolarBoa', 'VoidAdder'];
    const skins = ['cyber-neon', 'emerald-viper', 'magma-dragon', 'frost-serpent', 'galaxy-wyrm', 'candy-twist'];
    const tag = difficulty === 'insane' ? '★' : difficulty === 'hard' ? '⚡' : '';
    this.addOrReconnectPlayer(
      botId,
      `${tag}${names[index % names.length]}_${index}`.slice(0, 18),
      {
        skinId: skins[index % skins.length],
        trailId: 'neon-pulse',
        foodSkinId: 'energy-orb',
      },
      undefined,
      true,
      false,
      undefined,
      1000,
      difficulty,
    );
  }

  private pickSafeSpawnPoint(): Vec2 {
    const margin = 220;
    for (let attempt = 0; attempt < 30; attempt++) {
      let x = margin + Math.random() * (this.arenaWidth - margin * 2);
      let y = margin + Math.random() * (this.arenaHeight - margin * 2);
      if (this.safeZone) {
        const ang = Math.random() * Math.PI * 2;
        const r = Math.random() * this.safeZone.currentRadius * 0.65;
        x = clamp(this.safeZone.centerX + Math.cos(ang) * r, margin, this.arenaWidth - margin);
        y = clamp(this.safeZone.centerY + Math.sin(ang) * r, margin, this.arenaHeight - margin);
      }
      if (this.isPointClearOfObstacles(x, y, 65)) {
        let tooClose = false;
        for (const s of this.snakes.values()) {
          if (!s.alive) continue;
          if (distanceSq(x, y, s.segments[0].x, s.segments[0].y) < 260 * 260) {
            tooClose = true;
            break;
          }
        }
        if (!tooClose) return { x, y };
      }
    }
    return { x: this.arenaWidth / 2, y: this.arenaHeight / 2 };
  }

  private isPointClearOfObstacles(x: number, y: number, pad: number): boolean {
    for (const obs of this.obstacles) {
      if (x >= obs.x - pad && x <= obs.x + obs.w + pad && y >= obs.y - pad && y <= obs.y + obs.h + pad) {
        return false;
      }
    }
    return true;
  }

  private assignTeam(): TeamId {
    if (this.mode !== 'team') return 'none';
    let red = 0;
    let blue = 0;
    for (const s of this.snakes.values()) {
      if (s.team === 'red') red++;
      else if (s.team === 'blue') blue++;
    }
    return red <= blue ? 'red' : 'blue';
  }

  private resetSnakeForSpawn(snake: InternalSnake, now: number): void {
    const spawn = this.pickSafeSpawnPoint();
    const angle = Math.random() * Math.PI * 2 - Math.PI;
    const trail: Vec2[] = [];
    const segments: Vec2[] = [];
    for (let i = 0; i < INITIAL_LENGTH; i++) {
      const pt = {
        x: spawn.x - Math.cos(angle) * i * SEGMENT_SPACING,
        y: spawn.y - Math.sin(angle) * i * SEGMENT_SPACING,
      };
      segments.push(pt);
      trail.push({ ...pt });
    }
    snake.alive = true;
    snake.spectating = false;
    snake.angle = angle;
    snake.targetAngle = angle;
    snake.speed = BASE_SPEED;
    snake.boosting = false;
    snake.desiredLength = INITIAL_LENGTH;
    snake.length = INITIAL_LENGTH;
    snake.segments = segments;
    snake.trail = trail;
    snake.activePowerUps = [];
    snake.shieldCharges = 0;
    snake.invisibleUntil = 0;
    snake.invulnerableUntil = now + 2600;
    snake.slowedUntil = 0;
    snake.boostCooldownUntil = 0;
    snake.spawnTime = now;
    snake.deathTime = undefined;
    snake.zoneTickAccumulator = 0;
  }

  public addOrReconnectPlayer(
    playerId: string,
    name: string,
    customization: SnakeCustomization,
    socketId?: string,
    isBot = false,
    spectateOnly = false,
    requestedTeam?: TeamId,
    elo = 1000,
    botDifficulty?: BotDifficulty,
  ): InternalSnake | null {
    const existing = this.snakes.get(playerId);
    const now = Date.now();
    if (existing) {
      existing.socketId = socketId;
      existing.disconnectedAt = undefined;
      existing.name = name.slice(0, 18) || existing.name;
      existing.customization = customization;
      existing.elo = elo;
      if (spectateOnly) {
        existing.spectating = true;
        existing.alive = false;
      } else if (!existing.alive && this.mode === 'arena' && this.status === 'playing' && !this.settings.isRanked) {
        existing.score = Math.floor(existing.score * 0.25);
        this.resetSnakeForSpawn(existing, now);
      }
      return existing;
    }

    const humanCount = this.getHumanCount();
    if (!isBot && !spectateOnly && humanCount >= this.settings.maxPlayers) {
      this.spectators.add(playerId);
      return null;
    }

    const team =
      this.mode === 'team'
        ? requestedTeam && (requestedTeam === 'red' || requestedTeam === 'blue')
          ? requestedTeam
          : this.assignTeam()
        : 'none';

    const snake: InternalSnake = {
      id: playerId,
      playerId,
      name: name.slice(0, 18) || 'Viper',
      team,
      isBot,
      botDifficulty,
      elo,
      socketId,
      alive: !spectateOnly && this.status === 'playing',
      spectating: spectateOnly,
      score: 0,
      kills: 0,
      length: INITIAL_LENGTH,
      desiredLength: INITIAL_LENGTH,
      foodEaten: 0,
      angle: 0,
      targetAngle: 0,
      speed: BASE_SPEED,
      boosting: false,
      segments: [],
      trail: [],
      customization,
      activePowerUps: [],
      shieldCharges: 0,
      invisibleUntil: 0,
      invulnerableUntil: now + 2600,
      slowedUntil: 0,
      boostCooldownUntil: 0,
      spawnTime: now,
      lastInputSeq: 0,
      lastPacketAt: now,
      packetBurstCount: 0,
      zoneTickAccumulator: 0,
    };

    if (!spectateOnly) {
      this.resetSnakeForSpawn(snake, now);
      if (this.status === 'lobby') {
        snake.alive = false;
      }
    } else {
      this.spectators.add(playerId);
    }

    this.snakes.set(playerId, snake);
    return snake;
  }

  public respawnPlayer(playerId: string): boolean {
    const snake = this.snakes.get(playerId);
    if (!snake || this.status !== 'playing') return false;
    if (this.mode === 'battle_royale' || this.settings.isRanked) return false;
    snake.score = Math.floor(snake.score * 0.35);
    this.resetSnakeForSpawn(snake, Date.now());
    return true;
  }

  public setSpectating(playerId: string, spectating: boolean): void {
    const snake = this.snakes.get(playerId);
    if (snake) {
      snake.spectating = spectating;
      if (spectating) {
        snake.alive = false;
        this.spectators.add(playerId);
      } else {
        this.spectators.delete(playerId);
      }
    }
  }

  public markDisconnected(playerId: string): void {
    const snake = this.snakes.get(playerId);
    if (snake) {
      snake.disconnectedAt = Date.now();
      snake.socketId = undefined;
    }
    this.spectators.delete(playerId);
  }

  public removePlayer(playerId: string): void {
    this.snakes.delete(playerId);
    this.spectators.delete(playerId);
  }

  public handleInput(playerId: string, packet: PlayerInputPacket): void {
    const snake = this.snakes.get(playerId);
    if (!snake || !snake.alive || snake.isBot || this.status !== 'playing') return;

    const now = Date.now();
    // Anti-cheat packet rate guard, timestamp sanity, and finite angle validation
    if (typeof packet.timestamp === 'number' && Math.abs(now - packet.timestamp) > 60000) {
      // Ignore severely skewed/replayed timestamps while keeping connection stable
      return;
    }
    if (now - snake.lastPacketAt < 1000) {
      snake.packetBurstCount += 1;
      if (snake.packetBurstCount > 90) return;
    } else {
      snake.packetBurstCount = 0;
      snake.lastPacketAt = now;
    }

    if (typeof packet.seq === 'number' && packet.seq <= snake.lastInputSeq) return;
    snake.lastInputSeq = packet.seq ?? snake.lastInputSeq + 1;

    if (Number.isFinite(packet.targetAngle)) {
      snake.targetAngle = normalizeAngle(packet.targetAngle);
    }
    snake.boosting = Boolean(packet.boosting) && snake.desiredLength > MIN_BOOST_LENGTH && now >= snake.boostCooldownUntil;
  }

  private updateBots(now: number): void {
    for (const bot of this.snakes.values()) {
      if (!bot.isBot || !bot.alive) continue;
      const diff = bot.botDifficulty || 'medium';
      const head = bot.segments[0];
      let steerAngle = bot.angle;

      // Easy bots react slower and skip every other tick
      if (diff === 'easy' && this.tick % 3 !== 0) {
        bot.boosting = false;
        continue;
      }

      // 1. Arena Wall Avoidance
      const edgeMargin = diff === 'insane' || diff === 'hard' ? 210 : 165;
      if (head.x < edgeMargin || head.x > this.arenaWidth - edgeMargin || head.y < edgeMargin || head.y > this.arenaHeight - edgeMargin) {
        steerAngle = Math.atan2(this.arenaHeight / 2 - head.y, this.arenaWidth / 2 - head.x);
        bot.targetAngle = normalizeAngle(steerAngle);
        bot.boosting = false;
        continue;
      }

      // 2. Battle Royale Safe Zone Mastery
      if (this.safeZone) {
        const distFromCenter = Math.hypot(head.x - this.safeZone.centerX, head.y - this.safeZone.centerY);
        if (distFromCenter > this.safeZone.currentRadius * (diff === 'insane' ? 0.8 : 0.86)) {
          bot.targetAngle = Math.atan2(this.safeZone.centerY - head.y, this.safeZone.centerX - head.x);
          bot.boosting = bot.desiredLength > 18 && diff !== 'easy';
          continue;
        }
      }

      // 3. Predictive Obstacle & Rival Body Repulsion (scales with difficulty)
      const lookaheadPx = diff === 'insane' ? 95 : diff === 'hard' ? 70 : 30;
      const probeX = head.x + Math.cos(bot.angle) * lookaheadPx;
      const probeY = head.y + Math.sin(bot.angle) * lookaheadPx;

      let danger = false;
      const obsAvoidSq = (diff === 'insane' ? 195 : diff === 'hard' ? 175 : 145) ** 2;
      for (const obs of this.obstacles) {
        const cx = obs.x + obs.w / 2;
        const cy = obs.y + obs.h / 2;
        if (distanceSq(probeX, probeY, cx, cy) < obsAvoidSq || distanceSq(head.x, head.y, cx, cy) < obsAvoidSq * 0.7) {
          steerAngle = Math.atan2(head.y - cy, head.x - cx);
          danger = true;
          break;
        }
      }

      const bodyAvoidSq = (diff === 'insane' ? 165 : diff === 'hard' ? 145 : diff === 'medium' ? 115 : 85) ** 2;
      const segStep = diff === 'insane' || diff === 'hard' ? 2 : 4;
      if (!danger) {
        let repulseX = 0;
        let repulseY = 0;
        let threatCount = 0;
        for (const other of this.snakes.values()) {
          if (other.id === bot.id || !other.alive) continue;
          if (this.mode === 'team' && other.team === bot.team) continue;
          for (let i = 0; i < other.segments.length; i += segStep) {
            const seg = other.segments[i];
            const d2 = distanceSq(probeX, probeY, seg.x, seg.y);
            if (d2 < bodyAvoidSq && d2 > 1) {
              const d = Math.sqrt(d2);
              repulseX += (probeX - seg.x) / d;
              repulseY += (probeY - seg.y) / d;
              threatCount += 1;
            }
          }
        }
        if (threatCount > 0) {
          steerAngle = Math.atan2(repulseY, repulseX);
          danger = true;
        }
      }

      // 4. Hard/Insane Tactical Head-Cut Interception
      let interceptTarget: InternalSnake | null = null;
      if (!danger && (diff === 'hard' || diff === 'insane')) {
        let closestRivalD2 = (diff === 'insane' ? 460 : 320) ** 2;
        for (const other of this.snakes.values()) {
          if (other.id === bot.id || !other.alive) continue;
          if (this.mode === 'team' && other.team === bot.team) continue;
          if (now < other.invulnerableUntil || now < other.invisibleUntil) continue;
          const rHead = other.segments[0];
          const d2 = distanceSq(head.x, head.y, rHead.x, rHead.y);
          if (d2 < closestRivalD2 && bot.length >= other.length - 4) {
            closestRivalD2 = d2;
            interceptTarget = other;
          }
        }
      }

      let wantBoost = false;
      if (!danger && interceptTarget) {
        const rHead = interceptTarget.segments[0];
        const cutX = rHead.x + Math.cos(interceptTarget.angle) * 115;
        const cutY = rHead.y + Math.sin(interceptTarget.angle) * 115;
        steerAngle = Math.atan2(cutY - head.y, cutX - head.x);
        wantBoost = bot.desiredLength > 24 && (diff === 'insane' || Math.random() < 0.45);
      } else if (!danger) {
        // 5. Food & Power-Up Seeking
        let bestScore = Infinity;
        let targetFood: FoodItem | null = null;
        for (const f of this.foods.values()) {
          const priority = f.powerUp ? 3.4 : f.kind === 'dropped' ? 2.6 : f.value > 15 ? 2.2 : 1;
          const d = distanceSq(head.x, head.y, f.x, f.y) / (diff === 'easy' ? 1 : priority);
          if (d < bestScore) {
            bestScore = d;
            targetFood = f;
          }
        }
        if (targetFood) {
          steerAngle = Math.atan2(targetFood.y - head.y, targetFood.x - head.x);
          if (diff !== 'easy' && (targetFood.kind === 'dropped' || targetFood.powerUp) && bestScore < 220 * 220 && bot.desiredLength > 22) {
            wantBoost = diff === 'insane' || Math.random() < 0.25;
          }
        } else if (this.tick % 20 === 0) {
          steerAngle = bot.angle + (Math.random() - 0.5) * 1.1;
        }
      } else if ((diff === 'hard' || diff === 'insane') && bot.desiredLength > 20) {
        wantBoost = Math.random() < 0.35;
      }

      bot.targetAngle = normalizeAngle(steerAngle);
      bot.boosting = wantBoost && bot.desiredLength > MIN_BOOST_LENGTH && now >= bot.boostCooldownUntil;
    }
  }

  private replenishFood(): void {
    const baseFoodCount = this.arenaWidth >= 4000 ? 320 : this.arenaWidth >= 3000 ? 230 : 140;
    const targetCount =
      this.activeEvent === 'food_frenzy' || this.activeEvent === 'cyber_overdrive'
        ? Math.round(baseFoodCount * 1.65)
        : baseFoodCount;

    while (this.foods.size < targetCount) {
      let x = 80 + Math.random() * (this.arenaWidth - 160);
      let y = 80 + Math.random() * (this.arenaHeight - 160);
      if (this.safeZone) {
        const ang = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * this.safeZone.currentRadius * 0.94;
        x = clamp(this.safeZone.centerX + Math.cos(ang) * r, 80, this.arenaWidth - 80);
        y = clamp(this.safeZone.centerY + Math.sin(ang) * r, 80, this.arenaHeight - 80);
      }
      if (!this.isPointClearOfObstacles(x, y, 25)) continue;

      const roll = Math.random();
      let kind: FoodItem['kind'] = 'normal';
      let powerUp: PowerUpType | undefined;
      let value = 10;
      let radius = 7;
      let color = NORMAL_FOOD_COLORS[Math.floor(Math.random() * NORMAL_FOOD_COLORS.length)];

      const goldenChance = this.activeEvent === 'golden_rush' || this.activeEvent === 'cyber_overdrive' ? 0.14 : 0.035;
      const powerChance = this.activeEvent === 'power_surge' || this.activeEvent === 'cyber_overdrive' ? 0.12 : 0.03;

      if (roll < goldenChance) {
        kind = 'golden';
        powerUp = 'golden_apple';
        value = 50;
        radius = 12;
        color = POWERUP_COLORS.golden_apple;
      } else if (roll < goldenChance + powerChance) {
        const pool: PowerUpType[] = ['speed', 'slowdown', 'shield', 'magnet', 'invisibility'];
        powerUp = pool[Math.floor(Math.random() * pool.length)];
        kind = powerUp;
        value = 25;
        radius = 11;
        color = POWERUP_COLORS[powerUp];
      }

      const id = this.nextId('food');
      this.foods.set(id, {
        id,
        x,
        y,
        value,
        radius,
        color,
        kind,
        powerUp,
        createdAt: Date.now(),
      });
    }
  }

  private updateArenaEvents(now: number): void {
    if (this.mode !== 'arena' && this.mode !== 'team') return;
    if (this.activeEvent !== 'none' && now >= this.eventEndsAt) {
      this.activeEvent = 'none';
      this.nextEventAt = now + 26000;
    } else if (this.activeEvent === 'none' && now >= this.nextEventAt) {
      const events: ArenaEventType[] = ['food_frenzy', 'golden_rush', 'power_surge', 'magnet_storm', 'cyber_overdrive'];
      this.activeEvent = events[Math.floor(Math.random() * events.length)];
      this.eventEndsAt = now + 16000;
    }
  }

  private updateSafeZone(now: number): void {
    if (this.mode !== 'battle_royale' || !this.safeZone) return;
    if (now >= this.safeZone.nextShrinkAt && this.safeZone.shrinkPhase <= 6) {
      this.safeZone.shrinkPhase += 1;
      this.safeZone.targetRadius = Math.max(240, this.safeZone.initialRadius * Math.pow(0.72, this.safeZone.shrinkPhase - 1));
      this.safeZone.nextShrinkAt = now + 20000;
    }
    if (this.safeZone.currentRadius > this.safeZone.targetRadius) {
      this.safeZone.currentRadius = Math.max(this.safeZone.targetRadius, this.safeZone.currentRadius - 26 * TICK_DT);
    }
  }

  private applyPowerUp(snake: InternalSnake, powerUp: PowerUpType, now: number): void {
    const pushBuff = (target: InternalSnake, type: PowerUpType, durationMs: number) => {
      target.activePowerUps = target.activePowerUps.filter((p) => p.type !== type);
      target.activePowerUps.push({ type, expiresAt: now + durationMs, durationMs });
    };

    if (powerUp === 'golden_apple') {
      snake.score += 50;
      snake.desiredLength += 3;
      return;
    }

    if (powerUp === 'shield') {
      snake.shieldCharges = Math.min(2, snake.shieldCharges + 1);
      pushBuff(snake, 'shield', 12000);
      if (this.mode === 'team') {
        for (const ally of this.snakes.values()) {
          if (ally.id !== snake.id && ally.alive && ally.team === snake.team) {
            ally.shieldCharges = Math.min(2, ally.shieldCharges + 1);
            pushBuff(ally, 'shield', 7000);
          }
        }
      }
      return;
    }

    if (powerUp === 'speed') {
      pushBuff(snake, 'speed', 6500);
      if (this.mode === 'team') {
        for (const ally of this.snakes.values()) {
          if (ally.id !== snake.id && ally.alive && ally.team === snake.team) {
            pushBuff(ally, 'speed', 4500);
          }
        }
      }
      return;
    }

    if (powerUp === 'magnet') {
      pushBuff(snake, 'magnet', 8000);
      return;
    }

    if (powerUp === 'invisibility') {
      snake.invisibleUntil = now + 5000;
      pushBuff(snake, 'invisibility', 5000);
      return;
    }

    if (powerUp === 'slowdown') {
      const head = snake.segments[0];
      for (const other of this.snakes.values()) {
        if (other.id === snake.id || !other.alive) continue;
        if (this.mode === 'team' && other.team === snake.team) continue;
        const d2 = distanceSq(head.x, head.y, other.segments[0].x, other.segments[0].y);
        if (d2 < 440 * 440) {
          other.slowedUntil = now + 4000;
          pushBuff(other, 'slowdown', 4000);
        }
      }
    }
  }

  private eliminateSnake(
    victim: InternalSnake,
    reason: KillFeedItem['reason'],
    killer?: InternalSnake,
  ): void {
    if (!victim.alive) return;

    if (victim.shieldCharges > 0 && reason !== 'zone') {
      victim.shieldCharges -= 1;
      victim.invulnerableUntil = Date.now() + 1400;
      victim.activePowerUps = victim.activePowerUps.filter((p) => p.type !== 'shield' || victim.shieldCharges > 0);
      if (reason === 'wall' || reason === 'obstacle') {
        victim.angle = normalizeAngle(victim.angle + Math.PI * 0.75);
        victim.targetAngle = victim.angle;
      }
      return;
    }

    victim.alive = false;
    victim.boosting = false;
    victim.deathTime = Date.now();
    if (this.mode === 'battle_royale' || this.settings.isRanked) {
      victim.spectating = true;
    }

    if (killer && killer.id !== victim.id) {
      killer.kills += 1;
      killer.score += 100;
      if (this.mode === 'team' && (killer.team === 'red' || killer.team === 'blue')) {
        this.teamScores[killer.team] += 100;
      }
    }

    this.killFeed.unshift({
      id: this.nextId('kf'),
      killerName: killer ? killer.name : reason === 'zone' ? 'Storm Zone' : reason === 'obstacle' ? 'Obstacle' : 'Arena Wall',
      victimName: victim.name,
      reason,
      timestamp: Date.now(),
    });
    this.killFeed = this.killFeed.slice(0, 6);

    const dropStep = Math.max(1, Math.floor(victim.segments.length / Math.min(35, victim.segments.length)));
    for (let i = 0; i < victim.segments.length; i += dropStep) {
      const seg = victim.segments[i];
      const id = this.nextId('drop');
      this.foods.set(id, {
        id,
        x: clamp(seg.x + (Math.random() - 0.5) * 18, 30, this.arenaWidth - 30),
        y: clamp(seg.y + (Math.random() - 0.5) * 18, 30, this.arenaHeight - 30),
        value: 20,
        radius: 10,
        color: '#fde047',
        kind: 'dropped',
        createdAt: Date.now(),
      });
    }

    if (victim.isBot && this.mode !== 'battle_royale') {
      setTimeout(() => {
        if (this.status === 'playing' && this.snakes.has(victim.playerId)) {
          this.resetSnakeForSpawn(victim, Date.now());
        }
      }, 2800);
    }
  }

  private recordReplayKeyframe(now: number): void {
    // Capture 5 Hz keyframes (every 5 ticks) up to 450 frames (~90 seconds)
    if (this.tick % 5 !== 0) return;
    if (this.replayFrames.length >= 450) {
      this.replayFrames.shift();
    }
    const snakesFrame = [];
    for (const s of this.snakes.values()) {
      if (!s.alive) continue;
      // Compactly sample every 2nd segment (plus tail) to keep replay payload fast & light
      const compactSegs: Vec2[] = [];
      for (let i = 0; i < s.segments.length; i += 2) {
        compactSegs.push({ x: Math.round(s.segments[i].x), y: Math.round(s.segments[i].y) });
      }
      if (s.segments.length > 1) {
        const tail = s.segments[s.segments.length - 1];
        compactSegs.push({ x: Math.round(tail.x), y: Math.round(tail.y) });
      }
      snakesFrame.push({
        playerId: s.playerId,
        name: s.name,
        team: s.team,
        angle: Number(s.angle.toFixed(3)),
        score: s.score,
        kills: s.kills,
        boosting: s.boosting,
        shieldCharges: s.shieldCharges,
        invisibleUntil: s.invisibleUntil,
        customization: s.customization,
        segments: compactSegs,
      });
    }
    if (snakesFrame.length === 0) return;
    const foodsFrame = Array.from(this.foods.values())
      .slice(0, 180)
      .map((f) => ({
        id: f.id,
        x: Math.round(f.x),
        y: Math.round(f.y),
        value: f.value,
        radius: f.radius,
        color: f.color,
        kind: f.kind,
        powerUp: f.powerUp,
      }));
    this.replayFrames.push({
      tick: this.tick,
      tOffsetMs: now - this.matchStartedAt,
      snakes: snakesFrame,
      foods: foodsFrame,
      safeZone: this.safeZone ? { ...this.safeZone } : undefined,
      teamScores: this.mode === 'team' ? { ...this.teamScores } : undefined,
      activeEvent: this.activeEvent,
    });
  }

  public exportReplay(winnerName?: string): MatchReplay | undefined {
    if (this.replayFrames.length < 3) return undefined;
    const now = Date.now();
    return {
      replayId: `rep-${this.roomId}-${now.toString(36)}`,
      roomId: this.roomId,
      mode: this.mode,
      mapId: this.mapId,
      isRanked: this.settings.isRanked,
      tournamentId: this.settings.tournamentId,
      arenaWidth: this.arenaWidth,
      arenaHeight: this.arenaHeight,
      durationSec: Math.max(1, Math.round((now - this.matchStartedAt) / 1000)),
      recordedAt: new Date(now).toISOString(),
      winnerName: winnerName || this.winnerName,
      playerNames: Array.from(this.snakes.values()).map((s) => s.name),
      frameCount: this.replayFrames.length,
      obstacles: this.obstacles,
      frames: this.replayFrames,
    };
  }

  private step(): void {
    const now = Date.now();
    this.tick += 1;

    for (const [id, snake] of this.snakes.entries()) {
      if (!snake.isBot && snake.disconnectedAt && now - snake.disconnectedAt > 25000) {
        this.snakes.delete(id);
      }
    }

    if (this.status === 'playing') {
      this.updateBots(now);
      this.updateArenaEvents(now);
      this.updateSafeZone(now);
      this.replenishFood();

      for (const snake of this.snakes.values()) {
        if (!snake.alive) continue;

        snake.activePowerUps = snake.activePowerUps.filter((p) => p.expiresAt > now);
        const hasSpeedBuff = snake.activePowerUps.some((p) => p.type === 'speed');
        const hasMagnet =
          snake.activePowerUps.some((p) => p.type === 'magnet') ||
          this.activeEvent === 'magnet_storm' ||
          this.activeEvent === 'cyber_overdrive';
        const isSlowed = now < snake.slowedUntil;

        if (snake.boosting && snake.desiredLength <= MIN_BOOST_LENGTH) {
          snake.boosting = false;
          snake.boostCooldownUntil = now + 1200;
        }

        let targetSpeed = BASE_SPEED;
        if (snake.boosting) targetSpeed = BOOST_SPEED;
        if (hasSpeedBuff) targetSpeed *= 1.28;
        if (isSlowed) targetSpeed *= 0.65;
        snake.speed = targetSpeed;

        snake.angle = lerpAngle(snake.angle, snake.targetAngle, TURN_RATE * TICK_DT);

        const head = snake.segments[0];
        const nextHead: Vec2 = {
          x: head.x + Math.cos(snake.angle) * snake.speed * TICK_DT,
          y: head.y + Math.sin(snake.angle) * snake.speed * TICK_DT,
        };

        if (snake.boosting) {
          snake.desiredLength = Math.max(MIN_BOOST_LENGTH, snake.desiredLength - 1.8 * TICK_DT);
          if (this.tick - this.lastBoostDropTick >= 5 && Math.random() < 0.35) {
            this.lastBoostDropTick = this.tick;
            const tail = snake.segments[snake.segments.length - 1];
            const id = this.nextId('boost-orb');
            this.foods.set(id, {
              id,
              x: tail.x,
              y: tail.y,
              value: 6,
              radius: 5,
              color: '#38bdf8',
              kind: 'normal',
              createdAt: now,
            });
          }
        }

        snake.trail.unshift(nextHead);
        const targetCount = Math.max(8, Math.floor(snake.desiredLength));
        const newSegments: Vec2[] = [nextHead];
        let accumulated = 0;
        let trailIdx = 1;
        let prev = nextHead;

        while (newSegments.length < targetCount && trailIdx < snake.trail.length) {
          const curr = snake.trail[trailIdx];
          const segDist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
          if (accumulated + segDist >= SEGMENT_SPACING) {
            const remain = SEGMENT_SPACING - accumulated;
            const t = segDist > 0 ? remain / segDist : 0;
            const pt = {
              x: prev.x + (curr.x - prev.x) * t,
              y: prev.y + (curr.y - prev.y) * t,
            };
            newSegments.push(pt);
            prev = pt;
            accumulated = 0;
          } else {
            accumulated += segDist;
            prev = curr;
            trailIdx += 1;
          }
        }
        while (newSegments.length < targetCount) {
          const last = newSegments[newSegments.length - 1];
          newSegments.push({ ...last });
        }
        snake.segments = newSegments;
        snake.length = newSegments.length;
        if (snake.trail.length > targetCount * 4 + 20) {
          snake.trail.length = targetCount * 4 + 20;
        }

        const magnetRadiusSq = hasMagnet ? 170 * 170 : 0;
        const eatRadiusSq = (HEAD_RADIUS + 14) * (HEAD_RADIUS + 14);
        for (const [foodId, food] of this.foods.entries()) {
          const d2 = distanceSq(nextHead.x, nextHead.y, food.x, food.y);
          if (hasMagnet && d2 < magnetRadiusSq && d2 > 4) {
            const d = Math.sqrt(d2);
            food.x += ((nextHead.x - food.x) / d) * 280 * TICK_DT;
            food.y += ((nextHead.y - food.y) / d) * 280 * TICK_DT;
          }
          if (d2 <= eatRadiusSq) {
            this.foods.delete(foodId);
            snake.score += food.value;
            snake.foodEaten += 1;
            snake.desiredLength = Math.min(260, snake.desiredLength + food.value * 0.075);
            if (this.mode === 'team' && (snake.team === 'red' || snake.team === 'blue')) {
              this.teamScores[snake.team] += food.value;
            }
            if (food.powerUp) {
              this.applyPowerUp(snake, food.powerUp, now);
            }
          }
        }
      }

      for (const snake of this.snakes.values()) {
        if (!snake.alive) continue;
        const head = snake.segments[0];

        if (
          head.x < HEAD_RADIUS ||
          head.x > this.arenaWidth - HEAD_RADIUS ||
          head.y < HEAD_RADIUS ||
          head.y > this.arenaHeight - HEAD_RADIUS
        ) {
          this.eliminateSnake(snake, 'wall');
          continue;
        }

        let hitObstacle = false;
        for (const obs of this.obstacles) {
          if (
            head.x + HEAD_RADIUS > obs.x &&
            head.x - HEAD_RADIUS < obs.x + obs.w &&
            head.y + HEAD_RADIUS > obs.y &&
            head.y - HEAD_RADIUS < obs.y + obs.h
          ) {
            hitObstacle = true;
            break;
          }
        }
        if (hitObstacle) {
          this.eliminateSnake(snake, 'obstacle');
          continue;
        }

        if (this.safeZone) {
          const dCenter = Math.hypot(head.x - this.safeZone.centerX, head.y - this.safeZone.centerY);
          if (dCenter > this.safeZone.currentRadius) {
            snake.zoneTickAccumulator += TICK_DT;
            if (snake.zoneTickAccumulator >= 0.4) {
              snake.zoneTickAccumulator = 0;
              snake.desiredLength -= 2.2;
              if (snake.desiredLength <= 7) {
                this.eliminateSnake(snake, 'zone');
                continue;
              }
            }
          } else {
            snake.zoneTickAccumulator = 0;
          }
        }

        if (now < snake.invulnerableUntil) continue;
        const hitDistSq = (HEAD_RADIUS + BODY_RADIUS - 3) * (HEAD_RADIUS + BODY_RADIUS - 3);
        let killer: InternalSnake | undefined;
        for (const other of this.snakes.values()) {
          if (other.id === snake.id || !other.alive) continue;
          if (this.mode === 'team' && other.team === snake.team) continue;
          for (let i = 0; i < other.segments.length; i++) {
            const seg = other.segments[i];
            if (distanceSq(head.x, head.y, seg.x, seg.y) <= hitDistSq) {
              if (i === 0 && snake.length > other.length + 3) {
                continue;
              }
              killer = other;
              break;
            }
          }
          if (killer) break;
        }
        if (killer) {
          this.eliminateSnake(snake, 'collision', killer);
        }
      }

      this.recordReplayKeyframe(now);
      this.checkMatchEndConditions(now);
    }

    this.onBroadcast(this.roomId, this.buildSnapshot(now));
  }

  private checkMatchEndConditions(now: number): void {
    if (this.status !== 'playing') return;

    const aliveSnakes = Array.from(this.snakes.values()).filter((s) => s.alive);
    const totalParticipants = this.snakes.size;

    if (this.mode === 'team' && this.matchEndsAt > 0 && now >= this.matchEndsAt) {
      this.status = 'ended';
      this.winnerTeam = this.teamScores.red >= this.teamScores.blue ? 'red' : 'blue';
      this.finalizeMatch();
    } else if (this.mode === 'battle_royale') {
      if (totalParticipants >= 2 && aliveSnakes.length <= 1) {
        this.status = 'ended';
        if (aliveSnakes[0]) {
          this.winnerPlayerId = aliveSnakes[0].playerId;
          this.winnerName = aliveSnakes[0].name;
        }
        this.finalizeMatch();
      } else if (this.matchEndsAt > 0 && now >= this.matchEndsAt) {
        this.status = 'ended';
        const top = aliveSnakes.sort((a, b) => b.score - a.score)[0];
        if (top) {
          this.winnerPlayerId = top.playerId;
          this.winnerName = top.name;
        }
        this.finalizeMatch();
      }
    } else if ((this.settings.isRanked || this.settings.tournamentId) && this.matchEndsAt > 0) {
      // Ranked/Tournament Arena ends either when timer expires OR last survivor remains
      if ((totalParticipants >= 2 && aliveSnakes.length <= 1) || now >= this.matchEndsAt) {
        this.status = 'ended';
        const sorted = Array.from(this.snakes.values()).sort((a, b) => {
          if (a.alive !== b.alive) return a.alive ? -1 : 1;
          return b.score - a.score || b.kills - a.kills;
        });
        if (sorted[0]) {
          this.winnerPlayerId = sorted[0].playerId;
          this.winnerName = sorted[0].name;
        }
        this.finalizeMatch();
      }
    }
  }

  public forceEndForValidation(): void {
    if (this.status === 'playing') {
      this.status = 'ended';
      this.finalizeMatch();
    }
  }

  private finalizeMatch(): void {
    if (this.matchEndedReported) return;
    this.matchEndedReported = true;
    const now = Date.now();
    const sorted = Array.from(this.snakes.values()).sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      return b.score - a.score || b.kills - a.kills;
    });

    if (!this.winnerName && sorted[0]) {
      this.winnerPlayerId = sorted[0].playerId;
      this.winnerName = sorted[0].name;
    }

    const humanParticipants = sorted
      .filter((s) => !s.isBot)
      .map((s, idx) => ({
        playerId: s.playerId,
        elo: s.elo || 1000,
        placement: idx + 1,
      }));
    const eloDeltas = this.settings.isRanked ? computeMultiplayerEloDeltas(humanParticipants) : {};
    const replay = this.exportReplay(this.winnerName);

    this.onMatchEnd({
      roomId: this.roomId,
      mode: this.mode,
      mapId: this.mapId,
      isRanked: this.settings.isRanked,
      tournamentId: this.settings.tournamentId,
      replay,
      snakes: sorted.map((s, idx) => ({
        playerId: s.playerId,
        name: s.name,
        elo: s.elo || 1000,
        eloDelta: this.settings.isRanked && !s.isBot ? eloDeltas[s.playerId] ?? 0 : undefined,
        score: s.score,
        length: s.length,
        kills: s.kills,
        foodEaten: s.foodEaten,
        placement: idx + 1,
        won:
          this.mode === 'team'
            ? s.team === this.winnerTeam
            : idx === 0 || s.playerId === this.winnerPlayerId,
        durationSec: Math.max(1, Math.round((now - s.spawnTime) / 1000)),
        isBot: s.isBot,
      })),
    });
  }

  public buildSnapshot(now = Date.now()): RoomSnapshot {
    const snakesOut: SnakeState[] = [];
    const leaderboard: LeaderboardEntry[] = [];

    for (const s of this.snakes.values()) {
      leaderboard.push({
        playerId: s.playerId,
        name: s.name,
        score: s.score,
        length: s.length,
        kills: s.kills,
        team: s.team,
        elo: s.elo,
        alive: s.alive,
        isBot: s.isBot,
      });

      if (!s.alive) continue;
      snakesOut.push({
        id: s.id,
        playerId: s.playerId,
        name: s.name,
        team: s.team,
        isBot: s.isBot,
        botDifficulty: s.botDifficulty,
        elo: s.elo,
        alive: s.alive,
        spectating: s.spectating,
        score: s.score,
        kills: s.kills,
        length: s.length,
        angle: s.angle,
        targetAngle: s.targetAngle,
        speed: s.speed,
        boosting: s.boosting,
        segments: s.segments,
        customization: s.customization,
        activePowerUps: s.activePowerUps,
        shieldCharges: s.shieldCharges,
        invisibleUntil: s.invisibleUntil,
        invulnerableUntil: s.invulnerableUntil,
        slowedUntil: s.slowedUntil,
        boostCooldownUntil: s.boostCooldownUntil,
        spawnTime: s.spawnTime,
      });
    }

    leaderboard.sort((a, b) => b.score - a.score);

    return {
      roomId: this.roomId,
      roomCode: this.roomCode,
      tick: this.tick,
      serverTime: now,
      mode: this.mode,
      mapId: this.mapId,
      arenaWidth: this.arenaWidth,
      arenaHeight: this.arenaHeight,
      status: this.status,
      isRanked: this.settings.isRanked,
      tournamentId: this.settings.tournamentId,
      matchEndsAt: this.matchEndsAt || undefined,
      timeRemainingSec: this.matchEndsAt ? Math.max(0, Math.ceil((this.matchEndsAt - now) / 1000)) : undefined,
      activeEvent: this.activeEvent,
      eventEndsAt: this.eventEndsAt || undefined,
      safeZone: this.safeZone ? { ...this.safeZone } : undefined,
      teamScores: this.mode === 'team' ? { ...this.teamScores } : undefined,
      winnerTeam: this.winnerTeam,
      winnerPlayerId: this.winnerPlayerId,
      winnerName: this.winnerName,
      obstacles: this.obstacles,
      foods: Array.from(this.foods.values()),
      snakes: snakesOut,
      leaderboard: leaderboard.slice(0, 15),
      killFeed: this.killFeed,
      connectedHumans: this.getHumanCount(),
      spectatorCount: this.spectators.size,
    };
  }

  public getHumanCount(): number {
    let count = 0;
    for (const s of this.snakes.values()) {
      if (!s.isBot && !s.disconnectedAt) count++;
    }
    return count;
  }

  public getSummary(): RoomSummary {
    return {
      roomId: this.roomId,
      roomCode: this.roomCode,
      name: this.settings.roomName || `${this.mode.toUpperCase()} • ${this.mapId}`,
      mode: this.mode,
      mapId: this.mapId,
      playerCount: this.getHumanCount(),
      maxPlayers: this.settings.maxPlayers,
      isPrivate: this.settings.isPrivate,
      isRanked: this.settings.isRanked,
      tournamentId: this.settings.tournamentId,
      status: this.status,
    };
  }
}
