import type {
  BotDifficulty,
  GlobalTournament,
  MapId,
  MultiplayerModeId,
  RankedQueueStatus,
  RoomSettings,
  RoomSnapshot,
  RoomSummary,
  SnakeCustomization,
} from '@snakeverse/shared';
import { GameRoom, type MatchEndCallbackPayload } from './GameRoom.js';

export interface QueuedRankedPlayer {
  playerId: string;
  username: string;
  elo: number;
  mode: MultiplayerModeId;
  customization: SnakeCustomization;
  socketId: string;
  joinedAt: number;
}

export class RoomManager {
  private rooms = new Map<string, GameRoom>();
  private codeToRoomId = new Map<string, string>();
  private playerToRoomId = new Map<string, string>();
  private rankedQueue = new Map<string, QueuedRankedPlayer>();
  private queueTimer?: NodeJS.Timeout;

  private readonly onBroadcast: (roomId: string, snapshot: RoomSnapshot) => void;
  private readonly onMatchEnd: (payload: MatchEndCallbackPayload) => void;
  private readonly onRankedMatched?: (room: GameRoom, players: QueuedRankedPlayer[]) => void;
  private readonly onQueueStatus?: (socketId: string, status: RankedQueueStatus) => void;

  constructor(
    onBroadcast: (roomId: string, snapshot: RoomSnapshot) => void,
    onMatchEnd: (payload: MatchEndCallbackPayload) => void,
    onRankedMatched?: (room: GameRoom, players: QueuedRankedPlayer[]) => void,
    onQueueStatus?: (socketId: string, status: RankedQueueStatus) => void,
  ) {
    this.onBroadcast = onBroadcast;
    this.onMatchEnd = onMatchEnd;
    this.onRankedMatched = onRankedMatched;
    this.onQueueStatus = onQueueStatus;
    this.seedDefaultPublicRooms();
    this.startRankedMatcher();
  }

  private seedDefaultPublicRooms(): void {
    this.createRoom({
      mode: 'arena',
      subMode: 'arena',
      mapId: 'neon-cyber',
      arenaSize: 'medium',
      maxPlayers: 50,
      isPrivate: false,
      allowBots: false,
      botCount: 0,
      matchDurationSec: 0,
      roomName: 'Neon Cyber Public Arena #1',
    });
    this.createRoom({
      mode: 'battle_royale',
      subMode: 'battle_royale',
      mapId: 'lava-world',
      arenaSize: 'large',
      maxPlayers: 40,
      isPrivate: false,
      allowBots: false,
      botCount: 0,
      matchDurationSec: 300,
      roomName: 'Volcanic Battle Royale #1',
    });
    this.createRoom({
      mode: 'team',
      subMode: 'team',
      mapId: 'space-arena',
      arenaSize: 'medium',
      maxPlayers: 30,
      isPrivate: false,
      allowBots: false,
      botCount: 0,
      matchDurationSec: 180,
      roomName: 'Cosmic Team Clash (Red vs Blue)',
    });
  }

  private startRankedMatcher(): void {
    this.queueTimer = setInterval(() => this.processRankedQueue(), 1200);
  }

  public joinRankedQueue(entry: QueuedRankedPlayer): RankedQueueStatus {
    this.rankedQueue.set(entry.playerId, entry);
    const sameMode = Array.from(this.rankedQueue.values()).filter((q) => q.mode === entry.mode);
    const status: RankedQueueStatus = {
      queued: true,
      mode: entry.mode,
      queueSize: sameMode.length,
      waitSec: 0,
      elo: entry.elo,
      eloWindow: 150,
    };
    this.processRankedQueue();
    return status;
  }

  public leaveRankedQueue(playerId: string): void {
    this.rankedQueue.delete(playerId);
  }

  private processRankedQueue(): void {
    if (this.rankedQueue.size === 0) return;
    const now = Date.now();
    const modes: MultiplayerModeId[] = ['arena', 'battle_royale', 'team'];

    for (const mode of modes) {
      const pool = Array.from(this.rankedQueue.values())
        .filter((q) => q.mode === mode)
        .sort((a, b) => a.joinedAt - b.joinedAt);

      if (pool.length >= 2) {
        const anchor = pool[0];
        const anchorWait = Math.floor((now - anchor.joinedAt) / 1000);
        const window = Math.min(1200, 150 + anchorWait * 30);
        const matched = pool.filter((q) => Math.abs(q.elo - anchor.elo) <= window).slice(0, 12);

        if (matched.length >= 2) {
          for (const m of matched) {
            this.rankedQueue.delete(m.playerId);
          }
          const mapByMode: Record<MultiplayerModeId, MapId> = {
            arena: 'neon-cyber',
            battle_royale: 'lava-world',
            team: 'space-arena',
          };
          const room = this.createRoom({
            mode: 'ranked',
            subMode: mode,
            mapId: mapByMode[mode],
            arenaSize: mode === 'battle_royale' ? 'large' : 'small',
            maxPlayers: 12,
            isPrivate: false,
            isRanked: true,
            allowBots: false,
            botCount: 0,
            matchDurationSec: mode === 'team' ? 150 : 120,
            roomName: `Ranked ${mode.toUpperCase()} Match`,
          });
          for (const m of matched) {
            this.setPlayerRoom(m.playerId, room.roomId);
            room.addOrReconnectPlayer(m.playerId, m.username, m.customization, m.socketId, false, false, undefined, m.elo);
          }
          room.startMatch();
          this.onRankedMatched?.(room, matched);
        }
      }

      // Only notify players still remaining in the queue
      const remaining = Array.from(this.rankedQueue.values()).filter((q) => q.mode === mode);
      for (const q of remaining) {
        const waitSec = Math.floor((now - q.joinedAt) / 1000);
        const eloWindow = Math.min(1200, 150 + waitSec * 30);
        this.onQueueStatus?.(q.socketId, {
          queued: true,
          mode,
          queueSize: remaining.length,
          waitSec,
          elo: q.elo,
          eloWindow,
        });
      }
    }
  }

  private generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
      code = '';
      for (let i = 0; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
    } while (this.codeToRoomId.has(code));
    return code;
  }

  public createRoom(settings: RoomSettings, hostPlayerId?: string): GameRoom {
    const roomId = `room-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const roomCode = settings.isPrivate ? this.generateRoomCode() : undefined;
    const room = new GameRoom(roomId, settings, this.onBroadcast, this.onMatchEnd, roomCode, hostPlayerId);
    this.rooms.set(roomId, room);
    if (roomCode) {
      this.codeToRoomId.set(roomCode, roomId);
    }
    return room;
  }

  public findOrCreatePublicRoom(
    mode: MultiplayerModeId,
    mapId?: MapId,
    allowBots = false,
    botDifficulty: BotDifficulty = 'medium',
  ): GameRoom {
    for (const room of this.rooms.values()) {
      if (
        !room.settings.isPrivate &&
        !room.settings.isRanked &&
        !room.settings.tournamentId &&
        room.mode === mode &&
        room.status !== 'ended' &&
        room.getHumanCount() < room.settings.maxPlayers &&
        (!mapId || room.mapId === mapId) &&
        room.settings.allowBots === allowBots &&
        (!allowBots || (room.settings.botDifficulty || 'medium') === botDifficulty)
      ) {
        return room;
      }
    }

    return this.createRoom({
      mode,
      subMode: mode,
      mapId: mapId || (mode === 'battle_royale' ? 'lava-world' : mode === 'team' ? 'space-arena' : 'neon-cyber'),
      arenaSize: mode === 'battle_royale' ? 'large' : 'medium',
      maxPlayers: mode === 'battle_royale' ? 40 : 50,
      isPrivate: false,
      allowBots,
      botCount: allowBots ? 8 : 0,
      botDifficulty,
      matchDurationSec: mode === 'team' ? 180 : 300,
      roomName: `${mode.toUpperCase()} Arena`,
    });
  }

  public findOrCreateTournamentRoom(tournament: GlobalTournament): GameRoom {
    for (const room of this.rooms.values()) {
      if (
        room.settings.tournamentId === tournament.id &&
        room.status !== 'ended' &&
        room.getHumanCount() < room.settings.maxPlayers
      ) {
        return room;
      }
    }

    return this.createRoom({
      mode: 'tournament',
      subMode: tournament.mode,
      mapId: tournament.mapId,
      arenaSize: tournament.mode === 'battle_royale' ? 'large' : 'medium',
      maxPlayers: 24,
      isPrivate: false,
      tournamentId: tournament.id,
      allowBots: false,
      botCount: 0,
      matchDurationSec: 150,
      roomName: tournament.title,
    });
  }

  public getRoom(roomId: string): GameRoom | undefined {
    return this.rooms.get(roomId);
  }

  public getRoomByCode(code: string): GameRoom | undefined {
    const roomId = this.codeToRoomId.get(code.trim().toUpperCase());
    return roomId ? this.rooms.get(roomId) : undefined;
  }

  public setPlayerRoom(playerId: string, roomId: string): void {
    this.playerToRoomId.set(playerId, roomId);
  }

  public getPlayerRoom(playerId: string): GameRoom | undefined {
    const rid = this.playerToRoomId.get(playerId);
    return rid ? this.rooms.get(rid) : undefined;
  }

  public clearPlayerRoom(playerId: string): void {
    this.playerToRoomId.delete(playerId);
  }

  public listPublicRooms(): RoomSummary[] {
    const list: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.settings.isPrivate) {
        list.push(room.getSummary());
      }
    }
    return list;
  }

  public restartEndedRoom(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    if (room.status === 'ended' && !room.settings.isPrivate && !room.settings.isRanked) {
      setTimeout(() => {
        if (this.rooms.has(roomId) && room.status === 'ended') {
          room.startMatch();
        }
      }, 6000);
    }
  }
}
