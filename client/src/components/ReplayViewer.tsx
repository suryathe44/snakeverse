import React, { useEffect, useRef, useState } from 'react';
import {
  clamp,
  type GraphicsQuality,
  type MatchReplay,
  type SnakeState,
} from '@snakeverse/shared';
import {
  drawArenaGridAndBorders,
  drawFoodItem,
  drawMinimap,
  drawObstacles,
  drawSafeZone,
  drawSnake,
  interpolateAngleSmooth,
  interpolateSnakeSegments,
} from '../engine/snakeRenderer';

interface ReplayViewerProps {
  replay: MatchReplay;
  foodSkinId: string;
  quality: GraphicsQuality;
  onClose: () => void;
}

export const ReplayViewer: React.FC<ReplayViewerProps> = ({
  replay,
  foodSkinId,
  quality,
  onClose,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<0.5 | 1 | 2 | 4>(1);
  const [frameCursor, setFrameCursor] = useState(0);
  const [followId, setFollowId] = useState<string>('auto');
  const [zoom, setZoom] = useState(1);

  const stateRef = useRef({
    playing: true,
    speed: 1,
    cursor: 0,
    followId: 'auto',
    zoom: 1,
    camX: replay.arenaWidth / 2,
    camY: replay.arenaHeight / 2,
  });

  stateRef.current.playing = playing;
  stateRef.current.speed = speed;
  stateRef.current.followId = followId;
  stateRef.current.zoom = zoom;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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

    let lastPerf = performance.now();
    let animId = 0;

    const render = (nowPerf: number) => {
      const dt = Math.min(0.05, (nowPerf - lastPerf) / 1000);
      lastPerf = nowPerf;
      const nowSec = Date.now() / 1000;
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;

      const st = stateRef.current;
      const totalFrames = replay.frames.length;
      if (st.playing && totalFrames > 1) {
        // Keyframes are 5 Hz (0.2s apart)
        st.cursor = Math.min(totalFrames - 1, st.cursor + dt * 5 * st.speed);
        if (st.cursor >= totalFrames - 1) {
          setPlaying(false);
        }
        if (Math.floor(nowPerf / 120) !== Math.floor((nowPerf - dt * 1000) / 120)) {
          setFrameCursor(Math.floor(st.cursor));
        }
      }

      const idx0 = clamp(Math.floor(st.cursor), 0, Math.max(0, totalFrames - 1));
      const idx1 = clamp(idx0 + 1, 0, Math.max(0, totalFrames - 1));
      const frac = st.cursor - idx0;

      const f0 = replay.frames[idx0];
      const f1 = replay.frames[idx1];

      const f0Map = new Map(f0.snakes.map((s) => [s.playerId, s]));
      const snakesToDraw: SnakeState[] = f1.snakes.map((s) => {
        const prev = f0Map.get(s.playerId);
        const segs = prev ? interpolateSnakeSegments(prev.segments, s.segments, frac) : s.segments;
        const ang = prev ? interpolateAngleSmooth(prev.angle, s.angle, frac) : s.angle;
        return {
          id: s.playerId,
          playerId: s.playerId,
          name: s.name,
          team: s.team,
          isBot: false,
          alive: true,
          spectating: false,
          score: s.score,
          kills: s.kills,
          length: segs.length * 2,
          angle: ang,
          targetAngle: ang,
          speed: 205,
          boosting: s.boosting,
          segments: segs,
          customization: s.customization,
          activePowerUps: [],
          shieldCharges: s.shieldCharges,
          invisibleUntil: s.invisibleUntil,
          invulnerableUntil: 0,
          slowedUntil: 0,
          boostCooldownUntil: 0,
          spawnTime: 0,
        };
      });

      const targetSnake =
        st.followId === 'auto'
          ? [...snakesToDraw].sort((a, b) => b.score - a.score)[0]
          : snakesToDraw.find((s) => s.playerId === st.followId) || snakesToDraw[0];

      if (targetSnake && targetSnake.segments[0]) {
        st.camX += (targetSnake.segments[0].x - st.camX) * Math.min(1, dt * 8);
        st.camY += (targetSnake.segments[0].y - st.camY) * Math.min(1, dt * 8);
      }

      const camX = st.camX - viewW / (2 * st.zoom);
      const camY = st.camY - viewH / (2 * st.zoom);

      ctx.save();
      ctx.scale(st.zoom, st.zoom);
      drawArenaGridAndBorders(
        ctx,
        replay.mapId,
        replay.arenaWidth,
        replay.arenaHeight,
        camX,
        camY,
        viewW / st.zoom,
        viewH / st.zoom,
        60,
        quality,
      );

      ctx.save();
      ctx.translate(-camX, -camY);
      if (f0.safeZone) {
        drawSafeZone(ctx, f0.safeZone, replay.arenaWidth, replay.arenaHeight, nowSec);
      }
      drawObstacles(ctx, replay.obstacles, replay.mapId, nowSec, quality);
      for (const food of f0.foods) {
        drawFoodItem(ctx, { ...food, createdAt: 0 }, foodSkinId, nowSec, quality);
      }
      for (const s of snakesToDraw) {
        drawSnake(ctx, s, targetSnake?.playerId === s.playerId, Date.now(), 13, quality);
      }
      ctx.restore();
      ctx.restore();

      drawMinimap(
        ctx,
        viewW,
        viewH,
        replay.arenaWidth,
        replay.arenaHeight,
        snakesToDraw,
        targetSnake?.playerId || '',
        f0.safeZone,
      );

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    };
  }, [replay, foodSkinId, quality]);

  const activeFrame = replay.frames[clamp(frameCursor, 0, replay.frames.length - 1)];

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <canvas ref={canvasRef} style={{ display: 'block' }} />

      {/* Top Replay Bar */}
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          right: 12,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div className="glass-panel" style={{ padding: '8px 16px', borderRadius: 14, display: 'flex', gap: 14, alignItems: 'center' }}>
          <span className="font-display" style={{ color: '#f72585', fontWeight: 800, fontSize: 13 }}>● REPLAY PLAYBACK</span>
          <span style={{ fontSize: 12, color: '#cbd5e1' }}>
            {replay.mode.toUpperCase()} • {replay.mapId} • {replay.durationSec}s
          </span>
          {replay.winnerName && (
            <span style={{ fontSize: 12, color: '#fee440', fontWeight: 700 }}>👑 {replay.winnerName}</span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <select
            value={followId}
            onChange={(e) => setFollowId(e.target.value)}
            style={{ fontSize: 12, padding: '7px 10px' }}
          >
            <option value="auto">Cam: Auto Leader</option>
            {activeFrame?.snakes.map((s) => (
              <option key={s.playerId} value={s.playerId}>
                Follow: {s.name} ({s.score})
              </option>
            ))}
          </select>
          <button className="btn-secondary" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => setZoom((z) => clamp(z - 0.15, 0.55, 1.4))}>
            - Zoom
          </button>
          <button className="btn-secondary" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => setZoom((z) => clamp(z + 0.15, 0.55, 1.4))}>
            + Zoom
          </button>
          <button className="btn-secondary" onClick={onClose}>Exit Replay</button>
        </div>
      </div>

      {/* Bottom Scrubber & Playback Controls */}
      <div
        className="glass-panel"
        style={{
          position: 'absolute',
          bottom: 18,
          left: '50%',
          transform: 'translateX(-50%)',
          width: 'min(92vw, 680px)',
          padding: '12px 18px',
          borderRadius: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <input
          type="range"
          min={0}
          max={Math.max(0, replay.frames.length - 1)}
          value={frameCursor}
          onChange={(e) => {
            const v = Number(e.target.value);
            stateRef.current.cursor = v;
            setFrameCursor(v);
          }}
          style={{ width: '100%', padding: 0 }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              className="btn-primary"
              style={{ padding: '7px 16px', fontSize: 12 }}
              onClick={() => {
                if (stateRef.current.cursor >= replay.frames.length - 1) {
                  stateRef.current.cursor = 0;
                  setFrameCursor(0);
                }
                setPlaying((p) => !p);
              }}
            >
              {playing ? 'PAUSE' : 'PLAY'}
            </button>
            {([0.5, 1, 2, 4] as const).map((sp) => (
              <button
                key={sp}
                className={speed === sp ? 'btn-pink' : 'btn-secondary'}
                style={{ padding: '6px 10px', fontSize: 11 }}
                onClick={() => setSpeed(sp)}
              >
                {sp}x
              </button>
            ))}
          </div>
          <div className="font-display" style={{ fontSize: 12, color: '#00f5d4' }}>
            Frame {frameCursor + 1} / {replay.frames.length}
          </div>
        </div>
      </div>
    </div>
  );
};
