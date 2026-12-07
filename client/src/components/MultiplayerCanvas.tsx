import React, { useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  clamp,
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
  interpolateSnakeSegments,
} from '../engine/snakeRenderer';
import { soundEngine } from '../audio/soundEngine';

interface MultiplayerCanvasProps {
  socket: Socket;
  profile: PlayerProfile;
  initialSnapshot: RoomSnapshot;
  isHost: boolean;
  matchSummary: MatchResultSummary | null;
  onLeaveRoom: () => void;
}

export const MultiplayerCanvas: React.FC<MultiplayerCanvasProps> = ({
  socket,
  profile,
  initialSnapshot,
  isHost,
  matchSummary,
  onLeaveRoom,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevSnapRef = useRef<RoomSnapshot>(initialSnapshot);
  const currSnapRef = useRef<RoomSnapshot>(initialSnapshot);
  const snapTimeRef = useRef<number>(performance.now());
  const [hudSnap, setHudSnap] = useState<RoomSnapshot>(initialSnapshot);
  const [copiedCode, setCopiedCode] = useState(false);
  const [spectateIdx, setSpectateIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  const inputRef = useRef({
    seq: 0,
    targetAngle: 0,
    boosting: false,
  });
  const spectateIdxRef = useRef(0);
  spectateIdxRef.current = spectateIdx;

  const camRef = useRef({ x: initialSnapshot.arenaWidth / 2, y: initialSnapshot.arenaHeight / 2 });
  const prevSelfRef = useRef<{ score: number; alive: boolean; kills: number; powerCount: number }>({
    score: 0,
    alive: false,
    kills: 0,
    powerCount: 0,
  });

  useEffect(() => {
    const onSnapshot = (snap: RoomSnapshot) => {
      prevSnapRef.current = currSnapRef.current;
      currSnapRef.current = snap;
      snapTimeRef.current = performance.now();
      setHudSnap(snap);

      const self = snap.snakes.find((s) => s.playerId === profile.playerId);
      const prevSelf = prevSelfRef.current;
      if (self) {
        if (self.score > prevSelf.score) {
          soundEngine.playEat(self.score - prevSelf.score >= 40);
        }
        if (self.activePowerUps.length > prevSelf.powerCount) {
          soundEngine.playPowerUp();
        }
        prevSelfRef.current = {
          score: self.score,
          alive: true,
          kills: self.kills,
          powerCount: self.activePowerUps.length,
        };
      } else if (prevSelf.alive) {
        soundEngine.playCollision();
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
  }, [socket, profile.playerId]);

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

    const particles = new ParticleSystem();
    let lastPerf = performance.now();
    let animId = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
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
        if (s.boosting && segs.length > 1 && Math.random() < 0.35) {
          particles.spawnTrail(segs[segs.length - 1].x, segs[segs.length - 1].y, s.customization.trailId);
        }
        return { ...s, segments: segs };
      });

      // Camera target: self snake, or spectated snake, or arena center
      const selfSnake = interpolatedSnakes.find((s) => s.playerId === profile.playerId);
      const targetSnake =
        selfSnake ||
        (interpolatedSnakes.length > 0
          ? interpolatedSnakes[spectateIdxRef.current % interpolatedSnakes.length]
          : undefined);

      if (targetSnake && targetSnake.segments.length > 0) {
        const tx = targetSnake.segments[0].x;
        const ty = targetSnake.segments[0].y;
        camRef.current.x += (tx - camRef.current.x) * Math.min(1, dt * 10);
        camRef.current.y += (ty - camRef.current.y) * Math.min(1, dt * 10);
      } else {
        camRef.current.x = currSnap.arenaWidth / 2;
        camRef.current.y = currSnap.arenaHeight / 2;
      }

      const camX = camRef.current.x - viewW / 2;
      const camY = camRef.current.y - viewH / 2;

      particles.update(dt);

      drawArenaGridAndBorders(
        ctx,
        currSnap.mapId,
        currSnap.arenaWidth,
        currSnap.arenaHeight,
        camX,
        camY,
        viewW,
        viewH,
      );
      particles.drawAmbient(ctx, currSnap.mapId, viewW, viewH, nowSec);

      ctx.save();
      ctx.translate(-camX, -camY);

      if (currSnap.safeZone) {
        drawSafeZone(ctx, currSnap.safeZone, currSnap.arenaWidth, currSnap.arenaHeight, nowSec);
      }
      drawObstacles(ctx, currSnap.obstacles, currSnap.mapId, nowSec);

      for (const f of currSnap.foods) {
        if (f.x < camX - 40 || f.x > camX + viewW + 40 || f.y < camY - 40 || f.y > camY + viewH + 40) {
          continue;
        }
        drawFoodItem(ctx, f, profile.selectedFoodSkin, nowSec);
      }

      for (const s of interpolatedSnakes) {
        drawSnake(ctx, s, s.playerId === profile.playerId, nowMs, 13);
        if (s.playerId === profile.playerId && s.alive && s.segments.length > 0) {
          const head = s.segments[0];
          const aimX = head.x + Math.cos(inputRef.current.targetAngle) * 34;
          const aimY = head.y + Math.sin(inputRef.current.targetAngle) * 34;
          ctx.save();
          ctx.fillStyle = 'rgba(0, 245, 212, 0.7)';
          ctx.beginPath();
          ctx.arc(aimX, aimY, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      particles.drawWorldParticles(ctx);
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
  }, [profile.playerId, profile.selectedFoodSkin]);

  const selfSnake = hudSnap.snakes.find((s) => s.playerId === profile.playerId);
  const selfLb = hudSnap.leaderboard.find((l) => l.playerId === profile.playerId);
  const isDead = hudSnap.status === 'playing' && !selfSnake;

  return (
    <div
      style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}
      onTouchMove={(e) => {
        if ((e.target as HTMLElement)?.closest('button')) return;
        const t = e.touches[0];
        const cx = window.innerWidth / 2;
        const cy = window.innerHeight / 2;
        inputRef.current.targetAngle = Math.atan2(t.clientY - cy, t.clientX - cx);
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block' }} />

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
        {/* Player stats + Active Powerups */}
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

        {/* Center Team Score / Arena Event Banner */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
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

        {/* Right Live Leaderboard + Controls */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, pointerEvents: 'auto' }}>
            <button className="btn-secondary" onClick={() => setPaused((p) => !p)}>Menu</button>
            <button className="btn-secondary" onClick={onLeaveRoom}>Leave</button>
          </div>

          <div className="glass-panel" style={{ padding: 12, borderRadius: 14, width: 220 }}>
            <div className="font-display" style={{ fontSize: 11, color: '#94a3b8', marginBottom: 8, letterSpacing: 1 }}>
              LIVE LEADERBOARD
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {hudSnap.leaderboard.slice(0, 7).map((entry, idx) => (
                <div
                  key={entry.playerId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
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
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>
                    {idx + 1}. {entry.name}
                  </span>
                  <strong className="font-display">{entry.score}</strong>
                </div>
              ))}
            </div>
          </div>

          {/* Kill Feed */}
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

      {/* Mobile Boost Touch Button */}
      <div style={{ position: 'absolute', bottom: 24, left: 24 }}>
        <button
          className="btn-pink"
          style={{ width: 90, height: 90, borderRadius: '50%', fontSize: 13 }}
          onTouchStart={() => (inputRef.current.boosting = true)}
          onTouchEnd={() => (inputRef.current.boosting = false)}
          onMouseDown={() => (inputRef.current.boosting = true)}
          onMouseUp={() => (inputRef.current.boosting = false)}
        >
          BOOST
        </button>
      </div>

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

      {/* Eliminated / Spectator Banner */}
      {isDead && (
        <div
          style={{
            position: 'absolute',
            bottom: 32,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 20,
          }}
        >
          <div className="glass-panel" style={{ padding: '16px 26px', borderRadius: 18, display: 'flex', gap: 14, alignItems: 'center' }}>
            <div>
              <div className="font-display" style={{ fontSize: 15, color: '#f72585' }}>
                {hudSnap.mode === 'battle_royale' ? 'ELIMINATED — SPECTATOR MODE' : 'SNAKE DESTROYED'}
              </div>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                {hudSnap.mode === 'battle_royale'
                  ? 'Watch remaining survivors battle for #1!'
                  : 'Respawn immediately or spectate the arena.'}
              </div>
            </div>
            {hudSnap.mode !== 'battle_royale' && (
              <button className="btn-primary" onClick={() => socket.emit('player:respawn')}>
                RESPAWN
              </button>
            )}
            <button
              className="btn-secondary"
              onClick={() => setSpectateIdx((i) => i + 1)}
            >
              Next Cam
            </button>
          </div>
        </div>
      )}

      {/* Match Ended / Winner Overlay */}
      {hudSnap.status === 'ended' && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(3, 6, 18, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 30,
          }}
        >
          <div className="glass-panel" style={{ padding: 34, borderRadius: 22, width: 420, maxWidth: '92vw', textAlign: 'center' }}>
            <div style={{ fontSize: 44 }}>👑</div>
            <h2 className="font-display" style={{ margin: '8px 0', color: '#fee440' }}>
              {hudSnap.mode === 'team'
                ? `${hudSnap.winnerTeam?.toUpperCase()} TEAM VICTORY!`
                : hudSnap.winnerName
                  ? `${hudSnap.winnerName} WINS!`
                  : 'MATCH COMPLETE'}
            </h2>
            {matchSummary && (
              <div style={{ margin: '14px 0', fontSize: 14, color: '#00f5d4' }}>
                +{matchSummary.xpEarned} XP • +{matchSummary.coinsEarned} Coins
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
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              {isHost && hudSnap.roomCode && (
                <button
                  className="btn-primary"
                  onClick={() => socket.emit('room:start_private', { roomId: hudSnap.roomId, playerId: profile.playerId })}
                >
                  PLAY AGAIN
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
              Move mouse or WASD/Arrows to steer. Hold Left Click or Space to Boost!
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
