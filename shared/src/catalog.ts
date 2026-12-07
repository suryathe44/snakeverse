import type { MapId } from './types.js';

export interface SkinDefinition {
  id: string;
  name: string;
  description: string;
  primaryColor: string;
  secondaryColor: string;
  glowColor: string;
  eyeColor: string;
  pattern: 'solid' | 'striped' | 'cyber' | 'scales' | 'galaxy' | 'pixel' | 'custom';
  unlockLevel: number;
  cost: number;
}

export interface TrailDefinition {
  id: string;
  name: string;
  description: string;
  color: string;
  style: 'none' | 'spark' | 'neon' | 'frost' | 'ember' | 'star' | 'rainbow';
  unlockLevel: number;
  cost: number;
}

export interface FoodSkinDefinition {
  id: string;
  name: string;
  description: string;
  shape: 'orb' | 'apple' | 'gem' | 'star' | 'candy' | 'pixel';
  primaryColor: string;
  glowColor: string;
  unlockLevel: number;
  cost: number;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  xpReward: number;
  coinReward: number;
  icon: string;
}

export interface MissionDefinition {
  id: string;
  title: string;
  description: string;
  metric: 'gamesPlayed' | 'totalKills' | 'totalFoodEaten' | 'wins' | 'bestClassicScore';
  target: number;
  xpReward: number;
  coinReward: number;
}

export const SNAKE_SKINS: SkinDefinition[] = [
  {
    id: 'cyber-neon',
    name: 'Cyber Neon',
    description: 'Hyper-cyan energy conduits with magenta core pulses.',
    primaryColor: '#00f5d4',
    secondaryColor: '#00bbf9',
    glowColor: 'rgba(0, 245, 212, 0.75)',
    eyeColor: '#ffffff',
    pattern: 'cyber',
    unlockLevel: 1,
    cost: 0,
  },
  {
    id: 'emerald-viper',
    name: 'Emerald Viper',
    description: 'Classic arcade heritage scales with luminous venom trim.',
    primaryColor: '#22c55e',
    secondaryColor: '#15803d',
    glowColor: 'rgba(34, 197, 94, 0.65)',
    eyeColor: '#fef08a',
    pattern: 'scales',
    unlockLevel: 1,
    cost: 0,
  },
  {
    id: 'magma-dragon',
    name: 'Magma Dragon',
    description: 'Molten volcanic armor forged in Lava World.',
    primaryColor: '#ff5400',
    secondaryColor: '#ffbd00',
    glowColor: 'rgba(255, 84, 0, 0.8)',
    eyeColor: '#fff3b0',
    pattern: 'striped',
    unlockLevel: 1,
    cost: 120,
  },
  {
    id: 'frost-serpent',
    name: 'Frost Serpent',
    description: 'Crystalline glacier armor radiating cryo-mist.',
    primaryColor: '#7dd3fc',
    secondaryColor: '#38bdf8',
    glowColor: 'rgba(125, 211, 252, 0.75)',
    eyeColor: '#ffffff',
    pattern: 'scales',
    unlockLevel: 2,
    cost: 150,
  },
  {
    id: 'candy-twist',
    name: 'Candy Twist',
    description: 'Sugar-rush cotton candy stripes with neon pop.',
    primaryColor: '#ff70a6',
    secondaryColor: '#ff9770',
    glowColor: 'rgba(255, 112, 166, 0.7)',
    eyeColor: '#ffffff',
    pattern: 'striped',
    unlockLevel: 2,
    cost: 180,
  },
  {
    id: 'retro-pixel',
    name: 'Retro Vector',
    description: '1982 phosphor CRT beam segments.',
    primaryColor: '#4ade80',
    secondaryColor: '#166534',
    glowColor: 'rgba(74, 222, 128, 0.7)',
    eyeColor: '#dcfce7',
    pattern: 'pixel',
    unlockLevel: 3,
    cost: 220,
  },
  {
    id: 'galaxy-wyrm',
    name: 'Galaxy Wyrm',
    description: 'Starlight nebula body with cosmic shimmer.',
    primaryColor: '#a855f7',
    secondaryColor: '#ec4899',
    glowColor: 'rgba(168, 85, 247, 0.8)',
    eyeColor: '#fef08a',
    pattern: 'galaxy',
    unlockLevel: 4,
    cost: 300,
  },
  {
    id: 'golden-sovereign',
    name: 'Golden Sovereign',
    description: 'Apex champion plating with radiant aura.',
    primaryColor: '#facc15',
    secondaryColor: '#f97316',
    glowColor: 'rgba(250, 204, 21, 0.85)',
    eyeColor: '#ffffff',
    pattern: 'cyber',
    unlockLevel: 5,
    cost: 450,
  },
  {
    id: 'custom-chroma',
    name: 'Custom Chroma',
    description: 'Design your own dual-tone custom snake palette.',
    primaryColor: '#00f5d4',
    secondaryColor: '#f72585',
    glowColor: 'rgba(247, 37, 133, 0.7)',
    eyeColor: '#ffffff',
    pattern: 'custom',
    unlockLevel: 1,
    cost: 0,
  },
];

export const SNAKE_TRAILS: TrailDefinition[] = [
  {
    id: 'none',
    name: 'Clean Slipstream',
    description: 'Pure minimal tail wake.',
    color: '#ffffff',
    style: 'none',
    unlockLevel: 1,
    cost: 0,
  },
  {
    id: 'neon-pulse',
    name: 'Neon Pulse',
    description: 'Electric cyan thruster rings.',
    color: '#00f5d4',
    style: 'neon',
    unlockLevel: 1,
    cost: 0,
  },
  {
    id: 'ember-sparks',
    name: 'Ember Sparks',
    description: 'Volcanic cinders trailing your boost.',
    color: '#fb923c',
    style: 'ember',
    unlockLevel: 2,
    cost: 120,
  },
  {
    id: 'frost-dust',
    name: 'Cryo Dust',
    description: 'Shimmering ice crystals in your wake.',
    color: '#7dd3fc',
    style: 'frost',
    unlockLevel: 2,
    cost: 150,
  },
  {
    id: 'starlight',
    name: 'Starlight Wake',
    description: 'Cosmic stardust particles.',
    color: '#c084fc',
    style: 'star',
    unlockLevel: 3,
    cost: 240,
  },
  {
    id: 'prism-rainbow',
    name: 'Prism Stream',
    description: 'Full-spectrum chromatic ribbon.',
    color: '#f472b6',
    style: 'rainbow',
    unlockLevel: 4,
    cost: 350,
  },
];

export const FOOD_SKINS: FoodSkinDefinition[] = [
  {
    id: 'energy-orb',
    name: 'Energy Orbs',
    description: 'Glowing plasma nutrients.',
    shape: 'orb',
    primaryColor: '#ff4d6d',
    glowColor: 'rgba(255, 77, 109, 0.8)',
    unlockLevel: 1,
    cost: 0,
  },
  {
    id: 'arcade-apple',
    name: 'Arcade Apples',
    description: 'Crisp classic shiny apples.',
    shape: 'apple',
    primaryColor: '#ef4444',
    glowColor: 'rgba(239, 68, 68, 0.75)',
    unlockLevel: 1,
    cost: 0,
  },
  {
    id: 'prism-gems',
    name: 'Prism Gems',
    description: 'Faceted cyber crystals.',
    shape: 'gem',
    primaryColor: '#38bdf8',
    glowColor: 'rgba(56, 189, 248, 0.8)',
    unlockLevel: 2,
    cost: 140,
  },
  {
    id: 'star-bits',
    name: 'Star Bits',
    description: 'Radiant cosmic stars.',
    shape: 'star',
    primaryColor: '#facc15',
    glowColor: 'rgba(250, 204, 21, 0.85)',
    unlockLevel: 3,
    cost: 200,
  },
  {
    id: 'sugar-drops',
    name: 'Sugar Drops',
    description: 'Swirled pastel bonbons.',
    shape: 'candy',
    primaryColor: '#f472b6',
    glowColor: 'rgba(244, 114, 182, 0.8)',
    unlockLevel: 3,
    cost: 220,
  },
];

export const ACHIEVEMENTS: AchievementDefinition[] = [
  {
    id: 'first_bite',
    title: 'First Bite',
    description: 'Complete your first match in any mode.',
    xpReward: 100,
    coinReward: 50,
    icon: '🍎',
  },
  {
    id: 'hunter_5',
    title: 'Apex Striker',
    description: 'Reach 5 total eliminations in multiplayer.',
    xpReward: 200,
    coinReward: 100,
    icon: '⚡',
  },
  {
    id: 'classic_500',
    title: 'Grid Master',
    description: 'Score 500+ points in Classic Snake.',
    xpReward: 220,
    coinReward: 120,
    icon: '🏆',
  },
  {
    id: 'survivor_royale',
    title: 'Last Serpent Standing',
    description: 'Win a Battle Royale or Arena match.',
    xpReward: 350,
    coinReward: 200,
    icon: '👑',
  },
  {
    id: 'feast_250',
    title: 'Cosmic Devourer',
    description: 'Eat 250 total food orbs across matches.',
    xpReward: 250,
    coinReward: 140,
    icon: '🌟',
  },
  {
    id: 'infinite_1000',
    title: 'Endless Legend',
    description: 'Reach 1,000+ points in Infinite Snake.',
    xpReward: 300,
    coinReward: 180,
    icon: '♾️',
  },
];

export const MISSIONS: MissionDefinition[] = [
  {
    id: 'mission_play_3',
    title: 'Warmup Circuit',
    description: 'Play 3 matches in any mode.',
    metric: 'gamesPlayed',
    target: 3,
    xpReward: 150,
    coinReward: 80,
  },
  {
    id: 'mission_eat_100',
    title: 'Energy Harvester',
    description: 'Collect 100 food orbs.',
    metric: 'totalFoodEaten',
    target: 100,
    xpReward: 200,
    coinReward: 100,
  },
  {
    id: 'mission_kills_10',
    title: 'Arena Enforcer',
    description: 'Eliminate 10 rival snakes in multiplayer.',
    metric: 'totalKills',
    target: 10,
    xpReward: 300,
    coinReward: 160,
  },
  {
    id: 'mission_win_3',
    title: 'Triple Crown',
    description: 'Win 3 matches across any competitive mode.',
    metric: 'wins',
    target: 3,
    xpReward: 400,
    coinReward: 220,
  },
];

export const INITIAL_UNLOCKED_MAPS: MapId[] = [
  'classic-grid',
  'neon-cyber',
  'lava-world',
  'ice-world',
  'jungle-arena',
  'space-arena',
  'candy-world',
  'retro-arcade',
];

export function xpRequiredForLevel(level: number): number {
  return Math.floor(200 + (level - 1) * 140 + Math.pow(level - 1, 1.35) * 40);
}
