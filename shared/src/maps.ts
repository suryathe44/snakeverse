import type { MapId, Obstacle } from './types.js';

export interface MapTheme {
  id: MapId;
  name: string;
  subtitle: string;
  bgPrimary: string;
  bgSecondary: string;
  gridColor: string;
  borderColor: string;
  borderGlow: string;
  accentColor: string;
  obstacleColor: string;
  obstacleGlow: string;
  ambientParticleColor: string;
  ambientStyle: 'none' | 'cyber' | 'embers' | 'snow' | 'spores' | 'stars' | 'sparkles' | 'scanlines';
  unlockLevel: number;
}

export const MAP_THEMES: Record<MapId, MapTheme> = {
  'classic-grid': {
    id: 'classic-grid',
    name: 'Classic Grid',
    subtitle: 'Crisp high-contrast arcade board',
    bgPrimary: '#0f172a',
    bgSecondary: '#16223b',
    gridColor: 'rgba(148, 163, 184, 0.12)',
    borderColor: '#22c55e',
    borderGlow: 'rgba(34, 197, 94, 0.55)',
    accentColor: '#4ade80',
    obstacleColor: '#334155',
    obstacleGlow: 'rgba(74, 222, 128, 0.35)',
    ambientParticleColor: 'rgba(74, 222, 128, 0.25)',
    ambientStyle: 'none',
    unlockLevel: 1,
  },
  'neon-cyber': {
    id: 'neon-cyber',
    name: 'Neon Cyber Arena',
    subtitle: 'Synthwave laser grid & pulse nodes',
    bgPrimary: '#060714',
    bgSecondary: '#0c1029',
    gridColor: 'rgba(0, 245, 212, 0.11)',
    borderColor: '#00f5d4',
    borderGlow: 'rgba(0, 245, 212, 0.75)',
    accentColor: '#f72585',
    obstacleColor: '#1e1b4b',
    obstacleGlow: 'rgba(247, 37, 133, 0.75)',
    ambientParticleColor: 'rgba(0, 245, 212, 0.45)',
    ambientStyle: 'cyber',
    unlockLevel: 1,
  },
  'lava-world': {
    id: 'lava-world',
    name: 'Lava World',
    subtitle: 'Obsidian crust & molten magma fissures',
    bgPrimary: '#160908',
    bgSecondary: '#240f0b',
    gridColor: 'rgba(255, 84, 0, 0.14)',
    borderColor: '#ff5400',
    borderGlow: 'rgba(255, 84, 0, 0.85)',
    accentColor: '#ffbd00',
    obstacleColor: '#3b1510',
    obstacleGlow: 'rgba(255, 109, 0, 0.8)',
    ambientParticleColor: 'rgba(255, 158, 0, 0.6)',
    ambientStyle: 'embers',
    unlockLevel: 1,
  },
  'ice-world': {
    id: 'ice-world',
    name: 'Ice World',
    subtitle: 'Glacier crystals & arctic aurora',
    bgPrimary: '#071726',
    bgSecondary: '#0d253b',
    gridColor: 'rgba(125, 211, 252, 0.14)',
    borderColor: '#38bdf8',
    borderGlow: 'rgba(56, 189, 248, 0.75)',
    accentColor: '#bae6fd',
    obstacleColor: '#164e63',
    obstacleGlow: 'rgba(186, 230, 253, 0.75)',
    ambientParticleColor: 'rgba(224, 242, 254, 0.55)',
    ambientStyle: 'snow',
    unlockLevel: 1,
  },
  'jungle-arena': {
    id: 'jungle-arena',
    name: 'Jungle Arena',
    subtitle: 'Ancient ruins & bioluminescent spores',
    bgPrimary: '#061a14',
    bgSecondary: '#0c2920',
    gridColor: 'rgba(52, 211, 153, 0.12)',
    borderColor: '#10b981',
    borderGlow: 'rgba(16, 185, 129, 0.7)',
    accentColor: '#a3e635',
    obstacleColor: '#1f3a2e',
    obstacleGlow: 'rgba(163, 230, 53, 0.55)',
    ambientParticleColor: 'rgba(163, 230, 53, 0.5)',
    ambientStyle: 'spores',
    unlockLevel: 1,
  },
  'space-arena': {
    id: 'space-arena',
    name: 'Space Arena',
    subtitle: 'Deep cosmos starfield & asteroid belt',
    bgPrimary: '#04040c',
    bgSecondary: '#0d0b21',
    gridColor: 'rgba(168, 85, 247, 0.11)',
    borderColor: '#a855f7',
    borderGlow: 'rgba(168, 85, 247, 0.8)',
    accentColor: '#38bdf8',
    obstacleColor: '#272245',
    obstacleGlow: 'rgba(192, 132, 252, 0.65)',
    ambientParticleColor: 'rgba(226, 232, 240, 0.6)',
    ambientStyle: 'stars',
    unlockLevel: 1,
  },
  'candy-world': {
    id: 'candy-world',
    name: 'Candy World',
    subtitle: 'Neon sugar rush & gumdrop pillars',
    bgPrimary: '#240b24',
    bgSecondary: '#361238',
    gridColor: 'rgba(244, 114, 182, 0.16)',
    borderColor: '#f472b6',
    borderGlow: 'rgba(244, 114, 182, 0.8)',
    accentColor: '#fde047',
    obstacleColor: '#6b215c',
    obstacleGlow: 'rgba(253, 224, 71, 0.65)',
    ambientParticleColor: 'rgba(251, 207, 232, 0.6)',
    ambientStyle: 'sparkles',
    unlockLevel: 1,
  },
  'retro-arcade': {
    id: 'retro-arcade',
    name: 'Retro Arcade',
    subtitle: 'CRT phosphor grid & vector barriers',
    bgPrimary: '#030b04',
    bgSecondary: '#071709',
    gridColor: 'rgba(74, 222, 128, 0.16)',
    borderColor: '#4ade80',
    borderGlow: 'rgba(74, 222, 128, 0.8)',
    accentColor: '#facc15',
    obstacleColor: '#14532d',
    obstacleGlow: 'rgba(74, 222, 128, 0.8)',
    ambientParticleColor: 'rgba(74, 222, 128, 0.35)',
    ambientStyle: 'scanlines',
    unlockLevel: 1,
  },
};

export const MAP_LIST: MapTheme[] = Object.values(MAP_THEMES);

export function generateArenaObstacles(
  mapId: MapId,
  width: number,
  height: number,
): Obstacle[] {
  const cx = width / 2;
  const cy = height / 2;
  const obstacles: Obstacle[] = [];

  const kindMap: Record<MapId, Obstacle['kind']> = {
    'classic-grid': 'pillar',
    'neon-cyber': 'wall',
    'lava-world': 'hazard',
    'ice-world': 'crystal',
    'jungle-arena': 'pillar',
    'space-arena': 'asteroid',
    'candy-world': 'candy',
    'retro-arcade': 'wall',
  };
  const kind = kindMap[mapId];

  // Symmetrical tactical obstacles keeping center spawn & edges navigable
  const offsets = [
    { dx: -0.26, dy: -0.26, w: 90, h: 90 },
    { dx: 0.26, dy: -0.26, w: 90, h: 90 },
    { dx: -0.26, dy: 0.26, w: 90, h: 90 },
    { dx: 0.26, dy: 0.26, w: 90, h: 90 },
  ];

  if (mapId === 'classic-grid') {
    // Classic Grid arena uses 4 sleek corner pillars
    offsets.forEach((o, i) => {
      obstacles.push({
        id: `obs-${i}`,
        x: Math.round(cx + o.dx * width - 35),
        y: Math.round(cy + o.dy * height - 35),
        w: 70,
        h: 70,
        kind,
        pulsePhase: i * 0.8,
      });
    });
    return obstacles;
  }

  offsets.forEach((o, i) => {
    obstacles.push({
      id: `obs-quad-${i}`,
      x: Math.round(cx + o.dx * width - o.w / 2),
      y: Math.round(cy + o.dy * height - o.h / 2),
      w: o.w,
      h: o.h,
      kind,
      pulsePhase: i * 1.1,
    });
  });

  if (mapId === 'neon-cyber' || mapId === 'retro-arcade') {
    obstacles.push(
      {
        id: 'obs-gate-top',
        x: Math.round(cx - 110),
        y: Math.round(cy - height * 0.34),
        w: 220,
        h: 34,
        kind,
        pulsePhase: 0.4,
      },
      {
        id: 'obs-gate-bot',
        x: Math.round(cx - 110),
        y: Math.round(cy + height * 0.34 - 34),
        w: 220,
        h: 34,
        kind,
        pulsePhase: 2.0,
      },
    );
  } else if (mapId === 'lava-world' || mapId === 'space-arena' || mapId === 'ice-world') {
    obstacles.push(
      {
        id: 'obs-east',
        x: Math.round(cx + width * 0.32 - 42),
        y: Math.round(cy - 42),
        w: 84,
        h: 84,
        kind,
        pulsePhase: 0.6,
      },
      {
        id: 'obs-west',
        x: Math.round(cx - width * 0.32 - 42),
        y: Math.round(cy - 42),
        w: 84,
        h: 84,
        kind,
        pulsePhase: 1.9,
      },
    );
  }

  return obstacles;
}
