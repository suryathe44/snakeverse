import React, { useEffect, useRef, useState } from 'react';
import {
  MAP_THEMES,
  clamp,
  distanceSq,
  lerpAngle,
  normalizeAngle,
  type ActivePowerUp,
  type ChallengeDefinition,
  type ClassicBoardSize,
  type ClassicObstaclePreset,
  type ClassicSpeed,
  type FoodItem,
  type GameModeId,
  type GraphicsQuality,
  type MapId,
  type Obstacle,
  type PlayerProfile,
  type PowerUpType,
  type SnakeState,
  type Vec2,
} from '@snakeverse/shared';
import {
  ParticleSystem,
  drawArenaGridAndBorders,
  drawFoodItem,
  drawMinimap,
  drawObstacles,
  drawSnake,
} from '../engine/snakeRenderer';
import { soundEngine } from '../audio/soundEngine';

export interface SoloConfig {
  mode: 'classic' | 'infinite' | 'challenge';
  mapId: MapId;
  boardSize: ClassicBoardSize;
  speedPreset: ClassicSpeed;
  obstaclePreset: ClassicObstaclePreset;
  wrapWalls: boolean;
  specialFoodsEnabled: boolean;
  challenge?: ChallengeDefinition;
}

interface SoloCanvasProps {
  config: SoloConfig;
  profile: PlayerProfile;
  quality?: GraphicsQuality;
  onExit: () => void;
  onSubmitResult: (result: {
    mode: GameModeId;
    mapId: MapId;
    score: number;
    length: number;
    kills: number;
    foodEaten: number;
    durationSec: number;
    won: boolean;
  }) => Promise<void>;
}

const BOARD_CELLS: Record<ClassicBoardSize, number> = {
  small: 15,
  medium: 21,
  large: 29,
};

const SPEED_INTERVAL_MS: Record<ClassicSpeed, number> = {
  chill: 155,
  normal: 118,
  fast: 86,
  hyper: 62,
};

function buildClassicObstacles(preset: ClassicObstaclePreset, cells: number): Array<{ x: number; y: number }> {
  const obs: Array<{ x: number; y: number }> = [];
  const mid = Math.floor(cells / 2);
  if (preset === 'none') return obs;

  if (preset === 'pillars') {
    const q1 = Math.floor(cells * 0.25);
    const q3 = Math.floor(cells * 0.75);
    const pts = [
      { x: q1, y: q1 },
      { x: q3, y: q1 },
      { x: q1, y: q3 },
      { x: q3, y: q3 },
    ];
    for (const p of pts) {
      obs.push(p, { x: p.x + 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x + 1, y: p.y + 1 });
    }
  } else if (preset === 'maze') {
    for (let i = 3; i < cells - 3; i++) {
      if (Math.abs(i - mid) > 2) {
        obs.push({ x: i, y: 4 }, { x: i, y: cells - 5 });
      }
    }
    for (let y = 6; y < cells - 6; y++) {
      if (Math.abs(y - mid) > 2) {
        obs.push({ x: 4, y }, { x: cells - 5, y });
      }
    }
  } else if (preset === 'scattered') {
    const count = Math.floor(cells * 0.75);
    for (let i = 0; i < count; i++) {
      const rx = 2 + ((i * 7 + 3) % (cells - 4));
      const ry = 2 + ((i * 11 + 5) % (cells - 4));
      if (Math.abs(rx - mid) <= 3 && Math.abs(ry - mid) <= 2) continue;
      obs.push({ x: rx, y: ry });
    }
  }
  return obs;
}

export const SoloCanvas: React.FC<SoloCanvasProps> = ({ config, profile, quality = 'high', onExit, onSubmitResult }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    length: 4,
    apples: 0,
    timeLeft: config.challenge?.timeLimitSec ?? 0,
    elapsed: 0,
    speedLevel: 1,
    activeBuffs: [] as ActivePowerUp[],
    gameOver: false,
    won: false,
    reason: '',
  });

  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const submittedRef = useRef(false);
  const dirQueueRef = useRef<Vec2[]>([]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const steerRef = useRef<{ targetAngle: number; boosting: boolean; usingPointer: boolean }>({
    targetAngle: 0,
    boosting: false,
    usingPointer: false,
  });

  const pushClassicDirection = (dx: number, dy: number) => {
    const q = dirQueueRef.current;
    const last = q[q.length - 1];
    if (last && last.x === dx && last.y === dy) return;
    if (q.length < 3) q.push({ x: dx, y: dy });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const particles = new ParticleSystem();
    const isGridMode = config.mode === 'classic' || config.mode === 'challenge';
    const startMs = Date.now();
    let lastFrameMs = performance.now();
    let animId = 0;
    let gameOver = false;
    let shakePower = 0;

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

    // Classic / Challenge Grid State
    const cells = BOARD_CELLS[config.boardSize];
    const mid = Math.floor(cells / 2);
    let gridSnake: Vec2[] = [
      { x: mid, y: mid },
      { x: mid - 1, y: mid },
      { x: mid - 2, y: mid },
      { x: mid - 3, y: mid },
    ];
    let prevGridSnake: Vec2[] = gridSnake.map((p) => ({ ...p }));
    let gridDir: Vec2 = { x: 1, y: 0 };
    const gridObs = buildClassicObstacles(config.obstaclePreset, cells);
    const gridObsSet = new Set(gridObs.map((o) => `${o.x},${o.y}`));
    let gridFoods: Array<{ x: number; y: number; kind: 'normal' | PowerUpType; color: string }> = [];
    let stepAccumMs = 0;
    let score = 0;
    let apples = 0;
    let shieldCharges = 0;
    let activeBuffs: ActivePowerUp[] = [];
    let invisibleUntil = 0;

    // Infinite Mode State
    const infArenaW = 2600;
    const infArenaH = 2600;
    let infAngle = 0;
    let infDesiredLength = 18;
    const infTrail: Vec2[] = [];
    let infSegments: Vec2[] = [];
    for (let i = 0; i < 18; i++) {
      const p = { x: infArenaW / 2 - i * 11, y: infArenaH / 2 };
      infTrail.push(p);
      infSegments.push({ ...p });
    }
    const infObstacles: Obstacle[] = [];
    for (let i = 0; i < 10; i++) {
      const ox = 250 + ((i * 437) % (infArenaW - 500));
      const oy = 250 + ((i * 613) % (infArenaH - 500));
      if (Math.hypot(ox - infArenaW / 2, oy - infArenaH / 2) > 260) {
        infObstacles.push({ id: `inf-obs-${i}`, x: ox, y: oy, w: 80, h: 80, kind: 'pillar', pulsePhase: i });
      }
    }
    const infFoods: FoodItem[] = [];
    let nextInfObstacleAt = Date.now() + 14000;

    const spawnGridFood = (forceNormal = true) => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const fx = Math.floor(Math.random() * cells);
        const fy = Math.floor(Math.random() * cells);
        if (gridObsSet.has(`${fx},${fy}`)) continue;
        if (gridSnake.some((s) => s.x === fx && s.y === fy)) continue;
        if (gridFoods.some((f) => f.x === fx && f.y === fy)) continue;

        let kind: 'normal' | PowerUpType = 'normal';
        let color = '#ff4d6d';
        if (!forceNormal && config.specialFoodsEnabled) {
          const r = Math.random();
          if (r < 0.32) {
            kind = 'golden_apple';
            color = '#facc15';
          } else if (r < 0.55) {
            kind = 'speed';
            color = '#38bdf8';
          } else if (r < 0.72) {
            kind = 'slowdown';
            color = '#a78bfa';
          } else if (r < 0.88) {
            kind = 'shield';
            color = '#22c55e';
          } else {
            kind = 'magnet';
            color = '#f472b6';
          }
        }
        gridFoods.push({ x: fx, y: fy, kind, color });
        break;
      }
    };

    const spawnInfFood = () => {
      while (infFoods.length < 180) {
        const fx = 60 + Math.random() * (infArenaW - 120);
        const fy = 60 + Math.random() * (infArenaH - 120);
        if (infObstacles.some((o) => fx >= o.x - 20 && fx <= o.x + o.w + 20 && fy >= o.y - 20 && fy <= o.y + o.h + 20)) {
          continue;
        }
        const roll = Math.random();
        let kind: FoodItem['kind'] = 'normal';
        let powerUp: PowerUpType | undefined;
        let value = 10;
        let radius = 7;
        let color = ['#00f5d4', '#f72585', '#fee440', '#00bbf9', '#4ade80'][Math.floor(Math.random() * 5)];
        if (roll < 0.05) {
          kind = 'golden';
          powerUp = 'golden_apple';
          value = 50;
          radius = 12;
          color = '#facc15';
        } else if (roll < 0.1) {
          const pool: PowerUpType[] = ['speed', 'slowdown', 'shield', 'magnet', 'invisibility'];
          powerUp = pool[Math.floor(Math.random() * pool.length)];
          kind = powerUp;
          value = 25;
          radius = 11;
          color = '#38bdf8';
        }
        infFoods.push({
          id: `if-${Math.random().toString(36).slice(2)}`,
          x: fx,
          y: fy,
          value,
          radius,
          color,
          kind,
          powerUp,
          createdAt: Date.now(),
        });
      }
    };

    if (isGridMode) {
      spawnGridFood(true);
      if (config.specialFoodsEnabled) spawnGridFood(false);
    } else {
      spawnInfFood();
    }

    const finishRun = (won: boolean, reason: string) => {
      if (gameOver) return;
      gameOver = true;
      if (won) soundEngine.playVictory();
      else {
        soundEngine.playCollision();
        shakePower = 14;
      }

      const elapsedSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
      setHud((prev) => ({
        ...prev,
        score,
        length: isGridMode ? gridSnake.length : infSegments.length,
        apples,
        gameOver: true,
        won,
        reason,
      }));

      if (!submittedRef.current) {
        submittedRef.current = true;
        onSubmitResult({
          mode: config.mode,
          mapId: config.mapId,
          score,
          length: isGridMode ? gridSnake.length : infSegments.length,
          kills: 0,
          foodEaten: apples,
          durationSec: elapsedSec,
          won,
        }).catch(() => undefined);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        setPaused((p) => !p);
        return;
      }
      if (isGridMode) {
        if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') pushClassicDirection(0, -1);
        else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') pushClassicDirection(0, 1);
        else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') pushClassicDirection(-1, 0);
        else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') pushClassicDirection(1, 0);
      } else {
        if (e.key === ' ' || e.key === 'Shift') steerRef.current.boosting = true;
        if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
          steerRef.current.usingPointer = false;
          steerRef.current.targetAngle = -Math.PI / 2;
        } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
          steerRef.current.usingPointer = false;
          steerRef.current.targetAngle = Math.PI / 2;
        } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
          steerRef.current.usingPointer = false;
          steerRef.current.targetAngle = Math.PI;
        } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
          steerRef.current.usingPointer = false;
          steerRef.current.targetAngle = 0;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Shift') steerRef.current.boosting = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (isGridMode) return;
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      steerRef.current.usingPointer = true;
      steerRef.current.targetAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
    };

    const onMouseDown = () => {
      if (!isGridMode) steerRef.current.boosting = true;
    };
    const onMouseUp = () => {
      if (!isGridMode) steerRef.current.boosting = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);

    const frame = (nowPerf: number) => {
      const dt = Math.min(0.05, (nowPerf - lastFrameMs) / 1000);
      lastFrameMs = nowPerf;
      const nowMs = Date.now();
      const nowSec = nowMs / 1000;
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;

      if (!pausedRef.current && !gameOver) {
        activeBuffs = activeBuffs.filter((b) => b.expiresAt > nowMs);
        const elapsedSec = Math.floor((nowMs - startMs) / 1000);

        // Challenge time & win check
        if (config.challenge) {
          const ch = config.challenge;
          if (ch.targetApples && apples >= ch.targetApples) {
            finishRun(true, `Challenge Complete! Ate ${apples} apples.`);
          } else if (ch.targetScore && score >= ch.targetScore) {
            finishRun(true, `Challenge Complete! Reached ${score} pts.`);
          } else if (ch.timeLimitSec && elapsedSec >= ch.timeLimitSec) {
            if (ch.kind === 'weekly_tournament') {
              finishRun(true, `Tournament Run Complete! Score: ${score}`);
            } else {
              finishRun(false, `Time expired (${ch.timeLimitSec}s).`);
            }
          }
        }

        if (isGridMode && !gameOver) {
          const hasSlow = activeBuffs.some((b) => b.type === 'slowdown');
          const hasSpeed = activeBuffs.some((b) => b.type === 'speed');
          const baseMs = SPEED_INTERVAL_MS[config.speedPreset];
          const difficultyReduction = Math.min(35, apples * 0.9);
          let stepMs = Math.max(46, baseMs - difficultyReduction);
          if (hasSlow) stepMs *= 1.4;
          if (hasSpeed) stepMs *= 0.72;

          stepAccumMs += dt * 1000;
          while (stepAccumMs >= stepMs && !gameOver) {
            stepAccumMs -= stepMs;
            prevGridSnake = gridSnake.map((p) => ({ ...p }));

            while (dirQueueRef.current.length > 0) {
              const cand = dirQueueRef.current.shift()!;
              if (cand.x !== -gridDir.x || cand.y !== -gridDir.y) {
                gridDir = cand;
                break;
              }
            }

            let nx = gridSnake[0].x + gridDir.x;
            let ny = gridSnake[0].y + gridDir.y;

            if (config.wrapWalls) {
              nx = (nx + cells) % cells;
              ny = (ny + cells) % cells;
            } else if (nx < 0 || nx >= cells || ny < 0 || ny >= cells) {
              if (shieldCharges > 0) {
                shieldCharges -= 1;
                nx = clamp(nx, 0, cells - 1);
                ny = clamp(ny, 0, cells - 1);
                gridDir = { x: -gridDir.x, y: -gridDir.y };
              } else {
                finishRun(false, 'Crashed into arena wall.');
                break;
              }
            }

            if (gridObsSet.has(`${nx},${ny}`)) {
              if (shieldCharges > 0) {
                shieldCharges -= 1;
                gridObsSet.delete(`${nx},${ny}`);
              } else {
                finishRun(false, 'Hit an arena obstacle.');
                break;
              }
            }

            const ateIdx = gridFoods.findIndex((f) => f.x === nx && f.y === ny);
            const bodyToCheck = ateIdx >= 0 ? gridSnake : gridSnake.slice(0, -1);
            if (bodyToCheck.some((s) => s.x === nx && s.y === ny)) {
              if (shieldCharges > 0) {
                shieldCharges -= 1;
              } else {
                finishRun(false, 'Collided with your own tail.');
                break;
              }
            }

            gridSnake.unshift({ x: nx, y: ny });
            if (ateIdx >= 0) {
              const eaten = gridFoods[ateIdx];
              gridFoods.splice(ateIdx, 1);
              apples += 1;
              const pts = eaten.kind === 'golden_apple' ? 50 : eaten.kind === 'normal' ? 10 : 25;
              score += pts;
              const cellApprox = Math.max(14, Math.min(window.innerWidth - 40, window.innerHeight - 200) / cells);
              particles.spawnBurst((nx + 0.5) * cellApprox, (ny + 0.5) * cellApprox, eaten.color, 10, 120, quality);
              particles.spawnShockwave((nx + 0.5) * cellApprox, (ny + 0.5) * cellApprox, eaten.color, 34);
              soundEngine.playEat(eaten.kind === 'golden_apple');

              if (eaten.kind !== 'normal' && eaten.kind !== 'golden_apple') {
                soundEngine.playPowerUp();
                if (eaten.kind === 'shield') shieldCharges = 1;
                activeBuffs.push({ type: eaten.kind, expiresAt: nowMs + 7000, durationMs: 7000 });
              }

              const hasNormal = gridFoods.some((f) => f.kind === 'normal');
              if (!hasNormal) spawnGridFood(true);
              if (config.specialFoodsEnabled && gridFoods.length < 2 && Math.random() < 0.45) {
                spawnGridFood(false);
              }
            } else {
              gridSnake.pop();
            }
          }
        } else if (!isGridMode && !gameOver) {
          // Infinite Snake physics
          spawnInfFood();
          if (nowMs >= nextInfObstacleAt && infObstacles.length < 28) {
            nextInfObstacleAt = nowMs + 11000;
            const ox = 160 + Math.random() * (infArenaW - 320);
            const oy = 160 + Math.random() * (infArenaH - 320);
            if (distanceSq(ox, oy, infSegments[0].x, infSegments[0].y) > 320 * 320) {
              infObstacles.push({
                id: `inf-dyn-${nowMs}`,
                x: ox,
                y: oy,
                w: 74,
                h: 74,
                kind: 'hazard',
                pulsePhase: Math.random() * 4,
              });
            }
          }

          const hasSpeed = activeBuffs.some((b) => b.type === 'speed');
          const hasSlow = activeBuffs.some((b) => b.type === 'slowdown');
          const hasMagnet = activeBuffs.some((b) => b.type === 'magnet');
          const progressiveBoost = Math.min(125, elapsedSec * 1.4);
          let speed = 215 + progressiveBoost;
          if (steerRef.current.boosting && infDesiredLength > 12) {
            speed *= 1.65;
            infDesiredLength = Math.max(12, infDesiredLength - 1.9 * dt);
          }
          if (hasSpeed) speed *= 1.28;
          if (hasSlow) speed *= 0.68;

          infAngle = lerpAngle(infAngle, steerRef.current.targetAngle, 5.2 * dt);
          const head = infSegments[0];
          const nextHead: Vec2 = {
            x: head.x + Math.cos(infAngle) * speed * dt,
            y: head.y + Math.sin(infAngle) * speed * dt,
          };

          if (steerRef.current.boosting && Math.random() < 0.45) {
            const tail = infSegments[infSegments.length - 1];
            particles.spawnTrail(tail.x, tail.y, profile.selectedTrail);
          }

          infTrail.unshift(nextHead);
          const targetLen = Math.floor(infDesiredLength);
          const nextSegs: Vec2[] = [nextHead];
          let acc = 0;
          let ti = 1;
          let prev = nextHead;
          while (nextSegs.length < targetLen && ti < infTrail.length) {
            const curr = infTrail[ti];
            const d = Math.hypot(curr.x - prev.x, curr.y - prev.y);
            if (acc + d >= 11) {
              const t = d > 0 ? (11 - acc) / d : 0;
              const pt = { x: prev.x + (curr.x - prev.x) * t, y: prev.y + (curr.y - prev.y) * t };
              nextSegs.push(pt);
              prev = pt;
              acc = 0;
            } else {
              acc += d;
              prev = curr;
              ti += 1;
            }
          }
          while (nextSegs.length < targetLen) nextSegs.push({ ...nextSegs[nextSegs.length - 1] });
          infSegments = nextSegs;
          if (infTrail.length > targetLen * 4 + 20) infTrail.length = targetLen * 4 + 20;

          // Food collection
          for (let i = infFoods.length - 1; i >= 0; i--) {
            const f = infFoods[i];
            const d2 = distanceSq(nextHead.x, nextHead.y, f.x, f.y);
            if (hasMagnet && d2 < 185 * 185 && d2 > 4) {
              const d = Math.sqrt(d2);
              f.x += ((nextHead.x - f.x) / d) * 320 * dt;
              f.y += ((nextHead.y - f.y) / d) * 320 * dt;
            }
            if (d2 <= 27 * 27) {
              infFoods.splice(i, 1);
              apples += 1;
              score += f.value;
              infDesiredLength = Math.min(260, infDesiredLength + f.value * 0.08);
              particles.spawnBurst(f.x, f.y, f.color, 12, 140);
              particles.spawnFloatingText(f.x, f.y - 12, `+${f.value}`, f.color);
              soundEngine.playEat(f.kind === 'golden');
              if (f.powerUp && f.powerUp !== 'golden_apple') {
                soundEngine.playPowerUp();
                if (f.powerUp === 'shield') shieldCharges = 1;
                if (f.powerUp === 'invisibility') invisibleUntil = nowMs + 5000;
                activeBuffs = activeBuffs.filter((b) => b.type !== f.powerUp);
                activeBuffs.push({ type: f.powerUp, expiresAt: nowMs + 7500, durationMs: 7500 });
              }
            }
          }

          // Wall & Obstacle collision
          if (nextHead.x < 14 || nextHead.x > infArenaW - 14 || nextHead.y < 14 || nextHead.y > infArenaH - 14) {
            particles.spawnBurst(nextHead.x, nextHead.y, '#ff3366', 32, 240);
            finishRun(false, 'Struck outer energy barrier.');
          } else {
            for (const obs of infObstacles) {
              if (
                nextHead.x + 12 > obs.x &&
                nextHead.x - 12 < obs.x + obs.w &&
                nextHead.y + 12 > obs.y &&
                nextHead.y - 12 < obs.y + obs.h
              ) {
                if (shieldCharges > 0) {
                  shieldCharges -= 1;
                  infAngle = normalizeAngle(infAngle + Math.PI);
                  steerRef.current.targetAngle = infAngle;
                  particles.spawnBurst(nextHead.x, nextHead.y, '#4ade80', 20, 180);
                } else {
                  particles.spawnBurst(nextHead.x, nextHead.y, '#ff3366', 32, 240);
                  finishRun(false, 'Collided with hazard obstacle.');
                }
                break;
              }
            }
          }
        }

        if (Math.floor(nowPerf / 100) !== Math.floor((nowPerf - dt * 1000) / 100)) {
          setHud({
            score,
            length: isGridMode ? gridSnake.length : infSegments.length,
            apples,
            timeLeft: config.challenge?.timeLimitSec ? Math.max(0, config.challenge.timeLimitSec - elapsedSec) : 0,
            elapsed: elapsedSec,
            speedLevel: 1 + Math.floor(apples / 8),
            activeBuffs: [...activeBuffs],
            gameOver,
            won: false,
            reason: '',
          });
        }
      }

      particles.update(dt);
      shakePower = Math.max(0, shakePower - 36 * dt);
      const sx = shakePower > 0.2 ? (Math.random() - 0.5) * shakePower : 0;
      const sy = shakePower > 0.2 ? (Math.random() - 0.5) * shakePower : 0;

      // Render Frame
      if (isGridMode) {
        const theme = MAP_THEMES[config.mapId];
        ctx.fillStyle = theme.bgPrimary;
        ctx.fillRect(0, 0, viewW, viewH);

        const topMargin = viewW < 640 ? 128 : 86;
        const bottomMargin = viewW < 768 ? 140 : 40;
        const boardPx = Math.max(240, Math.min(viewW - 40, viewH - topMargin - bottomMargin));
        const cellSize = boardPx / cells;
        const offsetX = Math.round((viewW - boardPx) / 2 + sx);
        const offsetY = Math.round(topMargin + (viewH - topMargin - bottomMargin - boardPx) / 2 + sy);

        ctx.save();
        ctx.translate(offsetX, offsetY);
        ctx.fillStyle = theme.bgSecondary;
        ctx.fillRect(0, 0, boardPx, boardPx);

        // Checkerboard subtle tiles
        for (let gx = 0; gx < cells; gx++) {
          for (let gy = 0; gy < cells; gy++) {
            if ((gx + gy) % 2 === 0) {
              ctx.fillStyle = theme.gridColor;
              ctx.fillRect(gx * cellSize, gy * cellSize, cellSize, cellSize);
            }
          }
        }

        // Grid Obstacles
        const obsList: Obstacle[] = Array.from(gridObsSet).map((key, idx) => {
          const [ox, oy] = key.split(',').map(Number);
          return {
            id: key,
            x: ox * cellSize + 2,
            y: oy * cellSize + 2,
            w: cellSize - 4,
            h: cellSize - 4,
            kind: 'pillar',
            pulsePhase: idx * 0.4,
          };
        });
        drawObstacles(ctx, obsList, config.mapId, nowSec, quality);

        // Grid Foods
        for (const f of gridFoods) {
          drawFoodItem(
            ctx,
            {
              id: `${f.x}-${f.y}`,
              x: (f.x + 0.5) * cellSize,
              y: (f.y + 0.5) * cellSize,
              value: 10,
              radius: cellSize * 0.34,
              color: f.color,
              kind: f.kind === 'normal' ? 'normal' : f.kind === 'golden_apple' ? 'golden' : f.kind,
              powerUp: f.kind === 'normal' ? undefined : f.kind,
              createdAt: nowMs,
            },
            profile.selectedFoodSkin,
            nowSec,
            quality,
          );
        }

        // Interpolate grid snake smoothly
        const stepMs = Math.max(46, SPEED_INTERVAL_MS[config.speedPreset] - Math.min(35, apples * 0.9));
        const interpT = clamp(stepAccumMs / stepMs, 0, 1);
        const interpSegs: Vec2[] = gridSnake.map((curr, idx) => {
          const prevPt = prevGridSnake[idx] || curr;
          const jumpX = Math.abs(curr.x - prevPt.x) > 2;
          const jumpY = Math.abs(curr.y - prevPt.y) > 2;
          const ix = jumpX ? curr.x : prevPt.x + (curr.x - prevPt.x) * interpT;
          const iy = jumpY ? curr.y : prevPt.y + (curr.y - prevPt.y) * interpT;
          return { x: (ix + 0.5) * cellSize, y: (iy + 0.5) * cellSize };
        });

        const fakeSnake: SnakeState = {
          id: profile.playerId,
          playerId: profile.playerId,
          name: profile.username,
          team: 'none',
          isBot: false,
          alive: true,
          spectating: false,
          score,
          kills: 0,
          length: gridSnake.length,
          angle: Math.atan2(gridDir.y, gridDir.x),
          targetAngle: Math.atan2(gridDir.y, gridDir.x),
          speed: 0,
          boosting: activeBuffs.some((b) => b.type === 'speed'),
          segments: interpSegs,
          customization: {
            skinId: profile.selectedSkin,
            trailId: profile.selectedTrail,
            foodSkinId: profile.selectedFoodSkin,
            customPrimaryColor: profile.customPrimaryColor,
            customSecondaryColor: profile.customSecondaryColor,
          },
          activePowerUps: activeBuffs,
          shieldCharges,
          invisibleUntil,
          invulnerableUntil: 0,
          slowedUntil: 0,
          boostCooldownUntil: 0,
          spawnTime: startMs,
        };
        drawSnake(ctx, fakeSnake, true, nowMs, Math.max(8, cellSize * 0.44), quality);
        particles.drawWorldParticles(ctx, quality);

        // Border glow
        ctx.strokeStyle = config.wrapWalls ? '#38bdf8' : theme.borderColor;
        ctx.lineWidth = 4;
        if (config.wrapWalls) ctx.setLineDash([10, 8]);
        ctx.strokeRect(0, 0, boardPx, boardPx);
        ctx.setLineDash([]);
        ctx.restore();

        particles.drawAmbient(ctx, config.mapId, viewW, viewH, nowSec, quality);
      } else {
        // Infinite continuous arena render
        const head = infSegments[0];
        const camX = head.x - viewW / 2 + sx;
        const camY = head.y - viewH / 2 + sy;
        drawArenaGridAndBorders(ctx, config.mapId, infArenaW, infArenaH, camX, camY, viewW, viewH, 60, quality);
        particles.drawAmbient(ctx, config.mapId, viewW, viewH, nowSec, quality);

        ctx.save();
        ctx.translate(-camX, -camY);
        drawObstacles(ctx, infObstacles, config.mapId, nowSec, quality);
        for (const f of infFoods) {
          if (f.x < camX - 40 || f.x > camX + viewW + 40 || f.y < camY - 40 || f.y > camY + viewH + 40) continue;
          drawFoodItem(ctx, f, profile.selectedFoodSkin, nowSec, quality);
        }
        const infSnake: SnakeState = {
          id: profile.playerId,
          playerId: profile.playerId,
          name: profile.username,
          team: 'none',
          isBot: false,
          alive: !gameOver,
          spectating: false,
          score,
          kills: 0,
          length: infSegments.length,
          angle: infAngle,
          targetAngle: steerRef.current.targetAngle,
          speed: 220,
          boosting: steerRef.current.boosting,
          segments: infSegments,
          customization: {
            skinId: profile.selectedSkin,
            trailId: profile.selectedTrail,
            foodSkinId: profile.selectedFoodSkin,
            customPrimaryColor: profile.customPrimaryColor,
            customSecondaryColor: profile.customSecondaryColor,
          },
          activePowerUps: activeBuffs,
          shieldCharges,
          invisibleUntil,
          invulnerableUntil: 0,
          slowedUntil: 0,
          boostCooldownUntil: 0,
          spawnTime: startMs,
        };
        drawSnake(ctx, infSnake, true, nowMs, 13, quality);
        particles.drawWorldParticles(ctx, quality);
        ctx.restore();

        drawMinimap(ctx, viewW, viewH, infArenaW, infArenaH, [infSnake], profile.playerId);
      }

      animId = requestAnimationFrame(frame);
    };

    animId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [config, profile, onSubmitResult]);

  return (
    <div
      style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touchStartRef.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchMove={(e) => {
        if (!touchStartRef.current) return;
        const t = e.touches[0];
        const dx = t.clientX - touchStartRef.current.x;
        const dy = t.clientY - touchStartRef.current.y;
        if (config.mode === 'infinite') {
          if (Math.hypot(dx, dy) > 10) {
            steerRef.current.targetAngle = Math.atan2(dy, dx);
          }
        } else if (Math.abs(dx) > 24 || Math.abs(dy) > 24) {
          if (Math.abs(dx) > Math.abs(dy)) {
            pushClassicDirection(dx > 0 ? 1 : -1, 0);
          } else {
            pushClassicDirection(0, dy > 0 ? 1 : -1);
          }
          touchStartRef.current = { x: t.clientX, y: t.clientY };
        }
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block' }} />

      {/* Top Arcade HUD */}
      <div
        style={{
          position: 'absolute',
          top: 10,
          left: 10,
          right: 10,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          pointerEvents: 'none',
        }}
      >
        <div className="glass-panel" style={{ padding: '8px 14px', borderRadius: 14, display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 11, color: '#94a3b8', letterSpacing: 1 }}>SCORE</div>
            <div className="font-display" style={{ fontSize: 22, fontWeight: 800, color: '#00f5d4' }}>{hud.score}</div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: '#94a3b8', letterSpacing: 1 }}>LENGTH</div>
            <div className="font-display" style={{ fontSize: 20, fontWeight: 700 }}>{hud.length}</div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: '#94a3b8', letterSpacing: 1 }}>APPLES</div>
            <div className="font-display" style={{ fontSize: 20, fontWeight: 700, color: '#fee440' }}>{hud.apples}</div>
          </div>
          {config.challenge?.timeLimitSec ? (
            <div>
              <div style={{ fontSize: 11, color: '#94a3b8', letterSpacing: 1 }}>TIMER</div>
              <div className="font-display" style={{ fontSize: 20, fontWeight: 800, color: hud.timeLeft <= 10 ? '#f72585' : '#fff' }}>
                {hud.timeLeft}s
              </div>
            </div>
          ) : (
            <div>
              <div style={{ fontSize: 11, color: '#94a3b8', letterSpacing: 1 }}>SPEED</div>
              <div className="font-display" style={{ fontSize: 18, fontWeight: 700, color: '#38bdf8' }}>Lv.{hud.speedLevel}</div>
            </div>
          )}
        </div>

        {/* Active Power-Up Badges & Pause */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', pointerEvents: 'auto' }}>
          {hud.activeBuffs.map((b) => (
            <div
              key={b.type}
              className="glass-panel"
              style={{ padding: '6px 12px', borderRadius: 10, fontSize: 12, fontWeight: 700, color: '#00f5d4' }}
            >
              {b.type.toUpperCase()}
            </div>
          ))}
          <button
            className="btn-secondary"
            onClick={() => {
              soundEngine.playUiClick();
              setPaused((p) => !p);
            }}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            className="btn-secondary"
            onClick={() => {
              soundEngine.playUiClick();
              onExit();
            }}
          >
            Exit
          </button>
        </div>
      </div>

      {/* Challenge Banner */}
      {config.challenge && (
        <div
          className="glass-panel"
          style={{
            position: 'absolute',
            bottom: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '8px 18px',
            borderRadius: 12,
            fontSize: 13,
            color: '#e2e8f0',
            pointerEvents: 'none',
          }}
        >
          {config.challenge.badgeIcon} <strong>{config.challenge.title}</strong> — {config.challenge.description}
        </div>
      )}

      {/* Mobile Touch Controls */}
      <div
        style={{
          position: 'absolute',
          bottom: 20,
          left: 20,
          display: 'flex',
          gap: 8,
          alignItems: 'center',
        }}
      >
        {(config.mode === 'classic' || config.mode === 'challenge') ? (
          <div style={{ display: 'grid', gridTemplateColumns: '44px 44px 44px', gridTemplateRows: '44px 44px', gap: 4, opacity: 0.78 }}>
            <div />
            <button className="btn-secondary" style={{ padding: 0 }} onClick={() => pushClassicDirection(0, -1)}>▲</button>
            <div />
            <button className="btn-secondary" style={{ padding: 0 }} onClick={() => pushClassicDirection(-1, 0)}>◀</button>
            <button className="btn-secondary" style={{ padding: 0 }} onClick={() => pushClassicDirection(0, 1)}>▼</button>
            <button className="btn-secondary" style={{ padding: 0 }} onClick={() => pushClassicDirection(1, 0)}>▶</button>
          </div>
        ) : (
          <button
            className="btn-pink"
            style={{ opacity: 0.85 }}
            onTouchStart={() => (steerRef.current.boosting = true)}
            onTouchEnd={() => (steerRef.current.boosting = false)}
            onMouseDown={() => (steerRef.current.boosting = true)}
            onMouseUp={() => (steerRef.current.boosting = false)}
          >
            BOOST
          </button>
        )}
      </div>

      {/* Pause Overlay */}
      {paused && !hud.gameOver && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(3, 6, 18, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div className="glass-panel" style={{ padding: 32, borderRadius: 20, width: 340, textAlign: 'center' }}>
            <h2 className="font-display" style={{ marginTop: 0, color: '#00f5d4' }}>GAME PAUSED</h2>
            <p style={{ color: '#94a3b8', fontSize: 14 }}>Use Arrow keys / WASD (or Mouse in Infinite) to steer.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 20 }}>
              <button className="btn-primary" onClick={() => setPaused(false)}>RESUME MATCH</button>
              <button className="btn-secondary" onClick={onExit}>RETURN TO LOBBY</button>
            </div>
          </div>
        </div>
      )}

      {/* Game Over / Challenge Complete Modal */}
      {hud.gameOver && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'rgba(3, 6, 18, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div className="glass-panel" style={{ padding: 34, borderRadius: 22, width: 390, maxWidth: '92vw', textAlign: 'center' }}>
            <div style={{ fontSize: 42 }}>{hud.won ? '🏆' : '💥'}</div>
            <h2 className="font-display" style={{ margin: '8px 0', color: hud.won ? '#fee440' : '#f72585' }}>
              {hud.won ? 'VICTORY!' : 'RUN ENDED'}
            </h2>
            <p style={{ color: '#cbd5e1', fontSize: 14, marginBottom: 20 }}>{hud.reason}</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 22 }}>
              <div className="neon-card" style={{ padding: 12 }}>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>FINAL SCORE</div>
                <div className="font-display" style={{ fontSize: 22, color: '#00f5d4' }}>{hud.score}</div>
              </div>
              <div className="neon-card" style={{ padding: 12 }}>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>MAX LENGTH</div>
                <div className="font-display" style={{ fontSize: 22 }}>{hud.length}</div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button className="btn-primary" onClick={onExit}>BACK TO HUB</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
