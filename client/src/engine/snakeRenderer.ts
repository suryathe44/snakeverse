import {
  FOOD_SKINS,
  MAP_THEMES,
  SNAKE_SKINS,
  SNAKE_TRAILS,
  type FoodItem,
  type MapId,
  type Obstacle,
  type SafeZoneState,
  type SnakeState,
  type Vec2,
} from '@snakeverse/shared';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
}

export interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export class ParticleSystem {
  public particles: Particle[] = [];
  public texts: FloatingText[] = [];
  private ambientSeeds: Array<{ x: number; y: number; r: number; speed: number; phase: number }> = [];

  constructor() {
    for (let i = 0; i < 85; i++) {
      this.ambientSeeds.push({
        x: Math.random(),
        y: Math.random(),
        r: 1 + Math.random() * 2.4,
        speed: 0.015 + Math.random() * 0.04,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  public spawnBurst(x: number, y: number, color: string, count = 18, speed = 180): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.9) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        radius: 2 + Math.random() * 4,
        color,
        alpha: 1,
        life: 0.45 + Math.random() * 0.4,
        maxLife: 0.85,
      });
    }
  }

  public spawnTrail(x: number, y: number, trailId: string): void {
    const def = SNAKE_TRAILS.find((t) => t.id === trailId);
    if (!def || def.style === 'none') return;
    let color = def.color;
    if (def.style === 'rainbow') {
      const hue = (Date.now() * 0.25) % 360;
      color = `hsl(${hue}, 95%, 62%)`;
    }
    this.particles.push({
      x: x + (Math.random() - 0.5) * 6,
      y: y + (Math.random() - 0.5) * 6,
      vx: (Math.random() - 0.5) * 28,
      vy: (Math.random() - 0.5) * 28,
      radius: 2 + Math.random() * 3,
      color,
      alpha: 0.85,
      life: 0.32,
      maxLife: 0.32,
    });
  }

  public spawnFloatingText(x: number, y: number, text: string, color = '#fee440'): void {
    this.texts.push({ x, y, text, color, life: 0.95, maxLife: 0.95 });
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.95;
      p.vy *= 0.95;
      p.life -= dt;
      p.alpha = Math.max(0, p.life / p.maxLife);
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.y -= 36 * dt;
      t.life -= dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }
  }

  public drawAmbient(
    ctx: CanvasRenderingContext2D,
    mapId: MapId,
    width: number,
    height: number,
    nowSec: number,
  ): void {
    const theme = MAP_THEMES[mapId];
    if (theme.ambientStyle === 'none') return;

    if (theme.ambientStyle === 'scanlines') {
      ctx.save();
      ctx.fillStyle = 'rgba(74, 222, 128, 0.04)';
      for (let y = 0; y < height; y += 6) {
        ctx.fillRect(0, y, width, 2);
      }
      ctx.restore();
      return;
    }

    ctx.save();
    for (const s of this.ambientSeeds) {
      let px = ((s.x + nowSec * s.speed * 0.25) % 1) * width;
      let py = ((s.y + nowSec * s.speed * (theme.ambientStyle === 'embers' ? -0.8 : 0.6)) % 1) * height;
      if (py < 0) py += height;
      const pulse = 0.45 + 0.55 * Math.sin(nowSec * 2.5 + s.phase);
      ctx.globalAlpha = pulse * 0.55;
      ctx.fillStyle = theme.ambientParticleColor;
      ctx.beginPath();
      ctx.arc(px, py, s.r * (theme.ambientStyle === 'sparkles' ? 1.4 : 1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  public drawWorldParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const t of this.texts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, t.life / t.maxLife);
      ctx.font = '700 15px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = t.color;
      ctx.shadowColor = 'rgba(0,0,0,0.85)';
      ctx.shadowBlur = 6;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }
  }
}

export function drawArenaGridAndBorders(
  ctx: CanvasRenderingContext2D,
  mapId: MapId,
  arenaW: number,
  arenaH: number,
  camX: number,
  camY: number,
  viewW: number,
  viewH: number,
  gridStep = 60,
): void {
  const theme = MAP_THEMES[mapId];
  ctx.fillStyle = theme.bgPrimary;
  ctx.fillRect(0, 0, viewW, viewH);

  ctx.save();
  ctx.translate(-camX, -camY);

  // Arena interior surface
  const grad = ctx.createRadialGradient(arenaW / 2, arenaH / 2, 100, arenaW / 2, arenaH / 2, Math.max(arenaW, arenaH) * 0.65);
  grad.addColorStop(0, theme.bgSecondary);
  grad.addColorStop(1, theme.bgPrimary);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, arenaW, arenaH);

  // Grid lines in visible viewport
  const startX = Math.max(0, Math.floor(camX / gridStep) * gridStep);
  const endX = Math.min(arenaW, camX + viewW + gridStep);
  const startY = Math.max(0, Math.floor(camY / gridStep) * gridStep);
  const endY = Math.min(arenaH, camY + viewH + gridStep);

  ctx.strokeStyle = theme.gridColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = startX; x <= endX; x += gridStep) {
    ctx.moveTo(x, startY);
    ctx.lineTo(x, endY);
  }
  for (let y = startY; y <= endY; y += gridStep) {
    ctx.moveTo(startX, y);
    ctx.lineTo(endX, y);
  }
  ctx.stroke();

  // Glowing outer arena boundary
  ctx.strokeStyle = theme.borderColor;
  ctx.lineWidth = 6;
  ctx.shadowColor = theme.borderGlow;
  ctx.shadowBlur = 18;
  ctx.strokeRect(0, 0, arenaW, arenaH);
  ctx.restore();
}

export function drawObstacles(
  ctx: CanvasRenderingContext2D,
  obstacles: Obstacle[],
  mapId: MapId,
  nowSec: number,
): void {
  const theme = MAP_THEMES[mapId];
  for (const obs of obstacles) {
    const pulse = 0.75 + 0.25 * Math.sin(nowSec * 3 + (obs.pulsePhase || 0));
    ctx.save();
    ctx.fillStyle = theme.obstacleColor;
    ctx.strokeStyle = theme.accentColor;
    ctx.lineWidth = 2;
    ctx.shadowColor = theme.obstacleGlow;
    ctx.shadowBlur = 14 * pulse;

    const r = obs.kind === 'asteroid' || obs.kind === 'candy' ? Math.min(20, obs.w * 0.28) : 10;
    ctx.beginPath();
    ctx.roundRect(obs.x, obs.y, obs.w, obs.h, r);
    ctx.fill();
    ctx.stroke();

    // Inner highlight
    ctx.globalAlpha = 0.24 * pulse;
    ctx.fillStyle = theme.accentColor;
    ctx.beginPath();
    ctx.roundRect(obs.x + 8, obs.y + 8, Math.max(4, obs.w - 16), Math.max(4, obs.h - 16), Math.max(4, r - 4));
    ctx.fill();
    ctx.restore();
  }
}

export function drawSafeZone(
  ctx: CanvasRenderingContext2D,
  safeZone: SafeZoneState,
  arenaW: number,
  arenaH: number,
  nowSec: number,
): void {
  ctx.save();
  // Storm dim outside safe circle using even-odd fill
  ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
  ctx.beginPath();
  ctx.rect(0, 0, arenaW, arenaH);
  ctx.arc(safeZone.centerX, safeZone.centerY, safeZone.currentRadius, 0, Math.PI * 2, true);
  ctx.fill('evenodd');

  // Target next zone dashed preview
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.arc(safeZone.centerX, safeZone.centerY, safeZone.targetRadius, 0, Math.PI * 2);
  ctx.stroke();

  // Active safe ring
  ctx.setLineDash([]);
  ctx.strokeStyle = '#ff3b5c';
  ctx.lineWidth = 5;
  ctx.shadowColor = 'rgba(255, 59, 92, 0.9)';
  ctx.shadowBlur = 16 + Math.sin(nowSec * 6) * 5;
  ctx.beginPath();
  ctx.arc(safeZone.centerX, safeZone.centerY, safeZone.currentRadius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

export function drawFoodItem(
  ctx: CanvasRenderingContext2D,
  food: FoodItem,
  foodSkinId: string,
  nowSec: number,
): void {
  const skin = FOOD_SKINS.find((f) => f.id === foodSkinId) || FOOD_SKINS[0];
  const pulse = 1 + 0.15 * Math.sin(nowSec * 5 + food.x * 0.03);
  const rad = food.radius * pulse;

  ctx.save();
  ctx.translate(food.x, food.y);
  ctx.shadowColor = food.color;
  ctx.shadowBlur = food.kind === 'normal' ? 10 : 18;
  ctx.fillStyle = food.color;

  if (food.powerUp && food.powerUp !== 'golden_apple') {
    // Power-up diamond badge
    ctx.rotate(nowSec * 2.2);
    ctx.beginPath();
    ctx.moveTo(0, -rad * 1.25);
    ctx.lineTo(rad * 1.25, 0);
    ctx.lineTo(0, rad * 1.25);
    ctx.lineTo(-rad * 1.25, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.rotate(-nowSec * 2.2);
    ctx.fillStyle = '#030712';
    ctx.font = 'bold 10px Orbitron, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelMap: Record<string, string> = {
      speed: '⚡',
      slowdown: '❄️',
      shield: '🛡',
      magnet: '🧲',
      invisibility: '👁',
    };
    ctx.fillText(labelMap[food.powerUp] || '★', 0, 1);
    ctx.restore();
    return;
  }

  if (food.kind === 'golden' || skin.shape === 'star') {
    const spikes = 5;
    const outer = rad * 1.2;
    const inner = rad * 0.55;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = (i * Math.PI) / spikes - Math.PI / 2 + nowSec * 0.8;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  } else if (skin.shape === 'apple') {
    ctx.beginPath();
    ctx.arc(0, 1, rad, 0, Math.PI * 2);
    ctx.fill();
    // Stem + leaf
    ctx.strokeStyle = '#854d0e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -rad + 1);
    ctx.lineTo(2, -rad - 4);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.ellipse(4, -rad - 2, 4, 2, -0.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (skin.shape === 'gem') {
    ctx.beginPath();
    ctx.moveTo(0, -rad * 1.15);
    ctx.lineTo(rad, -rad * 0.25);
    ctx.lineTo(rad * 0.65, rad);
    ctx.lineTo(-rad * 0.65, rad);
    ctx.lineTo(-rad, -rad * 0.25);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.arc(-rad * 0.3, -rad * 0.3, rad * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function drawSnake(
  ctx: CanvasRenderingContext2D,
  snake: SnakeState,
  isSelf: boolean,
  nowMs: number,
  headRadius = 13,
): void {
  if (!snake.alive || snake.segments.length === 0) return;

  const skinDef = SNAKE_SKINS.find((s) => s.id === snake.customization.skinId) || SNAKE_SKINS[0];
  let primary = skinDef.pattern === 'custom' && snake.customization.customPrimaryColor
    ? snake.customization.customPrimaryColor
    : skinDef.primaryColor;
  let secondary = skinDef.pattern === 'custom' && snake.customization.customSecondaryColor
    ? snake.customization.customSecondaryColor
    : skinDef.secondaryColor;
  let glow = skinDef.glowColor;

  if (snake.team === 'red') {
    primary = '#ff3366';
    secondary = '#be123c';
    glow = 'rgba(255, 51, 102, 0.8)';
  } else if (snake.team === 'blue') {
    primary = '#00bbf9';
    secondary = '#1d4ed8';
    glow = 'rgba(0, 187, 249, 0.8)';
  }

  const isInvisible = nowMs < snake.invisibleUntil;
  const isInvulnerable = nowMs < snake.invulnerableUntil;

  ctx.save();
  if (isInvisible) {
    ctx.globalAlpha = isSelf ? 0.38 : 0.1;
  } else if (isInvulnerable && Math.floor(nowMs / 90) % 2 === 0) {
    ctx.globalAlpha = 0.62;
  }

  // Draw body from tail to head so head overlaps cleanly
  const total = snake.segments.length;
  for (let i = total - 1; i >= 1; i--) {
    const seg = snake.segments[i];
    const progress = i / total;
    const taper = 1 - progress * 0.42;
    const wave = Math.sin(nowMs * 0.01 - i * 0.45) * (snake.boosting ? 1.5 : 0.6);
    const radius = Math.max(5, headRadius * 0.88 * taper + wave);

    const isEven = i % 2 === 0;
    let fill = isEven ? primary : secondary;
    if (skinDef.pattern === 'galaxy') {
      const hue = (260 + i * 7 + nowMs * 0.04) % 360;
      fill = `hsl(${hue}, 88%, 62%)`;
    }

    ctx.fillStyle = fill;
    if (snake.boosting || i < 4) {
      ctx.shadowColor = glow;
      ctx.shadowBlur = snake.boosting ? 16 : 8;
    } else {
      ctx.shadowBlur = 0;
    }

    if (skinDef.pattern === 'pixel') {
      ctx.fillRect(seg.x - radius, seg.y - radius, radius * 2, radius * 2);
    } else {
      ctx.beginPath();
      ctx.arc(seg.x, seg.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    if (skinDef.pattern === 'cyber' && i % 3 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.arc(seg.x, seg.y, radius * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Head
  const head = snake.segments[0];
  ctx.shadowColor = glow;
  ctx.shadowBlur = snake.boosting ? 22 : 12;
  ctx.fillStyle = primary;
  if (skinDef.pattern === 'pixel') {
    ctx.fillRect(head.x - headRadius, head.y - headRadius, headRadius * 2, headRadius * 2);
  } else {
    ctx.beginPath();
    ctx.arc(head.x, head.y, headRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Animated eyes
  const eyeForward = headRadius * 0.42;
  const eyeSpread = headRadius * 0.52;
  const cos = Math.cos(snake.angle);
  const sin = Math.sin(snake.angle);
  const px = -sin;
  const py = cos;
  const blink = (nowMs % 3800) < 110;
  const eyeRadius = snake.boosting ? headRadius * 0.34 : headRadius * 0.28;

  for (const side of [-1, 1]) {
    const ex = head.x + cos * eyeForward + px * eyeSpread * side;
    const ey = head.y + sin * eyeForward + py * eyeSpread * side;
    if (blink) {
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ex - 3, ey);
      ctx.lineTo(ex + 3, ey);
      ctx.stroke();
    } else {
      ctx.shadowBlur = 0;
      ctx.fillStyle = skinDef.eyeColor;
      ctx.beginPath();
      ctx.arc(ex, ey, eyeRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#020617';
      ctx.beginPath();
      ctx.arc(ex + cos * (eyeRadius * 0.36), ey + sin * (eyeRadius * 0.36), eyeRadius * 0.52, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Shield aura
  if (snake.shieldCharges > 0) {
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 2.6;
    ctx.shadowColor = '#4ade80';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(head.x, head.y, headRadius + 9 + Math.sin(nowMs * 0.01) * 2, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Nameplate
  if (!isInvisible || isSelf) {
    ctx.shadowBlur = 4;
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.font = '600 12px Space Grotesk, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = isSelf ? '#00f5d4' : '#f8fafc';
    ctx.fillText(`${snake.name} (${snake.score})`, head.x, head.y - headRadius - 12);
  }

  ctx.restore();
}

export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  arenaW: number,
  arenaH: number,
  snakes: SnakeState[],
  selfId: string,
  safeZone?: SafeZoneState,
): void {
  const size = viewW < 640 ? 96 : 132;
  const pad = 16;
  const x0 = viewW - size - pad;
  const y0 = viewH - size - pad;

  ctx.save();
  ctx.fillStyle = 'rgba(6, 10, 24, 0.78)';
  ctx.strokeStyle = 'rgba(0, 245, 212, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x0, y0, size, size, 10);
  ctx.fill();
  ctx.stroke();

  if (safeZone) {
    const zx = x0 + (safeZone.centerX / arenaW) * size;
    const zy = y0 + (safeZone.centerY / arenaH) * size;
    const zr = (safeZone.currentRadius / arenaW) * size;
    ctx.strokeStyle = 'rgba(255, 59, 92, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(zx, zy, Math.max(2, zr), 0, Math.PI * 2);
    ctx.stroke();
  }

  for (const s of snakes) {
    if (!s.alive || s.segments.length === 0) continue;
    const sx = x0 + (s.segments[0].x / arenaW) * size;
    const sy = y0 + (s.segments[0].y / arenaH) * size;
    const isSelf = s.playerId === selfId;
    ctx.fillStyle = isSelf
      ? '#00f5d4'
      : s.team === 'red'
        ? '#ff3366'
        : s.team === 'blue'
          ? '#00bbf9'
          : '#f8fafc';
    ctx.beginPath();
    ctx.arc(sx, sy, isSelf ? 3.5 : 2.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function interpolateSnakeSegments(prev: Vec2[], next: Vec2[], t: number): Vec2[] {
  const len = Math.min(prev.length, next.length);
  const out: Vec2[] = [];
  for (let i = 0; i < len; i++) {
    out.push({
      x: prev[i].x + (next[i].x - prev[i].x) * t,
      y: prev[i].y + (next[i].y - prev[i].y) * t,
    });
  }
  for (let i = len; i < next.length; i++) {
    out.push(next[i]);
  }
  return out;
}
