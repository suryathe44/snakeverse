import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  INITIAL_UNLOCKED_MAPS,
  STATIC_CHALLENGES,
  getCurrentSeason,
  getDailyChallenge,
  getRankTierInfo,
  getSeasonalChallenges,
  xpRequiredForLevel,
  type BotDifficulty,
  type ChallengeDefinition,
  type ClassicBoardSize,
  type ClassicObstaclePreset,
  type ClassicSpeed,
  type GameModeId,
  type GlobalLeaderboardRow,
  type GlobalTournament,
  type GraphicsQuality,
  type MapId,
  type MatchReplay,
  type MatchReplayMeta,
  type MatchResultSummary,
  type MultiplayerModeId,
  type PlayerProfile,
  type RankedQueueStatus,
  type RoomSnapshot,
  type RoomSummary,
  type SeasonInfo,
  type TeamId,
} from '@snakeverse/shared';
import { soundEngine } from './audio/soundEngine';
import { SoloCanvas, type SoloConfig } from './components/SoloCanvas';
import { MultiplayerCanvas } from './components/MultiplayerCanvas';
import { ReplayViewer } from './components/ReplayViewer';
import { CollectionView, LeaderboardView, MapSelectorGrid, ProfileView, TournamentsView } from './components/HubViews';

const API_BASE = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SERVER_URL || '').replace(/\/$/, '');

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

function createOfflineFallbackProfile(playerId: string, username?: string): PlayerProfile {
  const saved = localStorage.getItem(`snakeverse_offline_profile_${playerId}`);
  if (saved) {
    try {
      return JSON.parse(saved) as PlayerProfile;
    } catch {
      // ignore
    }
  }
  return {
    playerId,
    username: (username || `Viper_${playerId.slice(-4)}`).slice(0, 18),
    level: 1,
    xp: 0,
    xpToNext: xpRequiredForLevel(1),
    coins: 150,
    elo: 1000,
    rankTier: 'Bronze',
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

type NavTab =
  | 'home'
  | 'modes'
  | 'multiplayer'
  | 'tournaments'
  | 'friends'
  | 'collection'
  | 'leaderboards'
  | 'profile'
  | 'settings';

function getOrCreatePlayerId(): string {
  const params = new URLSearchParams(window.location.search);
  const playerSlot = params.get('player');
  if (playerSlot) {
    const slotKey = `snakeverse_player_slot_${playerSlot}`;
    let sid = sessionStorage.getItem(slotKey);
    if (!sid) {
      sid = `pl-${playerSlot}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      sessionStorage.setItem(slotKey, sid);
    }
    return sid;
  }
  const key = 'snakeverse_player_id';
  let id = localStorage.getItem(key);
  if (!id) {
    id = `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    localStorage.setItem(key, id);
  }
  return id;
}

function getStoredUsername(): string {
  const params = new URLSearchParams(window.location.search);
  const playerSlot = params.get('player');
  if (playerSlot) {
    return sessionStorage.getItem(`snakeverse_username_slot_${playerSlot}`) || '';
  }
  return localStorage.getItem('snakeverse_username') || '';
}

function saveStoredUsername(name: string): void {
  const clean = name.trim().slice(0, 18);
  const params = new URLSearchParams(window.location.search);
  const playerSlot = params.get('player');
  if (playerSlot) {
    sessionStorage.setItem(`snakeverse_username_slot_${playerSlot}`, clean);
  } else {
    localStorage.setItem('snakeverse_username', clean);
  }
}

export const App: React.FC = () => {
  const [playerId] = useState<string>(() => getOrCreatePlayerId());
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [nicknameInput, setNicknameInput] = useState<string>(() => getStoredUsername());
  const [tab, setTab] = useState<NavTab>('home');
  const [connected, setConnected] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Active Game Sessions
  const [soloConfig, setSoloConfig] = useState<SoloConfig | null>(null);
  const [mpRoom, setMpRoom] = useState<{
    snapshot: RoomSnapshot;
    isHost: boolean;
  } | null>(null);
  const [matchSummary, setMatchSummary] = useState<MatchResultSummary | null>(null);

  // Classic / Infinite Config
  const [selectedMap, setSelectedMap] = useState<MapId>('neon-cyber');
  const [classicBoard, setClassicBoard] = useState<ClassicBoardSize>('medium');
  const [classicSpeed, setClassicSpeed] = useState<ClassicSpeed>('normal');
  const [classicObs, setClassicObs] = useState<ClassicObstaclePreset>('pillars');
  const [wrapWalls, setWrapWalls] = useState(false);
  const [specialFoods, setSpecialFoods] = useState(true);

  // Multiplayer & Friends Config
  const [mpRooms, setMpRooms] = useState<RoomSummary[]>([]);
  const [practiceBots, setPracticeBots] = useState(false);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>('medium');
  const [preferredTeam, setPreferredTeam] = useState<TeamId>('none');
  const [joinCode, setJoinCode] = useState('');
  const [privateSubMode, setPrivateSubMode] = useState<MultiplayerModeId>('arena');
  const [privateSize, setPrivateSize] = useState<'small' | 'medium' | 'large'>('medium');
  const [privateMaxPlayers, setPrivateMaxPlayers] = useState(16);
  const [privateBots, setPrivateBots] = useState(false);

  // Ranked, Tournaments, Seasons & Replays
  const [rankedMode, setRankedMode] = useState<MultiplayerModeId>('arena');
  const [rankedQueue, setRankedQueue] = useState<RankedQueueStatus | null>(null);
  const [tournaments, setTournaments] = useState<GlobalTournament[]>([]);
  const [replays, setReplays] = useState<MatchReplayMeta[]>([]);
  const [activeReplay, setActiveReplay] = useState<MatchReplay | null>(null);
  const [seasonInfo, setSeasonInfo] = useState<SeasonInfo | null>(null);
  const [seasonalChallenges, setSeasonalChallenges] = useState<ChallengeDefinition[]>([]);

  // Challenges & Leaderboards
  const [dailyChallenge, setDailyChallenge] = useState<ChallengeDefinition | null>(null);
  const [challenges, setChallenges] = useState<ChallengeDefinition[]>([]);
  const [globalLb, setGlobalLb] = useState<GlobalLeaderboardRow[]>([]);
  const [friendsLb, setFriendsLb] = useState<GlobalLeaderboardRow[]>([]);
  const [lbMode, setLbMode] = useState('all');

  // Audio & Performance Settings
  const [sfxVol, setSfxVol] = useState(0.6);
  const [musicVol, setMusicVol] = useState(0.25);
  const [muted, setMuted] = useState(false);
  const [quality, setQuality] = useState<GraphicsQuality>(() => {
    const saved = localStorage.getItem('snakeverse_quality') as GraphicsQuality | null;
    return saved || 'high';
  });

  const socketRef = useRef<Socket | null>(null);
  const mpRoomRef = useRef<typeof mpRoom>(null);
  mpRoomRef.current = mpRoom;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  };

  const fetchProfileAndData = useCallback(async () => {
    const storedName = getStoredUsername();
    try {
      const profileUrl = storedName
        ? apiUrl(`/api/profile/${playerId}?username=${encodeURIComponent(storedName)}`)
        : apiUrl(`/api/profile/${playerId}`);
      const [pRes, chRes, roomsRes, tourRes, repRes] = await Promise.all([
        fetch(profileUrl),
        fetch(apiUrl('/api/challenges')),
        fetch(apiUrl('/api/rooms')),
        fetch(apiUrl('/api/tournaments')),
        fetch(apiUrl('/api/replays')),
      ]);
      if (pRes.ok) {
        const pData: PlayerProfile = await pRes.json();
        setProfile(pData);
        setNicknameInput((prev) => prev || pData.username);
        localStorage.setItem(`snakeverse_offline_profile_${playerId}`, JSON.stringify(pData));
      } else {
        setProfile((prev) => prev || createOfflineFallbackProfile(playerId, storedName));
      }
      if (chRes.ok) {
        const chData = await chRes.json();
        setSeasonInfo(chData.season || getCurrentSeason());
        setDailyChallenge(chData.daily || getDailyChallenge());
        setSeasonalChallenges(chData.seasonal || getSeasonalChallenges());
        setChallenges(chData.challenges || STATIC_CHALLENGES);
      }
      if (roomsRes.ok) {
        const rData = await roomsRes.json();
        setMpRooms(rData.rooms || []);
      }
      if (tourRes.ok && tourRes.headers.get('content-type')?.includes('application/json')) {
        setTournaments((await tourRes.json()).tournaments || []);
      }
      if (repRes.ok && repRes.headers.get('content-type')?.includes('application/json')) {
        setReplays((await repRes.json()).replays || []);
      }
    } catch {
      // Graceful offline/sandbox fallback so Solo/Classic/Infinite/Challenges always launch immediately
      setProfile((prev) => prev || createOfflineFallbackProfile(playerId, storedName));
      setSeasonInfo((prev) => prev || getCurrentSeason());
      setDailyChallenge((prev) => prev || getDailyChallenge());
      setSeasonalChallenges((prev) => (prev.length > 0 ? prev : getSeasonalChallenges()));
      setChallenges((prev) => (prev.length > 0 ? prev : STATIC_CHALLENGES));
    }
  }, [playerId]);

  const fetchLeaderboards = useCallback(async () => {
    try {
      const [gRes, fRes] = await Promise.all([
        fetch(apiUrl(`/api/leaderboard?mode=${lbMode}`)),
        fetch(apiUrl(`/api/leaderboard/friends/${playerId}`)),
      ]);
      if (gRes.ok) setGlobalLb((await gRes.json()).rows || []);
      if (fRes.ok) setFriendsLb((await fRes.json()).rows || []);
    } catch {
      // ignore
    }
  }, [lbMode, playerId]);

  useEffect(() => {
    fetchProfileAndData();
  }, [fetchProfileAndData]);

  useEffect(() => {
    fetchLeaderboards();
  }, [fetchLeaderboards]);

  useEffect(() => {
    const socket = io(API_BASE || '/', { transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setErrorBanner(null);
      const storedName = getStoredUsername();
      socket.emit('player:identify', { playerId, username: storedName || undefined });
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('profile:updated', (p: PlayerProfile) => {
      setProfile(p);
    });

    socket.on('match:summary', (s: MatchResultSummary) => {
      setMatchSummary(s);
    });

    socket.on(
      'room:joined',
      (payload: { snapshot: RoomSnapshot; isHost: boolean; reconnected?: boolean }) => {
        setRankedQueue(null);
        setMatchSummary(null);
        setMpRoom({ snapshot: payload.snapshot, isHost: payload.isHost });
        if (payload.reconnected) showToast('Reconnected to your active match!');
      },
    );

    socket.on('ranked:queue_status', (status: RankedQueueStatus) => {
      if (mpRoomRef.current) {
        setRankedQueue(null);
        return;
      }
      setRankedQueue(status.queued ? status : null);
    });

    socket.on('ranked:match_ready', () => {
      setRankedQueue(null);
      soundEngine.playVictory();
      showToast('Ranked Match Found!');
    });

    socket.on('room:error', (payload: { message: string }) => {
      setErrorBanner(payload.message);
      setTimeout(() => setErrorBanner(null), 4000);
    });

    return () => {
      socket.disconnect();
    };
  }, [playerId]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (!soloConfig && !mpRoom) {
        fetch(apiUrl('/api/rooms'))
          .then((r) => r.json())
          .then((d) => setMpRooms(d.rooms || []))
          .catch(() => undefined);
      }
    }, 4000);
    return () => clearInterval(id);
  }, [soloConfig, mpRoom]);

  const updateProfile = async (payload: Record<string, unknown>) => {
    try {
      const res = await fetch(apiUrl(`/api/profile/${playerId}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const updated = await res.json();
        setProfile(updated);
        localStorage.setItem(`snakeverse_offline_profile_${playerId}`, JSON.stringify(updated));
      }
    } catch {
      if (profile && typeof payload.username === 'string') {
        const updated = { ...profile, username: payload.username.slice(0, 18) };
        setProfile(updated);
        localStorage.setItem(`snakeverse_offline_profile_${playerId}`, JSON.stringify(updated));
      }
    }
  };

  const commitNickname = async (rawName?: string) => {
    const clean = (rawName ?? nicknameInput).trim().slice(0, 18);
    if (!clean) return;
    saveStoredUsername(clean);
    setNicknameInput(clean);
    await updateProfile({ username: clean });
    socketRef.current?.emit('player:identify', { playerId, username: clean });
    showToast(`Player name set to "${clean}"!`);
  };

  const resolveActiveUsername = (): string => {
    const clean = nicknameInput.trim().slice(0, 18);
    if (clean && profile && clean !== profile.username) {
      saveStoredUsername(clean);
      updateProfile({ username: clean }).catch(() => undefined);
      socketRef.current?.emit('player:identify', { playerId, username: clean });
      return clean;
    }
    return profile?.username || clean || 'Viper';
  };

  const handleSoloResult = async (result: {
    mode: GameModeId;
    mapId: MapId;
    score: number;
    length: number;
    kills: number;
    foodEaten: number;
    durationSec: number;
    won: boolean;
  }) => {
    try {
      const res = await fetch(apiUrl(`/api/profile/${playerId}/match-result`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...result, username: resolveActiveUsername() }),
      });
      if (res.ok) {
        const data = await res.json();
        setProfile(data.profile);
        localStorage.setItem(`snakeverse_offline_profile_${playerId}`, JSON.stringify(data.profile));
        showToast(`+${data.summary.xpEarned} XP • +${data.summary.coinsEarned} Coins!`);
        fetchLeaderboards();
      }
    } catch {
      // Offline fallback progression
      if (profile) {
        const xpEarned = Math.max(25, Math.round(result.score * 0.35));
        const coinsEarned = Math.max(15, Math.round(result.score * 0.12));
        const updated = {
          ...profile,
          xp: profile.xp + xpEarned,
          coins: profile.coins + coinsEarned,
          stats: {
            ...profile.stats,
            gamesPlayed: profile.stats.gamesPlayed + 1,
            bestClassicScore: result.mode === 'classic' ? Math.max(profile.stats.bestClassicScore, result.score) : profile.stats.bestClassicScore,
            bestInfiniteScore: result.mode === 'infinite' ? Math.max(profile.stats.bestInfiniteScore, result.score) : profile.stats.bestInfiniteScore,
          },
        };
        setProfile(updated);
        localStorage.setItem(`snakeverse_offline_profile_${playerId}`, JSON.stringify(updated));
        showToast(`+${xpEarned} XP • +${coinsEarned} Coins!`);
      }
    }
  };

  const joinPublicMultiplayer = (mode: MultiplayerModeId, mapId?: MapId, spectate = false) => {
    if (!socketRef.current || !profile) return;
    const activeName = resolveActiveUsername();
    soundEngine.playUiClick();
    soundEngine.startMusic();
    socketRef.current.emit('matchmaking:join', {
      playerId,
      username: activeName,
      mode,
      mapId,
      allowBots: practiceBots,
      botDifficulty,
      team: mode === 'team' ? preferredTeam : undefined,
      spectate,
    });
  };

  const joinRankedQueue = (mode: MultiplayerModeId) => {
    if (!socketRef.current || !profile) return;
    const activeName = resolveActiveUsername();
    soundEngine.playUiClick();
    soundEngine.startMusic();
    socketRef.current.emit('ranked:join_queue', {
      playerId,
      username: activeName,
      mode,
    });
  };

  const openReplay = async (replayId: string) => {
    try {
      const res = await fetch(apiUrl(`/api/replays/${replayId}`));
      if (res.ok) {
        const rep: MatchReplay = await res.json();
        setMpRoom(null);
        setSoloConfig(null);
        setActiveReplay(rep);
      } else {
        showToast('Replay not found.');
      }
    } catch {
      showToast('Unable to load replay.');
    }
  };

  const createPrivateRoom = () => {
    if (!socketRef.current || !profile) return;
    const activeName = resolveActiveUsername();
    soundEngine.playUiClick();
    soundEngine.startMusic();
    socketRef.current.emit('room:create_private', {
      playerId,
      username: activeName,
      settings: {
        subMode: privateSubMode,
        mapId: selectedMap,
        arenaSize: privateSize,
        maxPlayers: privateMaxPlayers,
        allowBots: privateBots,
        botCount: privateBots ? 6 : 0,
        botDifficulty,
        matchDurationSec: 180,
      },
    });
  };

  const joinPrivateByCode = (spectate = false) => {
    if (!socketRef.current || !profile || !joinCode.trim()) return;
    const activeName = resolveActiveUsername();
    soundEngine.playUiClick();
    soundEngine.startMusic();
    socketRef.current.emit('room:join_by_code', {
      playerId,
      username: activeName,
      roomCode: joinCode.trim().toUpperCase(),
      spectate,
    });
  };

  const claimDaily = async () => {
    const res = await fetch(apiUrl(`/api/profile/${playerId}/daily-reward`), { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setProfile(data.profile);
      if (data.claimed) {
        soundEngine.playVictory();
        showToast(`Daily Reward! +${data.rewardCoins} Coins & +${data.rewardXp} XP (Streak ${data.profile.dailyStreak}d)`);
      } else {
        showToast('Daily reward already claimed today!');
      }
    }
  };

  if (!profile) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 14 }}>
        <div className="font-display animate-logo" style={{ fontSize: 38, fontWeight: 900, color: '#00f5d4' }}>SNAKEVERSE</div>
        <div style={{ color: '#94a3b8' }}>Initializing arcade universe...</div>
      </div>
    );
  }

  // Active Replay Playback
  if (activeReplay) {
    return (
      <ReplayViewer
        replay={activeReplay}
        foodSkinId={profile.selectedFoodSkin}
        quality={quality}
        onClose={() => setActiveReplay(null)}
      />
    );
  }

  // Active Solo / Classic / Infinite / Challenge Canvas
  if (soloConfig) {
    return (
      <SoloCanvas
        config={soloConfig}
        profile={profile}
        quality={quality}
        onExit={() => {
          setSoloConfig(null);
          soundEngine.stopMusic();
          fetchProfileAndData();
        }}
        onSubmitResult={handleSoloResult}
      />
    );
  }

  // Active Real-Time Online Multiplayer Canvas
  if (mpRoom && socketRef.current) {
    return (
      <MultiplayerCanvas
        socket={socketRef.current}
        profile={profile}
        initialSnapshot={mpRoom.snapshot}
        isHost={mpRoom.isHost}
        quality={quality}
        matchSummary={matchSummary}
        onWatchReplay={openReplay}
        onLeaveRoom={() => {
          socketRef.current?.emit('room:leave', { playerId });
          setMpRoom(null);
          setRankedQueue(null);
          soundEngine.stopMusic();
          fetchProfileAndData();
          fetchLeaderboards();
        }}
      />
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const canClaimDaily = profile.lastDailyClaimDate !== todayStr;

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Top Navigation Bar */}
      <header
        className="glass-panel hub-header"
        style={{
          borderRadius: 0,
          borderLeft: 'none',
          borderRight: 'none',
          borderTop: 'none',
          zIndex: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button
            onClick={() => setTab('home')}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left' }}
          >
            <span
              className="font-display animate-logo"
              style={{
                fontSize: 24,
                fontWeight: 900,
                background: 'linear-gradient(90deg, #00f5d4, #00bbf9, #f72585)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                letterSpacing: 2,
              }}
            >
              SNAKEVERSE
            </span>
          </button>
          <span
            style={{
              fontSize: 11,
              padding: '3px 10px',
              borderRadius: 999,
              background: connected ? 'rgba(74, 222, 128, 0.14)' : 'rgba(248, 113, 113, 0.14)',
              color: connected ? '#4ade80' : '#f87171',
              border: `1px solid ${connected ? 'rgba(74,222,128,0.4)' : 'rgba(248,113,113,0.4)'}`,
            }}
          >
            {connected ? '● ONLINE MULTIPLAYER READY' : '○ RECONNECTING'}
          </span>
        </div>

        <nav className="hub-nav">
          {(
            [
              ['home', 'Home'],
              ['modes', 'Game Modes'],
              ['multiplayer', 'Multiplayer'],
              ['tournaments', 'Tournaments'],
              ['friends', 'Play with Friends'],
              ['collection', 'Snake Collection'],
              ['leaderboards', 'Leaderboards'],
              ['profile', 'Profile'],
              ['settings', 'Settings'],
            ] as Array<[NavTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? 'btn-primary' : 'btn-secondary'}
              style={{ padding: '7px 13px', fontSize: 12 }}
              onClick={() => {
                soundEngine.playUiClick();
                setTab(id);
              }}
            >
              {label}
            </button>
          ))}
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {canClaimDaily && (
            <button className="btn-pink" style={{ padding: '7px 12px', fontSize: 11 }} onClick={claimDaily}>
              🎁 DAILY REWARD
            </button>
          )}
          <div className="neon-card" style={{ padding: '6px 12px', display: 'flex', gap: 10, alignItems: 'center', fontSize: 12 }}>
            <span className="font-display" style={{ color: '#00f5d4' }}>{profile.username}</span>
            <span style={{ color: getRankTierInfo(profile.elo ?? 1000).color, fontWeight: 700 }}>
              {getRankTierInfo(profile.elo ?? 1000).badge} {profile.elo ?? 1000}
            </span>
            <span>Lv.{profile.level}</span>
            <span style={{ color: '#fee440', fontWeight: 700 }}>{profile.coins} 🪙</span>
          </div>
        </div>
      </header>

      {/* Alerts / Toasts */}
      {errorBanner && (
        <div style={{ background: 'rgba(247, 37, 133, 0.22)', borderBottom: '1px solid #f72585', padding: '8px 20px', textAlign: 'center', fontSize: 13 }}>
          {errorBanner}
        </div>
      )}
      {toast && (
        <div
          className="glass-panel"
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            padding: '12px 20px',
            borderRadius: 14,
            borderColor: '#00f5d4',
            color: '#00f5d4',
            fontWeight: 700,
            zIndex: 50,
          }}
        >
          {toast}
        </div>
      )}

      {/* Main Content Area */}
      <main className="arcade-scroll hub-main">
        {tab === 'home' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* Hero Banner */}
            <div
              className="glass-panel"
              style={{
                borderRadius: 24,
                padding: '34px 36px',
                background: 'linear-gradient(135deg, rgba(0,245,212,0.12) 0%, rgba(12,16,38,0.9) 50%, rgba(247,37,133,0.14) 100%)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 24,
              }}
            >
              <div style={{ maxWidth: 620 }}>
                <div className="font-display" style={{ fontSize: 12, color: '#00f5d4', letterSpacing: 2.5, marginBottom: 8 }}>
                  NEXT-GENERATION ARCADE UNIVERSE
                </div>
                <h1 className="font-display animate-logo" style={{ fontSize: 46, margin: '0 0 12px', lineHeight: 1.05 }}>
                  SLITHER. OUTSMART. CONQUER.
                </h1>
                <p style={{ color: '#cbd5e1', fontSize: 15, lineHeight: 1.6, margin: '0 0 18px' }}>
                  7 distinct game modes, 8 vibrant worlds, real-time authoritative Socket.IO multiplayer arenas,
                  shrinking Battle Royale zones, Team Snake clashes, and full progression.
                </p>

                {/* Instant Persistent Player Name Entry */}
                <div
                  className="neon-card"
                  style={{
                    padding: '10px 14px',
                    marginBottom: 18,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                    maxWidth: 460,
                  }}
                >
                  <span style={{ fontSize: 12, color: '#00f5d4', fontWeight: 700, whiteSpace: 'nowrap' }}>
                    PLAYER NAME:
                  </span>
                  <input
                    placeholder="Enter your name..."
                    value={nicknameInput}
                    maxLength={18}
                    onChange={(e) => setNicknameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitNickname();
                    }}
                    style={{ flex: 1, minWidth: 140, padding: '8px 10px', fontSize: 14, fontWeight: 600 }}
                  />
                  <button
                    className="btn-primary"
                    style={{ padding: '8px 14px', fontSize: 12 }}
                    onClick={() => {
                      soundEngine.playUiClick();
                      commitNickname();
                    }}
                  >
                    SAVE NAME
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <button
                    className="btn-primary"
                    onClick={() => joinPublicMultiplayer('arena', selectedMap)}
                  >
                    ⚡ PLAY SNAKE.IO ARENA
                  </button>
                  <button
                    className="btn-pink"
                    onClick={() => {
                      soundEngine.playUiClick();
                      soundEngine.startMusic();
                      setSoloConfig({
                        mode: 'classic',
                        mapId: selectedMap,
                        boardSize: classicBoard,
                        speedPreset: classicSpeed,
                        obstaclePreset: classicObs,
                        wrapWalls,
                        specialFoodsEnabled: specialFoods,
                      });
                    }}
                  >
                    🎮 PLAY CLASSIC SNAKE
                  </button>
                  <button className="btn-secondary" onClick={() => setTab('friends')}>
                    👥 PLAY WITH FRIENDS
                  </button>
                </div>
              </div>

              <div className="neon-card animate-float" style={{ padding: 20, width: 290 }}>
                <div className="font-display" style={{ fontSize: 12, color: '#fee440', marginBottom: 8 }}>
                  ACTIVE DAILY CHALLENGE
                </div>
                {dailyChallenge ? (
                  <>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{dailyChallenge.badgeIcon} {dailyChallenge.title}</div>
                    <p style={{ fontSize: 12, color: '#cbd5e1', margin: '8px 0 14px' }}>{dailyChallenge.description}</p>
                    <button
                      className="btn-primary"
                      style={{ width: '100%', padding: '9px 14px', fontSize: 12 }}
                      onClick={() => {
                        soundEngine.startMusic();
                        setSoloConfig({
                          mode: 'challenge',
                          mapId: dailyChallenge.mapId,
                          boardSize: 'medium',
                          speedPreset: dailyChallenge.speedPreset,
                          obstaclePreset: dailyChallenge.obstaclePreset,
                          wrapWalls: false,
                          specialFoodsEnabled: true,
                          challenge: dailyChallenge,
                        });
                      }}
                    >
                      ACCEPT (+{dailyChallenge.xpReward} XP)
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {/* Seasonal Event Banner */}
            {seasonInfo && (
              <div
                className="neon-card"
                style={{
                  padding: '12px 18px',
                  borderColor: seasonInfo.accentColor,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 22 }}>{seasonInfo.badge}</span>
                  <div>
                    <div className="font-display" style={{ fontSize: 13, color: seasonInfo.accentColor, fontWeight: 800 }}>
                      {seasonInfo.name.toUpperCase()} — +{Math.round((seasonInfo.xpMultiplier - 1) * 100)}% SEASONAL XP BONUS
                    </div>
                    <div style={{ fontSize: 12, color: '#94a3b8' }}>
                      {seasonInfo.daysRemaining} days remaining • Limited-time seasonal challenges active!
                    </div>
                  </div>
                </div>
                <button className="btn-secondary" style={{ fontSize: 12 }} onClick={() => setTab('modes')}>
                  VIEW SEASONAL EVENTS
                </button>
              </div>
            )}

            {/* Quick Mode Launch Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
              {[
                { title: 'Ranked Competitive', desc: 'Skill-based ELO matchmaking & competitive tiers.', action: () => setTab('multiplayer'), badge: 'ELO RANKED' },
                { title: 'Classic Snake', desc: 'Google Snake inspired grid, custom speeds & obstacles.', action: () => setTab('modes'), badge: 'SOLO' },
                { title: 'Snake.io Arena', desc: 'Real online multiplayer up to 50 players + events.', action: () => joinPublicMultiplayer('arena'), badge: 'ONLINE' },
                { title: 'Battle Royale', desc: 'Shrinking safe zone survival. Last snake wins.', action: () => joinPublicMultiplayer('battle_royale'), badge: 'ONLINE' },
                { title: 'Global Tournaments', desc: 'Compete in global championships for prize pools.', action: () => setTab('tournaments'), badge: 'TOURNAMENT' },
                { title: 'Friends Only', desc: 'Private rooms with 6-character invite codes.', action: () => setTab('friends'), badge: 'PRIVATE' },
              ].map((card) => (
                <div key={card.title} className="neon-card" style={{ padding: 18, cursor: 'pointer' }} onClick={card.action}>
                  <span style={{ fontSize: 10, padding: '3px 8px', borderRadius: 999, background: 'rgba(0,245,212,0.16)', color: '#00f5d4', fontWeight: 700 }}>
                    {card.badge}
                  </span>
                  <h3 className="font-display" style={{ margin: '10px 0 6px', fontSize: 17 }}>{card.title}</h3>
                  <p style={{ margin: 0, fontSize: 12, color: '#94a3b8' }}>{card.desc}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'modes' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div>
              <h2 className="font-display" style={{ margin: '0 0 8px', color: '#00f5d4' }}>SELECT MAP ARENA (8 WORLDS)</h2>
              <MapSelectorGrid selected={selectedMap} onSelect={setSelectedMap} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 18 }}>
              {/* Classic Snake Builder */}
              <div className="glass-panel" style={{ padding: 22, borderRadius: 18 }}>
                <h3 className="font-display" style={{ marginTop: 0, color: '#4ade80' }}>MODE 1: CLASSIC SNAKE</h3>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
                  <label style={{ fontSize: 12 }}>
                    Board Size
                    <select value={classicBoard} onChange={(e) => setClassicBoard(e.target.value as ClassicBoardSize)} style={{ width: '100%', marginTop: 4 }}>
                      <option value="small">Small (15×15)</option>
                      <option value="medium">Medium (21×21)</option>
                      <option value="large">Large (29×29)</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 12 }}>
                    Speed
                    <select value={classicSpeed} onChange={(e) => setClassicSpeed(e.target.value as ClassicSpeed)} style={{ width: '100%', marginTop: 4 }}>
                      <option value="chill">Chill</option>
                      <option value="normal">Normal</option>
                      <option value="fast">Fast</option>
                      <option value="hyper">Hyper</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 12 }}>
                    Obstacles
                    <select value={classicObs} onChange={(e) => setClassicObs(e.target.value as ClassicObstaclePreset)} style={{ width: '100%', marginTop: 4 }}>
                      <option value="none">None</option>
                      <option value="pillars">Corner Pillars</option>
                      <option value="maze">Arcade Maze</option>
                      <option value="scattered">Scattered Blocks</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 12 }}>
                    Walls
                    <select value={wrapWalls ? 'wrap' : 'solid'} onChange={(e) => setWrapWalls(e.target.value === 'wrap')} style={{ width: '100%', marginTop: 4 }}>
                      <option value="solid">Solid Walls</option>
                      <option value="wrap">Portal Wrap-Around</option>
                    </select>
                  </label>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 16 }}>
                  <input type="checkbox" checked={specialFoods} onChange={(e) => setSpecialFoods(e.target.checked)} />
                  Enable Golden Apples & Power-Up Foods
                </label>
                <button
                  className="btn-primary"
                  style={{ width: '100%' }}
                  onClick={() => {
                    soundEngine.startMusic();
                    setSoloConfig({
                      mode: 'classic',
                      mapId: selectedMap,
                      boardSize: classicBoard,
                      speedPreset: classicSpeed,
                      obstaclePreset: classicObs,
                      wrapWalls,
                      specialFoodsEnabled: specialFoods,
                    });
                  }}
                >
                  LAUNCH CLASSIC SNAKE
                </button>
              </div>

              {/* Infinite Snake */}
              <div className="glass-panel" style={{ padding: 22, borderRadius: 18, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <h3 className="font-display" style={{ marginTop: 0, color: '#f72585' }}>MODE 6: INFINITE SNAKE</h3>
                  <p style={{ fontSize: 13, color: '#cbd5e1', lineHeight: 1.6 }}>
                    Continuous 360° open-arena survival! Speed escalates every second, dynamic hazard obstacles spawn across
                    the map, and special power-ups (Magnet, Shield, Invisibility, Speed, Frost) keep runs intense.
                  </p>
                  <div className="neon-card" style={{ padding: 12, marginTop: 12 }}>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>Personal Best: </span>
                    <strong className="font-display" style={{ color: '#00f5d4' }}>{profile.stats.bestInfiniteScore} pts</strong>
                  </div>
                </div>
                <button
                  className="btn-pink"
                  style={{ width: '100%', marginTop: 16 }}
                  onClick={() => {
                    soundEngine.startMusic();
                    setSoloConfig({
                      mode: 'infinite',
                      mapId: selectedMap,
                      boardSize: 'large',
                      speedPreset: 'normal',
                      obstaclePreset: 'pillars',
                      wrapWalls: false,
                      specialFoodsEnabled: true,
                    });
                  }}
                >
                  LAUNCH INFINITE SNAKE
                </button>
              </div>
            </div>

            {/* Challenge & Seasonal Limited-Time Mode */}
            <div className="glass-panel" style={{ padding: 22, borderRadius: 18 }}>
              <h3 className="font-display" style={{ marginTop: 0, color: '#fee440' }}>MODE 7: CHALLENGES, SEASONAL EVENTS & WEEKLY CUP</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 14 }}>
                {[...(dailyChallenge ? [dailyChallenge] : []), ...seasonalChallenges, ...challenges].map((ch) => (
                  <div key={ch.id} className="neon-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 22 }}>{ch.badgeIcon}</span>
                      <span style={{ fontSize: 10, color: '#fee440', textTransform: 'uppercase', fontWeight: 700 }}>
                        {ch.kind.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="font-display" style={{ fontSize: 15 }}>{ch.title}</div>
                    <p style={{ margin: 0, fontSize: 12, color: '#94a3b8', flex: 1 }}>{ch.description}</p>
                    <div style={{ fontSize: 11, color: '#00f5d4' }}>Reward: +{ch.xpReward} XP • +{ch.coinReward} 🪙</div>
                    <button
                      className="btn-primary"
                      style={{ padding: '8px 12px', fontSize: 12 }}
                      onClick={() => {
                        soundEngine.startMusic();
                        setSoloConfig({
                          mode: 'challenge',
                          mapId: ch.mapId,
                          boardSize: 'medium',
                          speedPreset: ch.speedPreset,
                          obstaclePreset: ch.obstaclePreset,
                          wrapWalls: false,
                          specialFoodsEnabled: true,
                          challenge: ch,
                        });
                      }}
                    >
                      START CHALLENGE
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'multiplayer' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 className="font-display" style={{ margin: 0, color: '#00f5d4' }}>ONLINE MULTIPLAYER ARENAS</h2>
                <p style={{ margin: '4px 0 0', color: '#94a3b8', fontSize: 13 }}>
                  Authoritative real-time Socket.IO arenas. Public rooms match real connected players!
                </p>
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <label className="neon-card" style={{ padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <input type="checkbox" checked={practiceBots} onChange={(e) => setPracticeBots(e.target.checked)} />
                  Practice Bots
                </label>
                {practiceBots && (
                  <select
                    value={botDifficulty}
                    onChange={(e) => setBotDifficulty(e.target.value as BotDifficulty)}
                    style={{ fontSize: 12, padding: '8px 12px' }}
                  >
                    <option value="easy">Bot AI: Easy</option>
                    <option value="medium">Bot AI: Medium</option>
                    <option value="hard">Bot AI: Hard</option>
                    <option value="insane">Bot AI: Insane</option>
                  </select>
                )}
              </div>
            </div>

            {/* Competitive Ranked Matchmaking Banner */}
            <div
              className="glass-panel"
              style={{
                padding: 20,
                borderRadius: 18,
                borderColor: 'rgba(250, 204, 21, 0.4)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 14,
              }}
            >
              <div>
                <div className="font-display" style={{ fontSize: 12, color: '#facc15', fontWeight: 800 }}>
                  🏆 COMPETITIVE RANKED MATCHMAKING (NO BOTS • SERVER VALIDATED)
                </div>
                <div style={{ fontSize: 13, color: '#cbd5e1', marginTop: 4 }}>
                  Your Rating: <strong style={{ color: getRankTierInfo(profile.elo ?? 1000).color }}>{getRankTierInfo(profile.elo ?? 1000).badge} {getRankTierInfo(profile.elo ?? 1000).tier} ({profile.elo ?? 1000} ELO)</strong> • Win ranked matches to climb divisions!
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select value={rankedMode} onChange={(e) => setRankedMode(e.target.value as MultiplayerModeId)} style={{ fontSize: 12 }}>
                  <option value="arena">Ranked Arena (2m)</option>
                  <option value="battle_royale">Ranked Battle Royale</option>
                  <option value="team">Ranked Team Clash</option>
                </select>
                <button className="btn-primary" onClick={() => joinRankedQueue(rankedMode)}>
                  FIND RANKED MATCH
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 16 }}>
              <div className="neon-card" style={{ padding: 20 }}>
                <div style={{ fontSize: 11, color: '#00f5d4', fontWeight: 700 }}>MODE 2 • UP TO 50 PLAYERS</div>
                <h3 className="font-display" style={{ margin: '8px 0' }}>SNAKE.IO ARENA</h3>
                <p style={{ fontSize: 13, color: '#cbd5e1' }}>
                  Eliminate rival players by cutting across their path, feast on dropped glowing orbs, and survive Arena Events!
                </p>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button className="btn-primary" style={{ flex: 1 }} onClick={() => joinPublicMultiplayer('arena', selectedMap)}>
                    JOIN ARENA
                  </button>
                  <button className="btn-secondary" onClick={() => joinPublicMultiplayer('arena', selectedMap, true)}>
                    Spectate
                  </button>
                </div>
              </div>

              <div className="neon-card" style={{ padding: 20 }}>
                <div style={{ fontSize: 11, color: '#f72585', fontWeight: 700 }}>MODE 3 • SHRINKING ZONE</div>
                <h3 className="font-display" style={{ margin: '8px 0' }}>BATTLE ROYALE</h3>
                <p style={{ fontSize: 13, color: '#cbd5e1' }}>
                  Stay inside the shrinking storm perimeter, collect rare supply drops, and be the last surviving snake!
                </p>
                <button className="btn-pink" style={{ width: '100%', marginTop: 14 }} onClick={() => joinPublicMultiplayer('battle_royale')}>
                  ENTER BATTLE ROYALE
                </button>
              </div>

              <div className="neon-card" style={{ padding: 20 }}>
                <div style={{ fontSize: 11, color: '#00bbf9', fontWeight: 700 }}>MODE 4 • RED VS BLUE</div>
                <h3 className="font-display" style={{ margin: '8px 0' }}>TEAM SNAKE</h3>
                <p style={{ fontSize: 13, color: '#cbd5e1' }}>
                  Cooperative team scoring! Teammate bodies are safe to cross, and Shield/Speed orbs buff your squad.
                </p>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <select value={preferredTeam} onChange={(e) => setPreferredTeam(e.target.value as TeamId)} style={{ flex: 1 }}>
                    <option value="none">Auto-Balance</option>
                    <option value="red">Red Team</option>
                    <option value="blue">Blue Team</option>
                  </select>
                  <button className="btn-primary" onClick={() => joinPublicMultiplayer('team')}>
                    JOIN MATCH
                  </button>
                </div>
              </div>
            </div>

            {/* Live Public Rooms Browser */}
            <div className="glass-panel" style={{ padding: 20, borderRadius: 18 }}>
              <h3 className="font-display" style={{ marginTop: 0, fontSize: 15, color: '#fee440' }}>LIVE PUBLIC SERVERS</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {mpRooms.map((r) => (
                  <div
                    key={r.roomId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '10px 14px',
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.04)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{r.name}</div>
                      <div style={{ fontSize: 12, color: '#94a3b8' }}>
                        {r.mode.toUpperCase()} • {r.mapId} • {r.playerCount}/{r.maxPlayers} players
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        className="btn-primary"
                        style={{ padding: '7px 14px', fontSize: 12 }}
                        onClick={() => {
                          soundEngine.startMusic();
                          socketRef.current?.emit('room:join_by_id', {
                            playerId,
                            username: profile.username,
                            roomId: r.roomId,
                          });
                        }}
                      >
                        JOIN
                      </button>
                      <button
                        className="btn-secondary"
                        style={{ padding: '7px 12px', fontSize: 12 }}
                        onClick={() => {
                          socketRef.current?.emit('room:join_by_id', {
                            playerId,
                            username: profile.username,
                            roomId: r.roomId,
                            spectate: true,
                          });
                        }}
                      >
                        SPECTATE
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'tournaments' && (
          <TournamentsView
            profile={profile}
            tournaments={tournaments}
            onRegister={async (tid) => {
              const res = await fetch(apiUrl(`/api/tournaments/${tid}/join`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ playerId, username: resolveActiveUsername() }),
              });
              if (res.ok) {
                showToast('Registered for tournament!');
                fetchProfileAndData();
              }
            }}
            onPlayTournament={(tid) => {
              if (!socketRef.current) return;
              const activeName = resolveActiveUsername();
              soundEngine.playUiClick();
              soundEngine.startMusic();
              socketRef.current.emit('tournament:join_match', {
                playerId,
                username: activeName,
                tournamentId: tid,
              });
            }}
          />
        )}

        {tab === 'friends' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div
              className="neon-card"
              style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}
            >
              <div>
                <div className="font-display" style={{ fontSize: 13, color: '#00f5d4' }}>YOUR DISPLAY NAME FOR FRIENDS</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>Saved across all matches & visible to friends in room lobbies and leaderboards.</div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  placeholder="Enter your name..."
                  value={nicknameInput}
                  maxLength={18}
                  onChange={(e) => setNicknameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitNickname();
                  }}
                />
                <button className="btn-primary" style={{ padding: '9px 14px', fontSize: 12 }} onClick={() => commitNickname()}>
                  SAVE
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 20 }}>
            <div className="glass-panel" style={{ padding: 24, borderRadius: 20 }}>
              <h2 className="font-display" style={{ marginTop: 0, color: '#00f5d4' }}>CREATE PRIVATE ROOM</h2>
              <p style={{ fontSize: 13, color: '#94a3b8' }}>
                Generate a private room code to invite friends across browsers or devices.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
                <label style={{ fontSize: 12 }}>
                  Game Mode
                  <select value={privateSubMode} onChange={(e) => setPrivateSubMode(e.target.value as MultiplayerModeId)} style={{ width: '100%', marginTop: 4 }}>
                    <option value="arena">Snake.io Arena</option>
                    <option value="battle_royale">Battle Royale</option>
                    <option value="team">Team Snake (Red vs Blue)</option>
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>
                  Map World
                  <select value={selectedMap} onChange={(e) => setSelectedMap(e.target.value as MapId)} style={{ width: '100%', marginTop: 4 }}>
                    <option value="classic-grid">Classic Grid</option>
                    <option value="neon-cyber">Neon Cyber Arena</option>
                    <option value="lava-world">Lava World</option>
                    <option value="ice-world">Ice World</option>
                    <option value="jungle-arena">Jungle Arena</option>
                    <option value="space-arena">Space Arena</option>
                    <option value="candy-world">Candy World</option>
                    <option value="retro-arcade">Retro Arcade</option>
                  </select>
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <label style={{ fontSize: 12 }}>
                    Arena Size
                    <select value={privateSize} onChange={(e) => setPrivateSize(e.target.value as 'small' | 'medium' | 'large')} style={{ width: '100%', marginTop: 4 }}>
                      <option value="small">Small</option>
                      <option value="medium">Medium</option>
                      <option value="large">Large</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 12 }}>
                    Player Limit (2–50)
                    <input
                      type="number"
                      min={2}
                      max={50}
                      value={privateMaxPlayers}
                      onChange={(e) => setPrivateMaxPlayers(Number(e.target.value))}
                      style={{ width: '100%', marginTop: 4 }}
                    />
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                    <input type="checkbox" checked={privateBots} onChange={(e) => setPrivateBots(e.target.checked)} />
                    Include Practice Bots
                  </label>
                  {privateBots && (
                    <select value={botDifficulty} onChange={(e) => setBotDifficulty(e.target.value as BotDifficulty)} style={{ fontSize: 12, padding: '6px 10px' }}>
                      <option value="easy">Easy</option>
                      <option value="medium">Medium</option>
                      <option value="hard">Hard</option>
                      <option value="insane">Insane</option>
                    </select>
                  )}
                </div>
                <button className="btn-primary" onClick={createPrivateRoom}>
                  CREATE PRIVATE ROOM
                </button>
              </div>
            </div>

            <div className="glass-panel" style={{ padding: 24, borderRadius: 20, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
              <h2 className="font-display" style={{ marginTop: 0, color: '#f72585' }}>JOIN BY ROOM CODE</h2>
              <p style={{ fontSize: 13, color: '#94a3b8' }}>
                Enter the 6-character code shared by your friend.
              </p>
              <input
                placeholder="e.g. SNK42X"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                style={{ fontSize: 22, letterSpacing: 4, textAlign: 'center', marginBottom: 14 }}
                maxLength={8}
              />
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn-pink" style={{ flex: 1 }} onClick={() => joinPrivateByCode(false)}>
                  JOIN ROOM
                </button>
                <button className="btn-secondary" onClick={() => joinPrivateByCode(true)}>
                  SPECTATE
                </button>
              </div>
            </div>
          </div>
          </div>
        )}

        {tab === 'collection' && <CollectionView profile={profile} onUpdateProfile={updateProfile} />}

        {tab === 'leaderboards' && (
          <LeaderboardView
            profile={profile}
            globalRows={globalLb}
            friendsRows={friendsLb}
            modeFilter={lbMode}
            onChangeModeFilter={setLbMode}
            onAddFriend={async (fid) => {
              await fetch(apiUrl(`/api/friends/${playerId}`), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ friendId: fid }),
              });
              showToast(`Added friend ${fid}!`);
              fetchLeaderboards();
            }}
          />
        )}

        {tab === 'profile' && (
          <ProfileView
            profile={profile}
            replays={replays}
            onUpdateUsername={async (name) => {
              await commitNickname(name);
            }}
            onWatchReplay={openReplay}
          />
        )}

        {tab === 'settings' && (
          <div className="glass-panel" style={{ padding: 24, borderRadius: 20, maxWidth: 560 }}>
            <h2 className="font-display" style={{ marginTop: 0, color: '#00f5d4' }}>AUDIO, PERFORMANCE & CONTROLS</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                Graphics & Device Performance Mode
                <select
                  value={quality}
                  onChange={(e) => {
                    const q = e.target.value as GraphicsQuality;
                    setQuality(q);
                    localStorage.setItem('snakeverse_quality', q);
                    showToast(`Graphics Quality set to ${q.toUpperCase()}`);
                  }}
                >
                  <option value="high">High (Full Neon Glow & Ambient Particles)</option>
                  <option value="balanced">Balanced (Optimized Mobile / Laptop 60 FPS)</option>
                  <option value="low">Low / Battery Saver (No Shadow Blur, Max FPS)</option>
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="checkbox"
                  checked={muted}
                  onChange={(e) => {
                    setMuted(e.target.checked);
                    soundEngine.setSettings({ muted: e.target.checked });
                  }}
                />
                Mute All Game Audio
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                SFX Volume ({Math.round(sfxVol * 100)}%)
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={sfxVol}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setSfxVol(v);
                    soundEngine.setSettings({ sfxVolume: v });
                  }}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                Ambient Music Volume ({Math.round(musicVol * 100)}%)
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={musicVol}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setMusicVol(v);
                    soundEngine.setSettings({ musicVolume: v });
                  }}
                />
              </label>

              <div className="neon-card" style={{ padding: 14, fontSize: 13, lineHeight: 1.6 }}>
                <div className="font-display" style={{ color: '#fee440', marginBottom: 6 }}>CONTROLS</div>
                <div><strong>Classic / Challenge:</strong> Arrow Keys / WASD / Mobile Swipe or D-Pad</div>
                <div><strong>Arena / Royale / Team / Infinite:</strong> Mouse Cursor / WASD / Touch Drag to Steer</div>
                <div><strong>Boost:</strong> Hold Spacebar, Shift, Left Mouse Button, or Mobile Boost Button</div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Ranked Matchmaking Queue Overlay */}
      {rankedQueue && rankedQueue.queued && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(4, 7, 20, 0.82)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
          }}
        >
          <div className="glass-panel" style={{ padding: 30, borderRadius: 22, width: 380, maxWidth: '92vw', textAlign: 'center' }}>
            <div className="font-display" style={{ fontSize: 12, color: '#facc15', letterSpacing: 2 }}>RANKED MATCHMAKING</div>
            <h2 className="font-display" style={{ margin: '10px 0', color: '#00f5d4' }}>
              SEARCHING ({rankedQueue.mode.toUpperCase()})
            </h2>
            <p style={{ color: '#cbd5e1', fontSize: 13 }}>
              Players in queue: <strong>{rankedQueue.queueSize}</strong> • Wait: <strong>{rankedQueue.waitSec}s</strong>
            </p>
            <p style={{ color: '#94a3b8', fontSize: 12 }}>
              Your ELO: <strong>{rankedQueue.elo}</strong> (±{rankedQueue.eloWindow} matching band)
            </p>
            <button
              className="btn-pink"
              style={{ marginTop: 14 }}
              onClick={() => {
                socketRef.current?.emit('ranked:leave_queue', { playerId });
                setRankedQueue(null);
                soundEngine.stopMusic();
              }}
            >
              CANCEL QUEUE
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
export default App;
