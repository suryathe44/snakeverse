import React, { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  clamp,
  type GraphicsQuality,
  type MatchResultSummary,
  type PlayerProfile,
  type RoomSnapshot,
  type SnakeState,
} from '@snakeverse/shared';
import {
  ParticleSystem,
  drawArenaGridAndBorders,
  drawFoodItem,
  drawMinimap,
  drawObstacles,
  drawSafeZone,
  drawSnake,
  interpolateAngleSmooth,
  interpolateSnakeSegments,
} from '../engine/snakeRenderer';
import { soundEngine } from '../audio/soundEngine';

interface MultiplayerCanvasProps {
  socket: Socket;
  profile: PlayerProfile;
  initialSnapshot: RoomSnapshot;
  isHost: boolean;
  quality?: GraphicsQuality;
  matchSummary: MatchResultSummary | null;
  onWatchReplay?: (replayId: string) => void;
  onLeaveRoom: () => void;
}

type SpectatorCamMode = 'auto_leader' | 'follow' | 'free';

export const MultiplayerCanvas: React.FC<MultiplayerCanvasProps> = ({
  socket,
  profile,
  initialSnapshot,
  isHost,
  quality = 'high',
  matchSummary,
  onWatchReplay,
  onLeaveRoom,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevSnapRef = useRef<RoomSnapshot>(initialSnapshot);
  const currSnapRef = useRef<RoomSnapshot>(initialSnapshot);
  const snapTimeRef = useRef<number>(performance.now());
  const [hudSnap, setHudSnap] = useState<RoomSnapshot>(initialSnapshot);
  const [copiedCode, setCopiedCode] = useState(false);
  const [spectateIdx, setSpectateIdx] = useState(0);
  const [camMode, setCamMode] = useState<SpectatorCamMode>('auto_leader');
  const [followPlayerId, setFollowPlayerId] = useState<string | null>(null);
  const [camZoom, setCamZoom] = useState(1);
  const [paused, setPaused] = useState(false);
  const [flashColor, setFlashColor] = useState<string | null>(null);
  const [replaySavedId, setReplaySavedId] = useState<string | null>(null);

  // Virtual touch joystick state for mobile
  const [joystickUi, setJoystickUi] = useState<{ active: boolean; bx: number; by: number; kx: number; ky: number } | null>(null);

  const inputRef = useRef({
    seq: 0,
    targetAngle: 0,
    boosting: false,
  });
  const camStateRef = useRef({
    x: initialSnapshot.arenaWidth / 2,
    y: initialSnapshot.arenaHeight / 2,
    zoom: 1,
    mode: 'auto_leader' as SpectatorCamMode,
    followId: null as string | null,
    spectateIdx: 0,
    shakePower: 0,
    panX: 0,
    panY: 0,
  });

  camStateRef.current.zoom = camZoom;
  camStateRef.current.mode = camMode;
  camStateRef.current.followId = followPlayerId;
  camStateRef.current.spectateIdx = spectateIdx;

  const particlesRef = useRef<ParticleSystem | null>(null);
  if (!particlesRef.current) {
    particlesRef.current = new ParticleSystem();
  }

  const prevSelfRef = useRef<{ score: number; alive: boolean; kills: number; powerCount: number; shields: number }>({
    score: 0,
    alive: false,
    kills: 0,
    powerCount: 0,
    shields: 0,
  });

  const triggerFlash = (color: string) => {
    setFlashColor(color);
    setTimeout(() => setFlashColor(null), 220);
  };

  useEffect(() => {
    const onReplaySaved = (p: { replayId: string }) => {
      setReplaySavedId(p.replayId);
    };
    socket.on('replay:saved', onReplaySaved);
    return () => {
      socket.off('replay:saved', onReplaySaved);
    };
  }, [socket]);

  useEffect(() => {
    const onSnapshot = (snap: RoomSnapshot) => {
      const oldSnap = currSnapRef.current;
      prevSnapRef.current = oldSnap;
      currSnapRef.current = snap;
      snapTimeRef.current = performance.now();
      setHudSnap(snap);

      const particles = particlesRef.current;
      if (particles) {
        // Elimination shatter & shockwave effects for snakes that vanished between snapshots
        const currIds = new Set(snap.snakes.map((s) => s.playerId));
        for (const oldS of oldSnap.snakes) {
          if (oldS.alive && !currIds.has(oldS.playerId) && oldS.segments.length > 0) {
            const head = oldS.segments[0];
            particles.spawnShockwave(head.x, head.y, '#f72585', 110);
            for (let i = 0; i < oldS.segments.length; i += Math.max(2, Math.floor(oldS.segments.length / 8))) {
              particles.spawnBurst(oldS.segments[i].x, oldS.segments[i].y, '#fde047', 6, 150, quality);
            }
            particles.spawnFloatingText(head.x, head.y - 16, 'ELIMINATED!', '#f72585');
          }
        }
      }

      const self = snap.snakes.find((s) => s.playerId === profile.playerId);
      const prevSelf = prevSelfRef.current;
      if (self && self.segments[0]) {
        const head = self.segments[0];
        const deltaScore = self.score - prevSelf.score;
        if (deltaScore > 0) {
          soundEngine.playEat(deltaScore >= 40);
          if (particles) {
            if (self.kills > prevSelf.kills) {
              particles.spawnFloatingText(head.x, head.y - 22, `TAKEDOWN +${deltaScore}!`, '#00f5d4');
              particles.spawnShockwave(head.x, head.y, '#00f5d4', 85);
              camStateRef.current.shakePower = 7;
              triggerFlash('rgba(0, 245, 212, 0.2)');
            } else {
              particles.spawnFloatingText(head.x, head.y - 14, `+${deltaScore}`, deltaScore >= 40 ? '#fee440' : '#00f5d4');
              particles.spawnShockwave(head.x, head.y, deltaScore >= 40 ? '#fee440' : '#00f5d4', 32);
            }
          }
        }
        if (self.activePowerUps.length > prevSelf.powerCount) {
          soundEngine.playPowerUp();
          particles?.spawnShockwave(head.x, head.y, '#38bdf8', 70);
        }
        if (self.shieldCharges < prevSelf.shields) {
          camStateRef.current.shakePower = 11;
          triggerFlash('rgba(74, 222, 128, 0.25)');
          particles?.spawnFloatingText(head.x, head.y - 20, 'SHIELD ABSORBED!', '#4ade80');
        }
        prevSelfRef.current = {
          score: self.score,
          alive: true,
          kills: self.kills,
          powerCount: self.activePowerUps.length,
          shields: self.shieldCharges,
        };
      } else if (prevSelf.alive) {
        soundEngine.playCollision();
        camStateRef.current.shakePower = 16;
        triggerFlash('rgba(247, 37, 133, 0.34)');
        prevSelfRef.current = { ...prevSelf, alive: false };
      }

      if (snap.status === 'ended') {
        soundEngine.playVictory();
      }
    };

    socket.on('room:snapshot', onSnapshot);
    return () => {
      socket.off('room:snapshot', onSnapshot);
    };
  }, [socket, profile.playerId, quality]);

  // Send input at 25Hz to authoritative server
  useEffect(() => {
    const sendTimer = window.setInterval(() => {
      if (currSnapRef.current.status !== 'playing') return;
      inputRef.current.seq += 1;
      socket.emit('player:input', {
        seq: inputRef.current.seq,
        targetAngle: inputRef.current.targetAngle,
        boosting: inputRef.current.boosting,
        timestamp: Date.now(),
      });
    }, 40);

    return () => clearInterval(sendTimer);
  }, [socket]);

  // Mouse, Keyboard, and Canvas 60 FPS Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const particles = particlesRef.current!;
    let lastPerf = performance.now();
    let animId = 0;

    const resize = () => {
      const rawDpr = window.devicePixelRatio || 1;
      const dpr = quality === 'low' ? 1 : quality === 'balanced' ? Math.min(rawDpr, 1.5) : rawDpr;
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const keys = new Set<string>();
    const updateKeySteer = () => {
      let dx = 0;
      let dy = 0;
      if (keys.has('ArrowUp') || keys.has('w') || keys.has('W')) dy -= 1;
      if (keys.has('ArrowDown') || keys.has('s') || keys.has('S')) dy += 1;
      if (keys.has('ArrowLeft') || keys.has('a') || keys.has('A')) dx -= 1;
      if (keys.has('ArrowRight') || keys.has('d') || keys.has('D')) dx += 1;
      if (camStateRef.current.mode === 'free') {
        camStateRef.current.panX = dx;
        camStateRef.current.panY = dy;
      }
      if (dx !== 0 || dy !== 0) {
        inputRef.current.targetAngle = Math.atan2(dy, dx);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      if (e.key === 'Escape') {
        setPaused((p) => !p);
        return;
      }
      if (e.key === ' ' || e.key === 'Shift') {
        inputRef.current.boosting = true;
      }
      keys.add(e.key);
      updateKeySteer();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Shift') {
        inputRef.current.boosting = false;
      }
      keys.delete(e.key);
      updateKeySteer();
    };
    const onMouseMove = (e: MouseEvent) => {
      if (currSnapRef.current.status !== 'playing') return;
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      inputRef.current.targetAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (currSnapRef.current.status !== 'playing') return;
      if ((e.target as HTMLElement)?.closest('button, input, select')) return;
      inputRef.current.boosting = true;
    };
    const onMouseUp = () => {
      inputRef.current.boosting = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);

    const render = (nowPerf: number) => {
      const dt = Math.min(0.05, (nowPerf - lastPerf) / 1000);
      lastPerf = nowPerf;
      const nowMs = Date.now();
      const nowSec = nowMs / 1000;
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;

      const prevSnap = prevSnapRef.current;
      const currSnap = currSnapRef.current;
      const interpT = clamp((nowPerf - snapTimeRef.current) / 42, 0, 1);

      const prevSnakeMap = new Map<string, SnakeState>();
      for (const s of prevSnap.snakes) prevSnakeMap.set(s.playerId, s);

      const interpolatedSnakes: SnakeState[] = currSnap.snakes.map((s) => {
        const prev = prevSnakeMap.get(s.playerId);
        if (!prev) return s;
        const segs = interpolateSnakeSegments(prev.segments, s.segments, interpT);
        const ang = interpolateAngleSmooth(prev.angle, s.angle, interpT);
        if (s.boosting && segs.length > 1 && Math.random() < 0.35) {
          particles.spawnTrail(segs[segs.length - 1].x, segs[segs.length - 1].y, s.customization.trailId, quality);
        }
        return { ...s, segments: segs, angle: ang };
      });

      const cs = camStateRef.current;
      const selfSnake = interpolatedSnakes.find((s) => s.playerId === profile.playerId);
      const effectiveZoom = selfSnake ? 1 : cs.zoom;

      if (selfSnake && selfSnake.segments.length > 0) {
        const tx = selfSnake.segments[0].x;
        const ty = selfSnake.segments[0].y;
        cs.x += (tx - cs.x) * Math.min(1, dt * 12);
        cs.y += (ty - cs.y) * Math.min(1, dt * 12);
      } else if (cs.mode === 'free') {
        cs.x = clamp(cs.x + cs.panX * 520 * dt, 0, currSnap.arenaWidth);
        cs.y = clamp(cs.y + cs.panY * 520 * dt, 0, currSnap.arenaHeight);
      } else {
        let targetSnake: SnakeState | undefined;
        if (cs.mode === 'follow' && cs.followId) {
          targetSnake = interpolatedSnakes.find((s) => s.playerId === cs.followId);
        }
        if (!targetSnake && cs.mode === 'auto_leader' && interpolatedSnakes.length > 0) {
          targetSnake = [...interpolatedSnakes].sort((a, b) => b.score - a.score)[0];
        }
        if (!targetSnake && interpolatedSnakes.length > 0) {
          targetSnake = interpolatedSnakes[cs.spectateIdx % interpolatedSnakes.length];
        }
        if (targetSnake && targetSnake.segments.length > 0) {
          cs.x += (targetSnake.segments[0].x - cs.x) * Math.min(1, dt * 9);
          cs.y += (targetSnake.segments[0].y - cs.y) * Math.min(1, dt * 9);
        } else {
          cs.x = currSnap.arenaWidth / 2;
          cs.y = currSnap.arenaHeight / 2;
        }
      }

      cs.shakePower = Math.max(0, cs.shakePower - 38 * dt);
      const shakeX = cs.shakePower > 0.2 ? (Math.random() - 0.5) * cs.shakePower : 0;
      const shakeY = cs.shakePower > 0.2 ? (Math.random() - 0.5) * cs.shakePower : 0;

      const camX = cs.x - viewW / (2 * effectiveZoom) + shakeX;
      const camY = cs.y - viewH / (2 * effectiveZoom) + shakeY;

      particles.update(dt);

      ctx.save();
      ctx.scale(effectiveZoom, effectiveZoom);
      drawArenaGridAndBorders(
        ctx,
        currSnap.mapId,
        currSnap.arenaWidth,
        currSnap.arenaHeight,
        camX,
        camY,
        viewW / effectiveZoom,
        viewH / effectiveZoom,
        60,
        quality,
      );
      particles.drawAmbient(ctx, currSnap.mapId, viewW / effectiveZoom, viewH / effectiveZoom, nowSec, quality);

      ctx.save();
      ctx.translate(-camX, -camY);

      if (currSnap.safeZone) {
        drawSafeZone(ctx, currSnap.safeZone, currSnap.arenaWidth, currSnap.arenaHeight, nowSec);
      }
      drawObstacles(ctx, currSnap.obstacles, currSnap.mapId, nowSec, quality);

      const padView = 60;
      for (const f of currSnap.foods) {
        if (
          f.x < camX - padView ||
          f.x > camX + viewW / effectiveZoom + padView ||
          f.y < camY - padView ||
          f.y > camY + viewH / effectiveZoom + padView
        ) {
          continue;
        }
        drawFoodItem(ctx, f, profile.selectedFoodSkin, nowSec, quality);
      }

      for (const s of interpolatedSnakes) {
        drawSnake(ctx, s, s.playerId === profile.playerId, nowMs, 13, quality);
        if (s.playerId === profile.playerId && s.alive && s.segments.length > 0) {
          const head = s.segments[0];
          const aimX = head.x + Math.cos(inputRef.current.targetAngle) * 34;
          const aimY = head.y + Math.sin(inputRef.current.targetAngle) * 34;
          ctx.save();
          ctx.fillStyle = 'rgba(0, 245, 212, 0.75)';
          ctx.beginPath();
          ctx.arc(aimX, aimY, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      particles.drawWorldParticles(ctx, quality);
      ctx.restore();
      ctx.restore();

      drawMinimap(
        ctx,
        viewW,
        viewH,
        currSnap.arenaWidth,
        currSnap.arenaHeight,
        interpolatedSnakes,
        profile.playerId,
        currSnap.safeZone,
      );

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [profile.playerId, profile.selectedFoodSkin, quality]);

  const selfSnake = hudSnap.snakes.find((s) => s.playerId === profile.playerId);
  const selfLb = hudSnap.leaderboard.find((l) => l.playerId === profile.playerId);
  const isDeadOrSpectating = hudSnap.status === 'playing' && !selfSnake;

  const spectatedSnake =
    camMode === 'follow' && followPlayerId
      ? hudSnap.snakes.find((s) => s.playerId === followPlayerId)
      : camMode === 'auto_leader'
        ? [...hudSnap.snakes].sort((a, b) => b.score - a.score)[0]
        : hudSnap.snakes[spectateIdx % Math.max(1, hudSnap.snakes.length)];

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <canvas ref={canvasRef} style={{ display: 'block' }} />

      {/* Impact Flash Vignette */}
      {flashColor && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: flashColor,
            pointerEvents: 'none',
            transition: 'opacity 0.2s ease',
          }}
        />
      )}

      {/* Top HUD */}
      <div
        style={{
          position: 'absolute',
          top: 10,
          left: 10,
          right: 10,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: '100%' }}>
          <div className="glass-panel" style={{ padding: '8px 14px', borderRadius: 14, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 10, color: '#94a3b8' }}>SCORE</div>
              <div className="font-display" style={{ fontSize: 20, color: '#00f5d4', fontWeight: 800 }}>
                {selfSnake?.score ?? selfLb?.score ?? 0}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#94a3b8' }}>LENGTH</div>
              <div className="font-display" style={{ fontSize: 18, fontWeight: 700 }}>
                {selfSnake?.length ?? selfLb?.length ?? 0}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#94a3b8' }}>KILLS</div>
              <div className="font-display" style={{ fontSize: 18, fontWeight: 700, color: '#f72585' }}>
                {selfSnake?.kills ?? selfLb?.kills ?? 0}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 10, color: '#94a3b8' }}>ONLINE</div>
              <div className="font-display" style={{ fontSize: 16, fontWeight: 700, color: '#4ade80' }}>
                {hudSnap.connectedHumans}
              </div>
            </div>
            {hudSnap.timeRemainingSec !== undefined && (
              <div>
                <div style={{ fontSize: 10, color: '#94a3b8' }}>TIME</div>
                <div className="font-display" style={{ fontSize: 18, color: '#fee440', fontWeight: 800 }}>
                  {Math.floor(hudSnap.timeRemainingSec / 60)}:{String(hudSnap.timeRemainingSec % 60).padStart(2, '0')}
                </div>
              </div>
            )}
          </div>

          {selfSnake && selfSnake.activePowerUps.length > 0 && (
            <div style={{ display: 'flex', gap: 8 }}>
              {selfSnake.activePowerUps.map((p) => (
                <div
                  key={p.type}
                  className="glass-panel"
                  style={{ padding: '5px 11px', borderRadius: 9, fontSize: 11, fontWeight: 700, color: '#fee440' }}
                >
                  {p.type.toUpperCase()} ({Math.max(1, Math.ceil((p.expiresAt - Date.now()) / 1000))}s)
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Center Ranked / Tournament / Team Score / Event Badges */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          {hudSnap.isRanked && (
            <div className="glass-panel" style={{ padding: '5px 14px', borderRadius: 999, borderColor: '#facc15', color: '#facc15', fontSize: 11, fontWeight: 800 }}>
              🏆 RANKED COMPETITIVE MATCH
            </div>
          )}
          {hudSnap.tournamentId && (
            <div className="glass-panel" style={{ padding: '5px 14px', borderRadius: 999, borderColor: '#c084fc', color: '#c084fc', fontSize: 11, fontWeight: 800 }}>
              👑 TOURNAMENT MATCH
            </div>
          )}
          {hudSnap.mode === 'team' && hudSnap.teamScores && (
            <div className="glass-panel" style={{ padding: '8px 20px', borderRadius: 14, display: 'flex', gap: 18, alignItems: 'center' }}>
              <div className="font-display" style={{ color: '#ff3366', fontWeight: 800, fontSize: 18 }}>
                RED {hudSnap.teamScores.red}
              </div>
              <span style={{ color: '#64748b', fontSize: 12 }}>VS</span>
              <div className="font-display" style={{ color: '#00bbf9', fontWeight: 800, fontSize: 18 }}>
                {hudSnap.teamScores.blue} BLUE
              </div>
            </div>
          )}
          {hudSnap.activeEvent !== 'none' && (
            <div
              className="glass-panel"
              style={{
                padding: '6px 16px',
                borderRadius: 999,
                borderColor: '#fee440',
                color: '#fee440',
                fontSize: 12,
                fontWeight: 800,
                letterSpacing: 1,
              }}
            >
              ⚡ ARENA EVENT: {hudSnap.activeEvent.replace('_', ' ').toUpperCase()}
            </div>
          )}
          {hudSnap.roomCode && (
            <div
              className="glass-panel"
              style={{ padding: '5px 14px', borderRadius: 999, fontSize: 12, pointerEvents: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}
            >
              <span>ROOM: <strong style={{ color: '#00f5d4' }}>{hudSnap.roomCode}</strong></span>
              <button
                className="btn-secondary"
                style={{ padding: '2px 8px', fontSize: 11 }}
                onClick={() => {
                  navigator.clipboard?.writeText(hudSnap.roomCode || '');
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1500);
                }}
              >
                {copiedCode ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {/* Right Live Leaderboard (Clickable to follow in Spectator) + Controls */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, pointerEvents: 'auto' }}>
            <button
              className="btn-secondary"
              style={{ padding: '7px 12px', fontSize: 12 }}
              onClick={() => socket.emit('room:save_replay', { roomId: hudSnap.roomId })}
            >
              {replaySavedId ? 'Saved Replay ✓' : 'Save Replay'}
            </button>
            <button className="btn-secondary" onClick={() => setPaused((p) => !p)}>Menu</button>
            <button className="btn-secondary" onClick={onLeaveRoom}>Leave</button>
          </div>

          <div className="glass-panel" style={{ padding: 12, borderRadius: 14, width: 220, pointerEvents: 'auto' }}>
            <div className="font-display" style={{ fontSize: 11, color: '#94a3b8', marginBottom: 8, letterSpacing: 1 }}>
              LIVE LEADERBOARD
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {hudSnap.leaderboard.slice(0, 7).map((entry, idx) => (
                <div
                  key={entry.playerId}
                  onClick={() => {
                    if (isDeadOrSpectating && entry.alive) {
                      setCamMode('follow');
                      setFollowPlayerId(entry.playerId);
                    }
                  }}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    cursor: isDeadOrSpectating && entry.alive ? 'pointer' : 'default',
                    color:
                      entry.playerId === profile.playerId
                        ? '#00f5d4'
                        : entry.team === 'red'
                          ? '#fda4af'
                          : entry.team === 'blue'
                            ? '#7dd3fc'
                            : '#e2e8f0',
                    opacity: entry.alive ? 1 : 0.45,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 145 }}>
                    {idx + 1}. {entry.name}
                  </span>
                  <strong className="font-display">{entry.score}</strong>
                </div>
              ))}
            </div>
          </div>

          {hudSnap.killFeed.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
              {hudSnap.killFeed.slice(0, 3).map((kf) => (
                <div
                  key={kf.id}
                  className="glass-panel"
                  style={{ padding: '4px 10px', borderRadius: 8, fontSize: 11, color: '#cbd5e1' }}
                >
                  <span style={{ color: '#00f5d4' }}>{kf.killerName}</span> ✕{' '}
                  <span style={{ color: '#f72585' }}>{kf.victimName}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Touch Virtual Joystick + Boost Button */}
      {!isDeadOrSpectating && hudSnap.status === 'playing' && (
        <>
          <div
            style={{
              position: 'absolute',
              bottom: 20,
              left: 20,
              width: 110,
              height: 110,
              borderRadius: '50%',
              border: '2px solid rgba(0, 245, 212, 0.35)',
              background: 'rgba(6, 12, 28, 0.45)',
              touchAction: 'none',
            }}
            onTouchStart={(e) => {
              const t = e.touches[0];
              const rect = e.currentTarget.getBoundingClientRect();
              const bx = rect.left + rect.width / 2;
              const by = rect.top + rect.height / 2;
              setJoystickUi({ active: true, bx, by, kx: t.clientX - bx, ky: t.clientY - by });
              inputRef.current.targetAngle = Math.atan2(t.clientY - by, t.clientX - bx);
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (!joystickUi) return;
              const dx = t.clientX - joystickUi.bx;
              const dy = t.clientY - joystickUi.by;
              const dist = Math.min(42, Math.hypot(dx, dy));
              const ang = Math.atan2(dy, dx);
              setJoystickUi({
                ...joystickUi,
                kx: Math.cos(ang) * dist,
                ky: Math.sin(ang) * dist,
              });
              if (dist > 6) inputRef.current.targetAngle = ang;
            }}
            onTouchEnd={() => setJoystickUi(null)}
          >
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: 42,
                height: 42,
                borderRadius: '50%',
                background: 'rgba(0, 245, 212, 0.72)',
                transform: `translate(calc(-50% + ${joystickUi?.kx ?? 0}px), calc(-50% + ${joystickUi?.ky ?? 0}px))`,
                pointerEvents: 'none',
              }}
            />
          </div>

          <div style={{ position: 'absolute', bottom: 26, right: 132 }}>
            <button
              className="btn-pink"
              style={{ width: 82, height: 82, borderRadius: '50%', fontSize: 12 }}
              onTouchStart={() => (inputRef.current.boosting = true)}
              onTouchEnd={() => (inputRef.current.boosting = false)}
              onMouseDown={() => (inputRef.current.boosting = true)}
              onMouseUp={() => (inputRef.current.boosting = false)}
            >
              BOOST
            </button>
          </div>
        </>
      )}

      {/* Private Room Lobby Overlay */}
      {hudSnap.status === 'lobby' && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(4, 7, 20, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div className="glass-panel" style={{ padding: 32, borderRadius: 22, width: 440, maxWidth: '92vw', textAlign: 'center' }}>
            <div style={{ fontSize: 12, color: '#00f5d4', letterSpacing: 2 }} className="font-display">PRIVATE ROOM LOBBY</div>
            <h2 className="font-display" style={{ fontSize: 34, margin: '8px 0', letterSpacing: 4 }}>
              {hudSnap.roomCode || 'READY'}
            </h2>
            <p style={{ color: '#94a3b8', fontSize: 13, marginBottom: 18 }}>
              Share this room code with friends so they can join via <strong>Play with Friends</strong>.
            </p>
            <div className="neon-card" style={{ padding: 14, marginBottom: 20, textAlign: 'left' }}>
              <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>
                CONNECTED PLAYERS ({hudSnap.leaderboard.length})
              </div>
              {hudSnap.leaderboard.map((p) => (
                <div key={p.playerId} style={{ padding: '4px 0', fontSize: 14, display: 'flex', justifyContent: 'space-between' }}>
                  <span>{p.name}</span>
                  <span style={{ color: '#4ade80', fontSize: 12 }}>READY</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              {isHost ? (
                <button
                  className="btn-primary"
                  onClick={() => socket.emit('room:start_private', { roomId: hudSnap.roomId, playerId: profile.playerId })}
                >
                  START MATCH
                </button>
              ) : (
                <div style={{ color: '#fee440', fontSize: 14, padding: '10px 14px' }}>Waiting for host to start...</div>
              )}
              <button className="btn-secondary" onClick={onLeaveRoom}>LEAVE</button>
            </div>
          </div>
        </div>
      )}

      {/* Advanced Spectator Camera & Respawn Console */}
      {isDeadOrSpectating && (
        <div
          style={{
            position: 'absolute',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 20,
            maxWidth: '94vw',
          }}
        >
          <div className="glass-panel" style={{ padding: '14px 20px', borderRadius: 18, display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
              <div>
                <div className="font-display" style={{ fontSize: 13, color: '#f72585' }}>
                  {hudSnap.mode === 'battle_royale' || hudSnap.isRanked ? 'SPECTATOR CAMERA' : 'SNAKE DESTROYED'}
                </div>
                <div style={{ fontSize: 12, color: '#cbd5e1' }}>
                  {camMode === 'free'
                    ? 'Free Cam (WASD / Arrows to pan)'
                    : spectatedSnake
                      ? `Watching: ${spectatedSnake.name} (${spectatedSnake.score} pts • ${spectatedSnake.kills} kills)`
                      : 'Scanning arena...'}
                </div>
              </div>
              {hudSnap.mode !== 'battle_royale' && !hudSnap.isRanked && (
                <button className="btn-primary" style={{ padding: '8px 16px', fontSize: 12 }} onClick={() => socket.emit('player:respawn')}>
                  RESPAWN
                </button>
              )}
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                className={camMode === 'auto_leader' ? 'btn-primary' : 'btn-secondary'}
                style={{ padding: '5px 10px', fontSize: 11 }}
                onClick={() => setCamMode('auto_leader')}
              >
                Auto Leader
              </button>
              <button
                className="btn-secondary"
                style={{ padding: '5px 10px', fontSize: 11 }}
                onClick={() => {
                  setCamMode('follow');
                  setFollowPlayerId(null);
                  setSpectateIdx((i) => Math.max(0, i - 1));
                }}
              >
                ◀ Prev Cam
              </button>
              <button
                className="btn-secondary"
                style={{ padding: '5px 10px', fontSize: 11 }}
                onClick={() => {
                  setCamMode('follow');
                  setFollowPlayerId(null);
                  setSpectateIdx((i) => i + 1);
                }}
              >
                Next Cam ▶
              </button>
              <button
                className={camMode === 'free' ? 'btn-pink' : 'btn-secondary'}
                style={{ padding: '5px 10px', fontSize: 11 }}
                onClick={() => setCamMode('free')}
              >
                Free Pan
              </button>
              <button className="btn-secondary" style={{ padding: '5px 9px', fontSize: 11 }} onClick={() => setCamZoom((z) => clamp(z - 0.15, 0.55, 1.4))}>
                - Zoom
              </button>
              <button className="btn-secondary" style={{ padding: '5px 9px', fontSize: 11 }} onClick={() => setCamZoom((z) => clamp(z + 0.15, 0.55, 1.4))}>
                + Zoom
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Match Ended / Winner / ELO & Replay Overlay */}
      {hudSnap.status === 'ended' && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(3, 6, 18, 0.82)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 30,
          }}
        >
          <div className="glass-panel" style={{ padding: 30, borderRadius: 22, width: 440, maxWidth: '92vw', textAlign: 'center' }}>
            <div style={{ fontSize: 44 }}>👑</div>
            <h2 className="font-display" style={{ margin: '8px 0', color: '#fee440' }}>
              {hudSnap.mode === 'team'
                ? `${hudSnap.winnerTeam?.toUpperCase()} TEAM VICTORY!`
                : hudSnap.winnerName
                  ? `${hudSnap.winnerName} WINS!`
                  : 'MATCH COMPLETE'}
            </h2>
            {matchSummary && (
              <div style={{ margin: '12px 0', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ fontSize: 14, color: '#00f5d4', fontWeight: 700 }}>
                  +{matchSummary.xpEarned} XP • +{matchSummary.coinsEarned} Coins
                </div>
                {typeof matchSummary.eloDelta === 'number' && (
                  <div className="font-display" style={{ fontSize: 15, color: matchSummary.eloDelta >= 0 ? '#4ade80' : '#f72585' }}>
                    RANKED ELO: {matchSummary.newElo} ({matchSummary.eloDelta >= 0 ? `+${matchSummary.eloDelta}` : matchSummary.eloDelta})
                  </div>
                )}
              </div>
            )}
            <div className="neon-card" style={{ padding: 12, marginBottom: 18, textAlign: 'left' }}>
              {hudSnap.leaderboard.slice(0, 5).map((entry, i) => (
                <div key={entry.playerId} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13 }}>
                  <span>#{i + 1} {entry.name}</span>
                  <span>{entry.score} pts • {entry.kills} kills</span>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              {isHost && hudSnap.roomCode && (
                <button
                  className="btn-primary"
                  onClick={() => socket.emit('room:start_private', { roomId: hudSnap.roomId, playerId: profile.playerId })}
                >
                  PLAY AGAIN
                </button>
              )}
              {(matchSummary?.replayId || replaySavedId) && onWatchReplay && (
                <button
                  className="btn-pink"
                  onClick={() => onWatchReplay((matchSummary?.replayId || replaySavedId)!)}
                >
                  WATCH REPLAY
                </button>
              )}
              <button className="btn-secondary" onClick={onLeaveRoom}>RETURN TO HUB</button>
            </div>
          </div>
        </div>
      )}

      {/* Pause / Controls Modal */}
      {paused && hudSnap.status === 'playing' && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(3, 6, 18, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 25,
          }}
        >
          <div className="glass-panel" style={{ padding: 28, borderRadius: 20, width: 340, textAlign: 'center' }}>
            <h3 className="font-display" style={{ marginTop: 0, color: '#00f5d4' }}>MATCH MENU</h3>
            <p style={{ fontSize: 13, color: '#94a3b8' }}>
              Move mouse, WASD/Arrows, or touch joystick to steer. Hold Left Click, Space, or Boost button to Boost!
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 18 }}>
              <button className="btn-primary" onClick={() => setPaused(false)}>BACK TO ARENA</button>
              <button className="btn-secondary" onClick={onLeaveRoom}>EXIT ROOM</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
