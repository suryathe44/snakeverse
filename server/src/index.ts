import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import {
  FOOD_SKINS,
  SNAKE_SKINS,
  SNAKE_TRAILS,
  STATIC_CHALLENGES,
  getCurrentSeason,
  getDailyChallenge,
  getSeasonalChallenges,
  type BotDifficulty,
  type GameModeId,
  type MapId,
  type MultiplayerModeId,
  type PlayerInputPacket,
  type RoomSettings,
  type SnakeCustomization,
  type TeamId,
} from '@snakeverse/shared';
import { StorageService, validateMatchSubmission } from './db/storage.js';
import { RoomManager } from './game/RoomManager.js';

const PORT = Number(process.env.PORT || 3001);
const app = express();
app.use(cors());
app.use(express.json());

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  transports: ['websocket', 'polling'],
});

const storage = new StorageService();
await storage.init();

const socketToPlayer = new Map<string, string>();

const roomManager = new RoomManager(
  (roomId, snapshot) => {
    io.to(roomId).emit('room:snapshot', snapshot);
  },
  async (payload) => {
    if (payload.replay) {
      await storage.saveReplay(payload.replay);
    }

    const humanSnakes = payload.snakes.filter((s) => !s.isBot);
    if (payload.tournamentId && humanSnakes.length > 0) {
      await storage.recordTournamentMatch(
        payload.tournamentId,
        humanSnakes.map((s) => ({
          playerId: s.playerId,
          name: s.name,
          elo: s.elo,
          score: s.score,
          kills: s.kills,
          won: s.won,
        })),
      );
    }

    for (const s of humanSnakes) {
      try {
        const result = await storage.recordMatchResult(s.playerId, s.name, {
          matchId: `${payload.roomId}-${Date.now()}-${s.playerId.slice(-4)}`,
          mode: payload.isRanked ? 'ranked' : payload.tournamentId ? 'tournament' : payload.mode,
          mapId: payload.mapId,
          score: s.score,
          length: s.length,
          kills: s.kills,
          foodEaten: s.foodEaten,
          placement: s.placement,
          durationSec: s.durationSec,
          won: s.won,
          isRanked: payload.isRanked,
          eloDelta: s.eloDelta,
          replayId: payload.replay?.replayId,
          tournamentId: payload.tournamentId,
        });

        for (const [sockId, pid] of socketToPlayer.entries()) {
          if (pid === s.playerId) {
            io.to(sockId).emit('profile:updated', result.profile);
            io.to(sockId).emit('match:summary', result.summary);
          }
        }
      } catch (err) {
        console.error('[MatchEnd] Error saving result:', err);
      }
    }
    roomManager.restartEndedRoom(payload.roomId);
  },
  (room, matchedPlayers) => {
    const snap = room.buildSnapshot();
    for (const p of matchedPlayers) {
      const sock = io.sockets.sockets.get(p.socketId);
      if (sock) {
        sock.join(room.roomId);
        sock.emit('ranked:match_ready', { roomId: room.roomId, mode: room.mode });
        sock.emit('room:joined', {
          roomId: room.roomId,
          roomCode: room.roomCode,
          mode: room.mode,
          mapId: room.mapId,
          isHost: false,
          snapshot: snap,
        });
      }
    }
  },
  (socketId, status) => {
    io.to(socketId).emit('ranked:queue_status', status);
  },
);

// REST Endpoints
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    serverTime: Date.now(),
    rooms: roomManager.listPublicRooms().length,
    season: getCurrentSeason(),
  });
});

app.get('/api/rooms', (_req, res) => {
  res.json({ rooms: roomManager.listPublicRooms() });
});

app.get('/api/challenges', (_req, res) => {
  res.json({
    season: getCurrentSeason(),
    daily: getDailyChallenge(),
    seasonal: getSeasonalChallenges(),
    challenges: STATIC_CHALLENGES,
  });
});

app.get('/api/replays', async (_req, res) => {
  const replays = await storage.listReplays(20);
  res.json({ replays });
});

app.get('/api/replays/:replayId', async (req, res) => {
  const replay = await storage.getReplay(req.params.replayId);
  if (!replay) {
    res.status(404).json({ error: 'Replay not found' });
    return;
  }
  res.json(replay);
});

app.get('/api/tournaments', async (_req, res) => {
  const tournaments = await storage.listTournaments();
  res.json({ tournaments });
});

app.post('/api/tournaments/:tournamentId/join', async (req, res) => {
  const { playerId, username } = req.body as { playerId?: string; username?: string };
  if (!playerId) {
    res.status(400).json({ error: 'playerId is required' });
    return;
  }
  const profile = await storage.getOrCreateProfile(playerId, username);
  const tournament = await storage.joinTournament(req.params.tournamentId, profile);
  if (!tournament) {
    res.status(404).json({ error: 'Tournament not found or already completed' });
    return;
  }
  res.json({ tournament });
});

app.get('/api/profile/:playerId', async (req, res) => {
  const username = typeof req.query.username === 'string' ? req.query.username : undefined;
  const profile = await storage.getOrCreateProfile(req.params.playerId, username);
  res.json(profile);
});

app.put('/api/profile/:playerId', async (req, res) => {
  const profile = await storage.getOrCreateProfile(req.params.playerId);
  const body = req.body as Partial<{
    username: string;
    selectedSkin: string;
    selectedTrail: string;
    selectedFoodSkin: string;
    customPrimaryColor: string;
    customSecondaryColor: string;
    unlockItem: { kind: 'skin' | 'trail' | 'food'; id: string };
  }>;

  if (body.username && body.username.trim()) {
    profile.username = body.username.trim().slice(0, 18);
  }
  if (body.customPrimaryColor) profile.customPrimaryColor = body.customPrimaryColor;
  if (body.customSecondaryColor) profile.customSecondaryColor = body.customSecondaryColor;

  if (body.unlockItem) {
    const { kind, id } = body.unlockItem;
    if (kind === 'skin' && !profile.unlockedSkins.includes(id)) {
      const def = SNAKE_SKINS.find((s) => s.id === id);
      if (def && profile.coins >= def.cost && profile.level >= def.unlockLevel) {
        profile.coins -= def.cost;
        profile.unlockedSkins.push(id);
      }
    } else if (kind === 'trail' && !profile.unlockedTrails.includes(id)) {
      const def = SNAKE_TRAILS.find((t) => t.id === id);
      if (def && profile.coins >= def.cost && profile.level >= def.unlockLevel) {
        profile.coins -= def.cost;
        profile.unlockedTrails.push(id);
      }
    } else if (kind === 'food' && !profile.unlockedFoodSkins.includes(id)) {
      const def = FOOD_SKINS.find((f) => f.id === id);
      if (def && profile.coins >= def.cost && profile.level >= def.unlockLevel) {
        profile.coins -= def.cost;
        profile.unlockedFoodSkins.push(id);
      }
    }
  }

  if (body.selectedSkin && profile.unlockedSkins.includes(body.selectedSkin)) {
    profile.selectedSkin = body.selectedSkin;
  }
  if (body.selectedTrail && profile.unlockedTrails.includes(body.selectedTrail)) {
    profile.selectedTrail = body.selectedTrail;
  }
  if (body.selectedFoodSkin && profile.unlockedFoodSkins.includes(body.selectedFoodSkin)) {
    profile.selectedFoodSkin = body.selectedFoodSkin;
  }

  await storage.saveProfile(profile);
  res.json(profile);
});

app.post('/api/profile/:playerId/daily-reward', async (req, res) => {
  const result = await storage.claimDailyReward(req.params.playerId);
  res.json(result);
});

app.post('/api/profile/:playerId/match-result', async (req, res) => {
  const body = req.body as {
    username?: string;
    mode: GameModeId;
    mapId: MapId;
    score: number;
    length: number;
    kills?: number;
    foodEaten?: number;
    durationSec: number;
    won: boolean;
    placement?: number;
  };

  // Competitive & Solo server-side validation
  const mode = body.mode || 'classic';
  if (mode === 'ranked' || mode === 'tournament') {
    res.status(403).json({ error: 'Ranked and Tournament scores can only be recorded by authoritative match rooms.' });
    return;
  }

  const safeScore = Math.round(Number(body.score) || 0);
  const safeLength = Math.round(Number(body.length) || 1);
  const safeKills = Math.round(Number(body.kills) || 0);
  const safeDuration = Math.round(Number(body.durationSec) || 1);

  const check = validateMatchSubmission({
    mode,
    mapId: body.mapId || 'classic-grid',
    score: safeScore,
    length: safeLength,
    kills: safeKills,
    durationSec: safeDuration,
    foodEaten: body.foodEaten,
  });
  if (!check.valid) {
    res.status(400).json({ error: check.reason });
    return;
  }

  const result = await storage.recordMatchResult(req.params.playerId, body.username || 'Player', {
    matchId: `solo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode,
    mapId: body.mapId || 'classic-grid',
    score: safeScore,
    length: safeLength,
    kills: safeKills,
    foodEaten: Math.max(0, Math.round(Number(body.foodEaten) || 0)),
    durationSec: safeDuration,
    won: Boolean(body.won),
    placement: body.placement,
  });
  res.json(result);
});

app.get('/api/leaderboard', async (req, res) => {
  const mode = typeof req.query.mode === 'string' ? req.query.mode : 'all';
  const rows = await storage.getLeaderboard(mode, 40);
  res.json({ rows });
});

app.get('/api/leaderboard/friends/:playerId', async (req, res) => {
  const rows = await storage.getFriendsLeaderboard(req.params.playerId);
  res.json({ rows });
});

app.post('/api/friends/:playerId', async (req, res) => {
  const { friendId } = req.body as { friendId: string };
  const friends = await storage.addFriend(req.params.playerId, friendId);
  res.json({ friends });
});

// Socket.IO Multiplayer
io.on('connection', (socket) => {
  socket.on('player:identify', async (payload: { playerId: string; username?: string }) => {
    if (!payload?.playerId) return;
    socketToPlayer.set(socket.id, payload.playerId);
    const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
    socket.emit('profile:updated', profile);

    const activeRoom = roomManager.getPlayerRoom(payload.playerId);
    if (activeRoom) {
      socket.join(activeRoom.roomId);
      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };
      activeRoom.addOrReconnectPlayer(payload.playerId, profile.username, custom, socket.id, false, false, undefined, profile.elo);
      socket.emit('room:joined', {
        roomId: activeRoom.roomId,
        roomCode: activeRoom.roomCode,
        mode: activeRoom.mode,
        mapId: activeRoom.mapId,
        isHost: activeRoom.hostPlayerId === payload.playerId,
        reconnected: true,
        snapshot: activeRoom.buildSnapshot(),
      });
    }
  });

  socket.on(
    'ranked:join_queue',
    async (payload: { playerId: string; username: string; mode: MultiplayerModeId }) => {
      if (!payload?.playerId) return;
      const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
      socketToPlayer.set(socket.id, payload.playerId);

      const prevRoom = roomManager.getPlayerRoom(payload.playerId);
      if (prevRoom) {
        socket.leave(prevRoom.roomId);
        prevRoom.removePlayer(payload.playerId);
        roomManager.clearPlayerRoom(payload.playerId);
      }

      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };

      const status = roomManager.joinRankedQueue({
        playerId: payload.playerId,
        username: profile.username,
        elo: profile.elo,
        mode: payload.mode || 'arena',
        customization: custom,
        socketId: socket.id,
        joinedAt: Date.now(),
      });
      socket.emit('ranked:queue_status', status);
    },
  );

  socket.on('ranked:leave_queue', (payload: { playerId: string }) => {
    if (!payload?.playerId) return;
    roomManager.leaveRankedQueue(payload.playerId);
    socket.emit('ranked:queue_status', {
      queued: false,
      mode: 'arena',
      queueSize: 0,
      waitSec: 0,
      elo: 1000,
      eloWindow: 150,
    });
  });

  socket.on(
    'tournament:join_match',
    async (payload: { playerId: string; username: string; tournamentId: string }) => {
      const tournament = await storage.getTournament(payload.tournamentId);
      if (!tournament || tournament.status !== 'active') {
        socket.emit('room:error', { message: 'Tournament is not currently active.' });
        return;
      }
      const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
      await storage.joinTournament(tournament.id, profile);
      socketToPlayer.set(socket.id, payload.playerId);

      const prevRoom = roomManager.getPlayerRoom(payload.playerId);
      if (prevRoom) {
        socket.leave(prevRoom.roomId);
        prevRoom.removePlayer(payload.playerId);
      }

      const room = roomManager.findOrCreateTournamentRoom(tournament);
      roomManager.setPlayerRoom(payload.playerId, room.roomId);
      socket.join(room.roomId);

      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };
      room.addOrReconnectPlayer(payload.playerId, profile.username, custom, socket.id, false, false, undefined, profile.elo);
      socket.emit('room:joined', {
        roomId: room.roomId,
        roomCode: room.roomCode,
        mode: room.mode,
        mapId: room.mapId,
        isHost: false,
        snapshot: room.buildSnapshot(),
      });
    },
  );

  socket.on(
    'matchmaking:join',
    async (payload: {
      playerId: string;
      username: string;
      mode: MultiplayerModeId;
      mapId?: MapId;
      allowBots?: boolean;
      botDifficulty?: BotDifficulty;
      team?: TeamId;
      spectate?: boolean;
    }) => {
      const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
      socketToPlayer.set(socket.id, payload.playerId);
      roomManager.leaveRankedQueue(payload.playerId);

      const prevRoom = roomManager.getPlayerRoom(payload.playerId);
      if (prevRoom) {
        socket.leave(prevRoom.roomId);
        prevRoom.removePlayer(payload.playerId);
      }

      const room = roomManager.findOrCreatePublicRoom(
        payload.mode,
        payload.mapId,
        Boolean(payload.allowBots),
        payload.botDifficulty || 'medium',
      );
      roomManager.setPlayerRoom(payload.playerId, room.roomId);
      socket.join(room.roomId);

      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };
      room.addOrReconnectPlayer(
        payload.playerId,
        profile.username,
        custom,
        socket.id,
        false,
        Boolean(payload.spectate),
        payload.team,
        profile.elo,
      );

      socket.emit('room:joined', {
        roomId: room.roomId,
        roomCode: room.roomCode,
        mode: room.mode,
        mapId: room.mapId,
        isHost: false,
        snapshot: room.buildSnapshot(),
      });
    },
  );

  socket.on(
    'room:create_private',
    async (payload: {
      playerId: string;
      username: string;
      settings: Partial<RoomSettings>;
    }) => {
      const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
      socketToPlayer.set(socket.id, payload.playerId);
      roomManager.leaveRankedQueue(payload.playerId);

      const prevRoom = roomManager.getPlayerRoom(payload.playerId);
      if (prevRoom) {
        socket.leave(prevRoom.roomId);
        prevRoom.removePlayer(payload.playerId);
      }

      const subMode: MultiplayerModeId = payload.settings.subMode || 'arena';
      const room = roomManager.createRoom(
        {
          mode: 'friends',
          subMode,
          mapId: payload.settings.mapId || 'neon-cyber',
          arenaSize: payload.settings.arenaSize || 'medium',
          maxPlayers: Math.max(2, Math.min(50, payload.settings.maxPlayers || 16)),
          isPrivate: true,
          allowBots: Boolean(payload.settings.allowBots),
          botCount: payload.settings.allowBots ? Math.min(10, payload.settings.botCount || 4) : 0,
          botDifficulty: payload.settings.botDifficulty || 'medium',
          matchDurationSec: payload.settings.matchDurationSec || 180,
          roomName: payload.settings.roomName || `${profile.username}'s Room`,
        },
        payload.playerId,
      );

      roomManager.setPlayerRoom(payload.playerId, room.roomId);
      socket.join(room.roomId);

      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };
      room.addOrReconnectPlayer(payload.playerId, profile.username, custom, socket.id, false, false, undefined, profile.elo);
      room.startLoop();

      socket.emit('room:joined', {
        roomId: room.roomId,
        roomCode: room.roomCode,
        mode: room.mode,
        mapId: room.mapId,
        isHost: true,
        snapshot: room.buildSnapshot(),
      });
    },
  );

  socket.on(
    'room:join_by_code',
    async (payload: { playerId: string; username: string; roomCode: string; spectate?: boolean }) => {
      const room = roomManager.getRoomByCode(payload.roomCode);
      if (!room) {
        socket.emit('room:error', { message: `Room code "${payload.roomCode}" not found.` });
        return;
      }

      const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
      socketToPlayer.set(socket.id, payload.playerId);
      roomManager.leaveRankedQueue(payload.playerId);

      const prevRoom = roomManager.getPlayerRoom(payload.playerId);
      if (prevRoom && prevRoom.roomId !== room.roomId) {
        socket.leave(prevRoom.roomId);
        prevRoom.removePlayer(payload.playerId);
      }

      roomManager.setPlayerRoom(payload.playerId, room.roomId);
      socket.join(room.roomId);

      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };
      const snake = room.addOrReconnectPlayer(
        payload.playerId,
        profile.username,
        custom,
        socket.id,
        false,
        Boolean(payload.spectate),
        undefined,
        profile.elo,
      );
      if (!snake && !payload.spectate) {
        socket.emit('room:error', { message: 'Room is full. Joining as spectator.' });
        room.addOrReconnectPlayer(payload.playerId, profile.username, custom, socket.id, false, true, undefined, profile.elo);
      }

      socket.emit('room:joined', {
        roomId: room.roomId,
        roomCode: room.roomCode,
        mode: room.mode,
        mapId: room.mapId,
        isHost: room.hostPlayerId === payload.playerId,
        snapshot: room.buildSnapshot(),
      });
    },
  );

  socket.on(
    'room:join_by_id',
    async (payload: { playerId: string; username: string; roomId: string; spectate?: boolean }) => {
      const room = roomManager.getRoom(payload.roomId);
      if (!room) {
        socket.emit('room:error', { message: 'Room no longer exists.' });
        return;
      }
      const profile = await storage.getOrCreateProfile(payload.playerId, payload.username);
      socketToPlayer.set(socket.id, payload.playerId);
      roomManager.setPlayerRoom(payload.playerId, room.roomId);
      socket.join(room.roomId);

      const custom: SnakeCustomization = {
        skinId: profile.selectedSkin,
        trailId: profile.selectedTrail,
        foodSkinId: profile.selectedFoodSkin,
        customPrimaryColor: profile.customPrimaryColor,
        customSecondaryColor: profile.customSecondaryColor,
      };
      room.addOrReconnectPlayer(
        payload.playerId,
        profile.username,
        custom,
        socket.id,
        false,
        Boolean(payload.spectate),
        undefined,
        profile.elo,
      );

      socket.emit('room:joined', {
        roomId: room.roomId,
        roomCode: room.roomCode,
        mode: room.mode,
        mapId: room.mapId,
        isHost: room.hostPlayerId === payload.playerId,
        snapshot: room.buildSnapshot(),
      });
    },
  );

  socket.on('room:start_private', (payload: { roomId: string; playerId: string }) => {
    const room = roomManager.getRoom(payload.roomId);
    if (!room) return;
    if (room.hostPlayerId === payload.playerId) {
      room.startMatch();
    }
  });

  socket.on('room:save_replay', async (payload: { roomId: string }) => {
    const room = roomManager.getRoom(payload.roomId);
    if (!room) return;
    const replay = room.exportReplay();
    if (replay) {
      await storage.saveReplay(replay);
      socket.emit('replay:saved', { replayId: replay.replayId });
    }
  });

  socket.on('room:leave', (payload: { playerId: string }) => {
    roomManager.leaveRankedQueue(payload.playerId);
    const room = roomManager.getPlayerRoom(payload.playerId);
    if (room) {
      socket.leave(room.roomId);
      room.removePlayer(payload.playerId);
      roomManager.clearPlayerRoom(payload.playerId);
    }
  });

  socket.on('player:input', (packet: PlayerInputPacket) => {
    const playerId = socketToPlayer.get(socket.id);
    if (!playerId) return;
    const room = roomManager.getPlayerRoom(playerId);
    if (room) {
      room.handleInput(playerId, packet);
    }
  });

  socket.on('player:respawn', () => {
    const playerId = socketToPlayer.get(socket.id);
    if (!playerId) return;
    const room = roomManager.getPlayerRoom(playerId);
    if (room) {
      room.respawnPlayer(playerId);
    }
  });

  socket.on('player:spectate', (payload: { spectating: boolean }) => {
    const playerId = socketToPlayer.get(socket.id);
    if (!playerId) return;
    const room = roomManager.getPlayerRoom(playerId);
    if (room) {
      room.setSpectating(playerId, Boolean(payload?.spectating));
    }
  });

  socket.on('disconnect', () => {
    const playerId = socketToPlayer.get(socket.id);
    socketToPlayer.delete(socket.id);
    if (playerId) {
      roomManager.leaveRankedQueue(playerId);
      const room = roomManager.getPlayerRoom(playerId);
      if (room) {
        room.markDisconnected(playerId);
      }
    }
  });
});

// Serve built client static bundle if present (for production deployment)
const clientDist = path.resolve(process.cwd(), '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

httpServer.listen(PORT, () => {
  console.log(`[SNAKEVERSE Server] Listening on http://localhost:${PORT}`);
});
