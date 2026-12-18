import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ELEVATED_DECKS,
  SKIN_OPTIONS,
  WORLD,
  computeMapTier,
  computeScaleFromScore,
  getOperaRampHeight,
  isOnMainConnectedFloor,
  type CharacterSkin,
  type ClientToServerMessage,
  type FartBlastEvent,
  type InputPayload,
  type MapTier,
  type PlayerNetState,
  type RoomSnapshot,
  type ServerToClientMessage,
  type SplashEvent,
} from './src/shared/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const TICK_RATE = 60;
const DT = 1 / TICK_RATE;
const BROADCAST_EVERY_N_TICKS = 2; // 30Hz snapshots

const COMIC_WORDS_SMALL = ['PFFT!', 'TOOT!', 'SQUEAK!', 'POOT!'];
const COMIC_WORDS_MED = ['BRAAAP!', 'FRRRRT!', 'BLAAART!', 'PHWOOOF!'];
const COMIC_WORDS_MEGA = ['KABRAAAP!!', 'MEGA TOOT!!', 'HARBOUR BLAST!!', 'GALE FORCE!!'];

const NPC_TEMPLATES: Array<{
  name: string;
  skin: CharacterSkin;
  homeX: number;
  homeZ: number;
  tier: MapTier;
}> = [
  { name: 'Harbour Jogger', skin: 'thunder', homeX: -32, homeZ: 3, tier: 1 },
  { name: 'Museum Guide', skin: 'glam', homeX: 46, homeZ: 2, tier: 1 },
  { name: 'City Commuter', skin: 'rocket', homeX: 0, homeZ: 42, tier: 1 },
  { name: 'Hub Sightseer', skin: 'princess', homeX: 5, homeZ: -6, tier: 1 },
  { name: 'Quay Chef', skin: 'chef', homeX: 28, homeZ: 0, tier: 1 },
  { name: 'Bridge Stroller', skin: 'chill', homeX: -22, homeZ: -4, tier: 1 },
  { name: 'CBD Striker', skin: 'striker', homeX: -4, homeZ: 50, tier: 1 },
  { name: 'Plaza Champ', skin: 'champ', homeX: -8, homeZ: 8, tier: 1 },
  { name: 'Opera Diva', skin: 'diva', homeX: 50, homeZ: -12, tier: 1 },
  { name: 'Stage Usher', skin: 'queen', homeX: 42, homeZ: 8, tier: 1 },
  { name: 'North Lookout', skin: 'thunder', homeX: 0, homeZ: -41, tier: 2 },
  { name: 'Ring Cyclist', skin: 'striker', homeX: 31, homeZ: 29, tier: 2 },
  { name: 'Outer Pier Mate', skin: 'chill', homeX: 0, homeZ: 68, tier: 3 },
  { name: 'Outer Bay Runner', skin: 'princess', homeX: -66, homeZ: 0, tier: 3 },
];

interface InternalPlayer extends PlayerNetState {
  input: InputPayload;
  prevJump: boolean;
  prevSpin: boolean;
  lastHitById: string | null;
  lastHitAt: number;
  npcAiTimer: number;
  npcDirX: number;
  npcDirZ: number;
  npcJumpCooldown: number;
  npcMinTier: MapTier;
  ws?: WebSocket;
}

interface GameRoom {
  code: string;
  players: Map<string, InternalPlayer>;
  tickCount: number;
  mapTier: MapTier;
  interval: NodeJS.Timeout | null;
}

const rooms = new Map<string, GameRoom>();

function sanitizeRoomCode(raw: string): string {
  const cleaned = String(raw || 'SYDNEY')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
  return cleaned || 'SYDNEY';
}

function sanitizeName(raw: string): string {
  const cleaned = String(raw || 'Harbour Mate')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 18);
  return cleaned || 'Harbour Mate';
}

function sanitizeSkin(raw: string): CharacterSkin {
  const valid = SKIN_OPTIONS.some((s) => s.id === raw);
  return valid ? (raw as CharacterSkin) : 'thunder';
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function spawnPos(tier: MapTier): { x: number; z: number } {
  const roll = Math.random();
  if (roll < 0.32) {
    // Central Circular Harbour Hub
    const a = Math.random() * Math.PI * 2;
    const d = Math.random() * 14;
    return { x: Math.cos(a) * d, z: Math.sin(a) * d };
  }
  if (roll < 0.56) {
    // West Harbour Bridge & Island
    return { x: -46 + Math.random() * 24, z: (Math.random() - 0.5) * 14 };
  }
  if (roll < 0.78) {
    // East Opera House Museum
    return { x: 40 + Math.random() * 16, z: -2 + (Math.random() - 0.5) * 18 };
  }
  if (tier >= 3 && roll > 0.9) {
    // Outer Circular Loop
    const a = Math.random() * Math.PI * 2;
    return { x: Math.cos(a) * 68, z: Math.sin(a) * 68 };
  }
  // South Bridge -> Sydney City CBD
  return { x: (Math.random() - 0.5) * 16, z: 42 + Math.random() * 16 };
}

function createNpc(index: number): InternalPlayer {
  const tpl = NPC_TEMPLATES[index % NPC_TEMPLATES.length];
  const angle = Math.random() * Math.PI * 2;
  return {
    id: `npc-${index}-${Math.random().toString(36).slice(2, 6)}`,
    name: tpl.name,
    skin: tpl.skin,
    isNpc: true,
    x: tpl.homeX,
    y: 5 + Math.random() * 3,
    z: tpl.homeZ,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: angle,
    scale: 1.0,
    grounded: false,
    charging: false,
    pressure: 0,
    overchargeTimer: 0,
    stunTimer: 0,
    noseHoldTimer: 0,
    alive: true,
    respawnTimer: 0,
    score: 0,
    knockouts: 0,
    splashes: 0,
    lastHitByName: null,
    lastHitById: null,
    lastHitAt: 0,
    npcAiTimer: 0.4 + Math.random() * 1.5,
    npcDirX: Math.sin(angle),
    npcDirZ: Math.cos(angle),
    npcJumpCooldown: 1.5 + Math.random() * 3,
    npcMinTier: tpl.tier,
    input: { moveX: 0, moveZ: 0, jump: false, charge: false, spin180: false },
    prevJump: false,
    prevSpin: false,
  };
}

function syncRoomTierAndNpcs(room: GameRoom): void {
  let humans = 0;
  for (const p of room.players.values()) {
    if (!p.isNpc) humans++;
  }
  const nextTier = computeMapTier(humans);
  room.mapTier = nextTier;

  // Ensure NPCs matching active tiers exist, and remove higher-tier NPCs if room shrinks
  for (const [id, p] of room.players.entries()) {
    if (p.isNpc && p.npcMinTier > nextTier) {
      room.players.delete(id);
    }
  }

  for (let i = 0; i < NPC_TEMPLATES.length; i++) {
    const tpl = NPC_TEMPLATES[i];
    if (tpl.tier <= nextTier) {
      const exists = Array.from(room.players.values()).some(
        (p) => p.isNpc && p.name === tpl.name
      );
      if (!exists) {
        const npc = createNpc(i);
        room.players.set(npc.id, npc);
      }
    }
  }
}

function getOrCreateRoom(rawCode: string): GameRoom {
  const code = sanitizeRoomCode(rawCode);
  const existing = rooms.get(code);
  if (existing) return existing;

  const room: GameRoom = {
    code,
    players: new Map(),
    tickCount: 0,
    mapTier: 1,
    interval: null,
  };

  syncRoomTierAndNpcs(room);
  room.interval = setInterval(() => stepRoom(room), 1000 / TICK_RATE);
  rooms.set(code, room);
  return room;
}

function broadcastToRoom(room: GameRoom, msg: ServerToClientMessage): void {
  const encoded = JSON.stringify(msg);
  for (const player of room.players.values()) {
    if (!player.isNpc && player.ws && player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(encoded);
    }
  }
}

function toNetPlayer(p: InternalPlayer): PlayerNetState {
  return {
    id: p.id,
    name: p.name,
    skin: p.skin,
    isNpc: p.isNpc,
    x: Math.round(p.x * 100) / 100,
    y: Math.round(p.y * 100) / 100,
    z: Math.round(p.z * 100) / 100,
    vx: Math.round(p.vx * 100) / 100,
    vy: Math.round(p.vy * 100) / 100,
    vz: Math.round(p.vz * 100) / 100,
    yaw: Math.round(p.yaw * 1000) / 1000,
    scale: Math.round(p.scale * 100) / 100,
    grounded: p.grounded,
    charging: p.charging,
    pressure: Math.round(p.pressure),
    overchargeTimer: Math.round(p.overchargeTimer * 100) / 100,
    stunTimer: Math.round(p.stunTimer * 100) / 100,
    noseHoldTimer: Math.round(p.noseHoldTimer * 100) / 100,
    alive: p.alive,
    respawnTimer: Math.round(p.respawnTimer * 100) / 100,
    score: p.score,
    knockouts: p.knockouts,
    splashes: p.splashes,
    lastHitByName: p.lastHitByName,
  };
}

function buildSnapshot(room: GameRoom): RoomSnapshot {
  const players: PlayerNetState[] = [];
  let humanCount = 0;
  for (const p of room.players.values()) {
    if (!p.isNpc) humanCount++;
    players.push(toNetPlayer(p));
  }
  return {
    roomCode: room.code,
    serverTime: Date.now(),
    humanCount,
    mapTier: room.mapTier,
    players,
  };
}

function awardPoints(player: InternalPlayer, pts: number): void {
  player.score += pts;
  player.scale = computeScaleFromScore(player.score);
}

function releaseFartBlast(room: GameRoom, caster: InternalPlayer, overcharged: boolean): void {
  const power = Math.max(0.14, Math.min(1, caster.pressure / 100));
  caster.charging = false;
  caster.pressure = 0;
  caster.overchargeTimer = 0;

  const fwdX = Math.sin(caster.yaw);
  const fwdZ = Math.cos(caster.yaw);
  const dirX = -fwdX;
  const dirZ = -fwdZ;

  const recoil = (5.5 + power * 11.5) * (0.85 + caster.scale * 0.25);
  caster.vx += fwdX * recoil;
  caster.vz += fwdZ * recoil;
  if (!caster.grounded) {
    caster.vy = Math.max(caster.vy, 4.5 + power * 6.5);
  } else if (overcharged) {
    caster.vy = 8.5;
    caster.grounded = false;
  }

  if (overcharged) {
    caster.stunTimer = Math.max(caster.stunTimer, 0.4);
  }

  const sizeBoost = 0.78 + caster.scale * 0.45;
  const maxRange = (5.2 + power * (WORLD.BASE_BLAST_RANGE - 5.2)) * sizeBoost;
  const closeRadius = (2.6 + power * 1.4) * (0.8 + caster.scale * 0.35);
  const coneCosThreshold = 0.48;
  const now = Date.now();
  let hitCount = 0;

  for (const target of room.players.values()) {
    if (target.id === caster.id || !target.alive) continue;

    const dx = target.x - caster.x;
    const dz = target.z - caster.z;
    const dy = target.y - caster.y;
    const horizDist = Math.hypot(dx, dz);

    if (Math.abs(dy) > 4.4 + caster.scale * 1.6) continue;

    const inCloseRing = horizDist <= closeRadius + target.scale * 0.6;
    let inCone = false;
    if (horizDist > 0.05 && horizDist <= maxRange + target.scale * 0.6) {
      const dot = (dx / horizDist) * dirX + (dz / horizDist) * dirZ;
      if (dot >= coneCosThreshold) {
        inCone = true;
      }
    }

    if (!inCloseRing && !inCone) continue;

    hitCount++;
    if (!caster.isNpc) {
      awardPoints(caster, target.isNpc ? 15 : 30);
    }

    const falloff = inCloseRing
      ? 1.0
      : Math.max(0.42, 1 - horizDist / (maxRange * 1.15));

    let pushX = dirX;
    let pushZ = dirZ;
    if (horizDist > 0.1 && inCloseRing && !inCone) {
      pushX = dx / horizDist;
      pushZ = dz / horizDist;
    }

    const weightResist = 1 / (0.72 + target.scale * 0.28);
    const knockHoriz =
      (12 + power * 28) * (0.8 + caster.scale * 0.35) * falloff * weightResist;
    const knockUp = (6.5 + power * 11.5) * (0.85 + caster.scale * 0.2) * falloff;

    target.vx = target.vx * 0.25 + pushX * knockHoriz;
    target.vz = target.vz * 0.25 + pushZ * knockHoriz;
    target.vy = Math.max(target.vy, 0) + knockUp;
    target.grounded = false;
    target.stunTimer = Math.max(target.stunTimer, 0.42 + power * 0.65);
    target.noseHoldTimer = Math.max(target.noseHoldTimer, 2.0);
    target.charging = false;
    target.pressure = 0;
    target.overchargeTimer = 0;
    target.lastHitById = caster.id;
    target.lastHitByName = caster.name;
    target.lastHitAt = now;
  }

  for (const bystander of room.players.values()) {
    if (bystander.id === caster.id || !bystander.alive) continue;
    const d = Math.hypot(bystander.x - caster.x, bystander.z - caster.z);
    if (d < 16 * sizeBoost) {
      bystander.noseHoldTimer = Math.max(bystander.noseHoldTimer, 1.6);
    }
  }

  const comicWord =
    power >= 0.78
      ? pickRandom(COMIC_WORDS_MEGA)
      : power >= 0.36
        ? pickRandom(COMIC_WORDS_MED)
        : pickRandom(COMIC_WORDS_SMALL);

  const event: FartBlastEvent = {
    id: `blast-${now}-${Math.random().toString(36).slice(2, 7)}`,
    playerId: caster.id,
    playerName: caster.name,
    x: caster.x + dirX * (0.8 * caster.scale),
    y: caster.y + 0.9 * caster.scale,
    z: caster.z + dirZ * (0.8 * caster.scale),
    dirX,
    dirZ,
    power,
    casterScale: caster.scale,
    overcharged,
    hitCount,
    comicWord,
  };

  broadcastToRoom(room, { type: 'blast', event });
}

function updateNpcAi(room: GameRoom, npc: InternalPlayer, dt: number): void {
  npc.npcAiTimer -= dt;
  npc.npcJumpCooldown -= dt;

  const probeDist = 4.0;
  const aheadX = npc.x + npc.npcDirX * probeDist;
  const aheadZ = npc.z + npc.npcDirZ * probeDist;
  const aheadSafe = isOnMainConnectedFloor(aheadX, aheadZ, room.mapTier);

  if (!aheadSafe) {
    // Steer back toward nearest safe landmark center
    const anchors = [
      { x: 0, z: 0 },
      { x: -42, z: 0 },
      { x: 46, z: -2 },
      { x: 0, z: 48 },
    ];
    let best = anchors[0];
    let bestD = Infinity;
    for (const a of anchors) {
      const d = Math.hypot(npc.x - a.x, npc.z - a.z);
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    const dx = best.x - npc.x;
    const dz = best.z - npc.z;
    const len = Math.hypot(dx, dz) || 1;
    npc.npcDirX = dx / len;
    npc.npcDirZ = dz / len;
    npc.npcAiTimer = 0.7;
  } else {
    let threat: InternalPlayer | null = null;
    for (const other of room.players.values()) {
      if (other.id === npc.id || !other.alive) continue;
      if (other.charging && other.pressure > 35) {
        const d = Math.hypot(other.x - npc.x, other.z - npc.z);
        if (d < 11 * other.scale) {
          threat = other;
          break;
        }
      }
    }

    if (threat) {
      const dx = npc.x - threat.x;
      const dz = npc.z - threat.z;
      const len = Math.hypot(dx, dz) || 1;
      npc.npcDirX = dx / len;
      npc.npcDirZ = dz / len;
      npc.noseHoldTimer = Math.max(npc.noseHoldTimer, 0.45);
      if (npc.grounded && npc.npcJumpCooldown <= 0 && Math.random() < 0.22) {
        npc.input.jump = true;
        npc.npcJumpCooldown = 1.6;
      } else {
        npc.input.jump = false;
      }
    } else if (npc.npcAiTimer <= 0) {
      npc.npcAiTimer = 0.9 + Math.random() * 2.2;
      if (Math.random() < 0.16) {
        npc.npcDirX = 0;
        npc.npcDirZ = 0;
      } else {
        const a = Math.random() * Math.PI * 2;
        npc.npcDirX = Math.sin(a);
        npc.npcDirZ = Math.cos(a);
      }
      if (npc.grounded && npc.npcJumpCooldown <= 0 && Math.random() < 0.18) {
        npc.input.jump = true;
        npc.npcJumpCooldown = 2.4 + Math.random() * 2.5;
      } else {
        npc.input.jump = false;
      }
    } else {
      npc.input.jump = false;
    }
  }

  npc.input.moveX = npc.npcDirX;
  npc.input.moveZ = npc.npcDirZ;
  npc.input.charge = false;
}

function stepRoom(room: GameRoom): void {
  const now = Date.now();
  room.tickCount++;

  const playerList = Array.from(room.players.values());

  for (const p of playerList) {
    if (!p.alive) {
      p.respawnTimer -= DT;
      if (p.respawnTimer <= 0) {
        const pos = spawnPos(room.mapTier);
        p.alive = true;
        p.x = pos.x;
        p.y = 10;
        p.z = pos.z;
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.charging = false;
        p.pressure = 0;
        p.overchargeTimer = 0;
        p.stunTimer = 0;
        p.noseHoldTimer = 0;
        p.lastHitById = null;
        p.lastHitByName = null;
        p.lastHitAt = 0;
      }
      continue;
    }

    if (p.isNpc) {
      updateNpcAi(room, p, DT);
    }

    if (p.stunTimer > 0) p.stunTimer = Math.max(0, p.stunTimer - DT);
    if (p.noseHoldTimer > 0) p.noseHoldTimer = Math.max(0, p.noseHoldTimer - DT);

    if (p.lastHitById && p.grounded && now - p.lastHitAt > 5000) {
      p.lastHitById = null;
      p.lastHitByName = null;
    }

    const canControl = p.stunTimer <= 0.12;
    let mx = canControl ? Math.max(-1, Math.min(1, p.input.moveX || 0)) : 0;
    let mz = canControl ? Math.max(-1, Math.min(1, p.input.moveZ || 0)) : 0;
    const mLen = Math.hypot(mx, mz);
    if (mLen > 1) {
      mx /= mLen;
      mz /= mLen;
    }

    const spinPressed = Boolean(p.input.spin180) && !p.prevSpin;
    p.prevSpin = Boolean(p.input.spin180);
    if (spinPressed && canControl) {
      p.yaw += Math.PI;
    } else if (mLen > 0.15) {
      const targetYaw = Math.atan2(mx, mz);
      let diff = targetYaw - p.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      p.yaw += diff * Math.min(1, 14 * DT);
    }

    const maxSpeed =
      (p.isNpc ? WORLD.MOVE_SPEED * 0.48 : WORLD.MOVE_SPEED) *
      (p.charging ? WORLD.CHARGE_MOVE_MULT : 1) *
      (1 + (p.scale - 1) * 0.12);

    if (canControl) {
      const targetVx = mx * maxSpeed;
      const targetVz = mz * maxSpeed;
      const accel = p.grounded ? 95 : 48;
      const dvx = targetVx - p.vx;
      const dvz = targetVz - p.vz;
      const dLen = Math.hypot(dvx, dvz);
      if (dLen > accel * DT) {
        p.vx += (dvx / dLen) * accel * DT;
        p.vz += (dvz / dLen) * accel * DT;
      } else {
        p.vx = targetVx;
        p.vz = targetVz;
      }
    } else {
      const drag = p.grounded ? 0.88 : 0.992;
      p.vx *= drag;
      p.vz *= drag;
    }

    const jumpPressed = p.input.jump && !p.prevJump;
    p.prevJump = p.input.jump;
    if (jumpPressed && p.grounded && canControl) {
      p.vy = WORLD.JUMP_VELOCITY * (1 + (p.scale - 1) * 0.08);
      p.grounded = false;
    }

    if (!p.isNpc) {
      if (p.input.charge && p.stunTimer <= 0.05) {
        p.charging = true;
        p.pressure = Math.min(100, p.pressure + WORLD.CHARGE_RATE * DT);
        if (p.pressure >= 100) {
          p.overchargeTimer += DT;
          if (p.overchargeTimer >= WORLD.OVERCHARGE_LIMIT) {
            releaseFartBlast(room, p, true);
          }
        }
      } else if (p.charging && !p.input.charge) {
        if (p.pressure >= 6) {
          releaseFartBlast(room, p, false);
        } else {
          p.charging = false;
          p.pressure = 0;
          p.overchargeTimer = 0;
        }
      }
    }

    const prevY = p.y;
    p.vy -= WORLD.GRAVITY * DT;
    p.vy = Math.max(p.vy, -40);
    p.x += p.vx * DT;
    p.y += p.vy * DT;
    p.z += p.vz * DT;
    p.grounded = false;

    if (
      isOnMainConnectedFloor(p.x, p.z, room.mapTier) &&
      p.vy <= 0 &&
      prevY >= -0.35 &&
      p.y <= 0
    ) {
      p.y = 0;
      p.vy = 0;
      p.grounded = true;
    }

    const rampY = getOperaRampHeight(p.x, p.z);
    if (rampY !== null && p.vy <= 0 && prevY >= rampY - 0.5 && p.y <= rampY + 0.15) {
      p.y = rampY;
      p.vy = 0;
      p.grounded = true;
    }

    if (p.vy <= 0) {
      for (const plat of ELEVATED_DECKS) {
        if (plat.tier > room.mapTier) continue;
        if (
          p.x >= plat.x1 &&
          p.x <= plat.x2 &&
          p.z >= plat.z1 &&
          p.z <= plat.z2 &&
          prevY >= plat.y - 0.35 &&
          p.y <= plat.y
        ) {
          p.y = plat.y;
          p.vy = 0;
          p.grounded = true;
          break;
        }
      }
    }

    if (p.y <= WORLD.WATER_Y) {
      p.alive = false;
      p.respawnTimer = WORLD.RESPAWN_TIME;
      p.charging = false;
      p.pressure = 0;
      p.overchargeTimer = 0;
      p.splashes++;

      let attackerId: string | null = null;
      let attackerName: string | null = null;
      if (p.lastHitById && now - p.lastHitAt <= 7500) {
        const attacker = room.players.get(p.lastHitById);
        if (attacker && attacker.id !== p.id) {
          attackerId = attacker.id;
          attackerName = attacker.name;
          attacker.knockouts++;
          awardPoints(attacker, p.isNpc ? 60 : 150);
        }
      }

      const splash: SplashEvent = {
        id: `splash-${now}-${p.id}`,
        victimId: p.id,
        victimName: p.name,
        victimIsNpc: p.isNpc,
        attackerId,
        attackerName,
        x: p.x,
        y: WORLD.WATER_Y,
        z: p.z,
      };
      broadcastToRoom(room, { type: 'splash', event: splash });
    }
  }

  for (let i = 0; i < playerList.length; i++) {
    const a = playerList[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < playerList.length; j++) {
      const b = playerList[j];
      if (!b.alive) continue;
      if (Math.abs(a.y - b.y) > 2.2 * Math.max(a.scale, b.scale)) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      const minDist = (a.scale + b.scale) * WORLD.BASE_RADIUS * 0.85;
      if (dist > 0.001 && dist < minDist) {
        const overlap = minDist - dist;
        const nx = dx / dist;
        const nz = dz / dist;
        const totalMass = a.scale + b.scale;
        const aShare = b.scale / totalMass;
        const bShare = a.scale / totalMass;
        a.x -= nx * overlap * aShare;
        a.z -= nz * overlap * aShare;
        b.x += nx * overlap * bShare;
        b.z += nz * overlap * bShare;
      }
    }
  }

  if (room.tickCount % BROADCAST_EVERY_N_TICKS === 0) {
    broadcastToRoom(room, {
      type: 'snapshot',
      snapshot: buildSnapshot(room),
    });
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json());

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values())
      .map((r) => {
        let humans = 0;
        for (const p of r.players.values()) {
          if (!p.isNpc) humans++;
        }
        return { code: r.code, players: humans, mapTier: r.mapTier };
      })
      .filter((r) => r.players > 0 || r.code === 'SYDNEY');
    res.json({ rooms: list });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    let currentRoom: GameRoom | null = null;
    let playerId: string | null = null;

    ws.on('message', (raw) => {
      let msg: ClientToServerMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientToServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        if (currentRoom && playerId) {
          currentRoom.players.delete(playerId);
          syncRoomTierAndNpcs(currentRoom);
        }

        const room = getOrCreateRoom(msg.roomCode);
        const id = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        const pos = spawnPos(room.mapTier);
        const player: InternalPlayer = {
          id,
          name: sanitizeName(msg.name),
          skin: sanitizeSkin(msg.skin),
          isNpc: false,
          x: pos.x,
          y: 7,
          z: pos.z,
          vx: 0,
          vy: 0,
          vz: 0,
          yaw: 0,
          scale: 1.0,
          grounded: false,
          charging: false,
          pressure: 0,
          overchargeTimer: 0,
          stunTimer: 0,
          noseHoldTimer: 0,
          alive: true,
          respawnTimer: 0,
          score: 0,
          knockouts: 0,
          splashes: 0,
          lastHitByName: null,
          lastHitById: null,
          lastHitAt: 0,
          npcAiTimer: 0,
          npcDirX: 0,
          npcDirZ: 0,
          npcJumpCooldown: 0,
          npcMinTier: 1,
          input: { moveX: 0, moveZ: 0, jump: false, charge: false, spin180: false },
          prevJump: false,
          prevSpin: false,
          ws,
        };

        room.players.set(id, player);
        syncRoomTierAndNpcs(room);
        currentRoom = room;
        playerId = id;

        const welcome: ServerToClientMessage = {
          type: 'welcome',
          playerId: id,
          roomCode: room.code,
          snapshot: buildSnapshot(room),
        };
        ws.send(JSON.stringify(welcome));
        return;
      }

      if (!currentRoom || !playerId) return;
      const player = currentRoom.players.get(playerId);
      if (!player) return;

      if (msg.type === 'input') {
        player.input = {
          moveX: Number(msg.input?.moveX) || 0,
          moveZ: Number(msg.input?.moveZ) || 0,
          jump: Boolean(msg.input?.jump),
          charge: Boolean(msg.input?.charge),
          spin180: Boolean(msg.input?.spin180),
        };
      } else if (msg.type === 'emote') {
        const text = String(msg.text || '').trim().slice(0, 24);
        if (text) {
          broadcastToRoom(currentRoom, { type: 'emote', playerId, text });
        }
      }
    });

    ws.on('close', () => {
      if (currentRoom && playerId) {
        currentRoom.players.delete(playerId);
        syncRoomTierAndNpcs(currentRoom);
        let remainingHumans = 0;
        for (const p of currentRoom.players.values()) {
          if (!p.isNpc) remainingHumans++;
        }
        if (remainingHumans === 0 && currentRoom.code !== 'SYDNEY') {
          if (currentRoom.interval) clearInterval(currentRoom.interval);
          rooms.delete(currentRoom.code);
        }
      }
    });
  });

  getOrCreateRoom('SYDNEY');

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Blow Them 3D server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
