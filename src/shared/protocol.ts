export type CharacterSkin =
  | 'glam'
  | 'thunder'
  | 'princess'
  | 'champ'
  | 'rocket'
  | 'queen'
  | 'striker'
  | 'chill'
  | 'chef'
  | 'diva';

export type MapTier = 1 | 2 | 3;

export interface SkinOption {
  id: CharacterSkin;
  label: string;
  tagline: string;
  shirtColor: string;
  accentColor: string;
  hairColor: string;
  skinTone: string;
}

export const SKIN_OPTIONS: SkinOption[] = [
  {
    id: 'glam',
    label: 'Glam Star',
    tagline: 'Jet-Black Chic',
    shirtColor: '#D6B89C',
    accentColor: '#111827',
    hairColor: '#0F172A',
    skinTone: '#E5A97C',
  },
  {
    id: 'thunder',
    label: 'Thunder Mate',
    tagline: 'Cape & Hammer',
    shirtColor: '#B91C1C',
    accentColor: '#FACC15',
    hairColor: '#EAB308',
    skinTone: '#FDBA74',
  },
  {
    id: 'princess',
    label: 'Pop Princess',
    tagline: 'Sparkle Stage',
    shirtColor: '#EC4899',
    accentColor: '#FDE047',
    hairColor: '#FDE047',
    skinTone: '#FED7AA',
  },
  {
    id: 'champ',
    label: 'Muscle Champ',
    tagline: 'Gold Chain',
    shirtColor: '#1E293B',
    accentColor: '#F59E0B',
    hairColor: '#1E293B',
    skinTone: '#C68642',
  },
  {
    id: 'rocket',
    label: 'Rocket Tycoon',
    tagline: 'Orbit Jacket',
    shirtColor: '#0F172A',
    accentColor: '#38BDF8',
    hairColor: '#334155',
    skinTone: '#FED7AA',
  },
  {
    id: 'queen',
    label: 'Stage Queen',
    tagline: 'Golden Crown',
    shirtColor: '#F59E0B',
    accentColor: '#FEF08A',
    hairColor: '#D97706',
    skinTone: '#B87333',
  },
  {
    id: 'striker',
    label: 'Striker Seven',
    tagline: 'Goal Kit #7',
    shirtColor: '#DC2626',
    accentColor: '#16A34A',
    hairColor: '#0F172A',
    skinTone: '#E5A97C',
  },
  {
    id: 'chill',
    label: 'Chill Legend',
    tagline: 'Retro Shades',
    shirtColor: '#2563EB',
    accentColor: '#FACC15',
    hairColor: '#0F172A',
    skinTone: '#8D5524',
  },
  {
    id: 'chef',
    label: 'Chef Fury',
    tagline: 'Kitchen Boss',
    shirtColor: '#F8FAFC',
    accentColor: '#EF4444',
    hairColor: '#FACC15',
    skinTone: '#FDBA74',
  },
  {
    id: 'diva',
    label: 'Neon Diva',
    tagline: 'Cyber Visor',
    shirtColor: '#8B5CF6',
    accentColor: '#22D3EE',
    hairColor: '#FEF9C3',
    skinTone: '#FED7AA',
  },
];

export const WORLD = {
  WATER_Y: -7.5,
  GRAVITY: 32,
  MOVE_SPEED: 15.2,
  CHARGE_MOVE_MULT: 0.65,
  JUMP_VELOCITY: 14.2,
  BASE_RADIUS: 0.95,
  CHARGE_RATE: 82,
  OVERCHARGE_LIMIT: 1.35,
  BASE_BLAST_RANGE: 13.0,
  RESPAWN_TIME: 2.0,
} as const;

export const RING_RADII = {
  HUB: 19,
  RING2_INNER: 36,
  RING2_OUTER: 48,
  RING3_INNER: 62,
  RING3_OUTER: 74,
} as const;

export function computeMapTier(humanCount: number): MapTier {
  if (humanCount >= 4) return 3;
  if (humanCount >= 2) return 2;
  return 1;
}

export interface ElevatedDeck {
  id: string;
  tier: MapTier;
  x1: number;
  x2: number;
  z1: number;
  z2: number;
  y: number;
}

export const ELEVATED_DECKS: ElevatedDeck[] = [
  { id: 'hub-stage', tier: 1, x1: -7, x2: 7, z1: -7, z2: 7, y: 1.1 },
  { id: 'opera-terrace', tier: 1, x1: 38, x2: 58, z1: -18, z2: -7, y: 1.6 },
  { id: 'city-podium', tier: 1, x1: -10, x2: 10, z1: 48, z2: 60, y: 1.3 },
  { id: 'north-overlook', tier: 2, x1: -9, x2: 9, z1: -47, z2: -37, y: 1.5 },
];

export function isOnMainConnectedFloor(x: number, z: number, tier: MapTier): boolean {
  const r = Math.hypot(x, z);

  // 1. Central Circular Harbour Hub
  if (r <= RING_RADII.HUB) return true;

  // 2. West Spoke: Sydney Harbour Bridge & West Island
  if (x >= -46 && x <= -14 && Math.abs(z) <= 10.5) return true;
  if (Math.hypot(x + 46, z) <= 13) return true;

  // 3. East Spoke: Circular Quay Promenade & Opera House Museum Island
  if (x >= 14 && x <= 46 && Math.abs(z) <= 9) return true;
  const operaR = tier >= 2 ? 19 : 15;
  if (Math.hypot(x - 48, z + 2) <= operaR) return true;

  // 4. South Spoke: Bridge to Sydney City & City CBD Plaza
  if (z >= 14 && z <= 48 && Math.abs(x) <= 9.5) return true;
  const cityR = tier >= 2 ? 20 : 14;
  if (Math.hypot(x, z - 50) <= cityR) return true;

  // 5. Ring 2 (Unlocks at 2+ players): Middle Circular Harbour Ring + North Bridge
  if (tier >= 2) {
    if (r >= RING_RADII.RING2_INNER && r <= RING_RADII.RING2_OUTER) return true;
    if (z >= -44 && z <= -14 && Math.abs(x) <= 8.5) return true;
  }

  // 6. Ring 3 (Unlocks at 4+ players): Outer Circular Harbour Loop + 4 Outer Spoke Bridges
  if (tier >= 3) {
    if (r >= RING_RADII.RING3_INNER && r <= RING_RADII.RING3_OUTER) return true;
    // Cardinal spoke bridges connecting Ring 2 <-> Ring 3
    if (Math.abs(x) <= 8 && Math.abs(z) >= 44 && Math.abs(z) <= 66) return true;
    if (Math.abs(z) <= 8 && Math.abs(x) >= 44 && Math.abs(x) <= 66) return true;
  }

  return false;
}

export function getOperaRampHeight(x: number, z: number): number | null {
  if (x >= 38 && x <= 58 && z >= -7 && z <= -2) {
    const t = (-2 - z) / 5;
    return Math.max(0, Math.min(1.6, t * 1.6));
  }
  return null;
}

export function getZoneName(x: number, z: number): string {
  const r = Math.hypot(x, z);
  if (r >= 58) return 'Outer Harbour Ring';
  if (x <= -16 && Math.abs(z) <= 18) return 'Harbour Bridge';
  if (x >= 30 && z <= 18) return 'Opera House Museum';
  if (z >= 26 && Math.abs(x) <= 24) return 'Sydney City CBD';
  if (r >= 34) return 'Harbour Ring Loop';
  if (r <= 20) return 'Central Harbour Hub';
  return 'Harbour Bridgeway';
}

export function computeScaleFromScore(score: number): number {
  return Math.min(2.65, 1.0 + Math.max(0, score) / 420);
}

export interface PlayerNetState {
  id: string;
  name: string;
  skin: CharacterSkin;
  isNpc: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  scale: number;
  grounded: boolean;
  charging: boolean;
  pressure: number;
  overchargeTimer: number;
  stunTimer: number;
  noseHoldTimer: number;
  alive: boolean;
  respawnTimer: number;
  score: number;
  knockouts: number;
  splashes: number;
  lastHitByName: string | null;
}

export interface FartBlastEvent {
  id: string;
  playerId: string;
  playerName: string;
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  power: number;
  casterScale: number;
  overcharged: boolean;
  hitCount: number;
  comicWord: string;
}

export interface SplashEvent {
  id: string;
  victimId: string;
  victimName: string;
  victimIsNpc: boolean;
  attackerId: string | null;
  attackerName: string | null;
  x: number;
  y: number;
  z: number;
}

export interface RoomSnapshot {
  roomCode: string;
  serverTime: number;
  humanCount: number;
  mapTier: MapTier;
  players: PlayerNetState[];
}

export interface InputPayload {
  moveX: number;
  moveZ: number;
  jump: boolean;
  charge: boolean;
  spin180?: boolean;
}

export type ClientToServerMessage =
  | {
      type: 'join';
      roomCode: string;
      name: string;
      skin: CharacterSkin;
    }
  | {
      type: 'input';
      input: InputPayload;
    }
  | {
      type: 'emote';
      text: string;
    };

export type ServerToClientMessage =
  | {
      type: 'welcome';
      playerId: string;
      roomCode: string;
      snapshot: RoomSnapshot;
    }
  | {
      type: 'snapshot';
      snapshot: RoomSnapshot;
    }
  | {
      type: 'blast';
      event: FartBlastEvent;
    }
  | {
      type: 'splash';
      event: SplashEvent;
    }
  | {
      type: 'emote';
      playerId: string;
      text: string;
    }
  | {
      type: 'error';
      message: string;
    };
