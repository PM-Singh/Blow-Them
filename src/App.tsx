import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  LogOut,
  RotateCw,
  Users,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import { TouchJoystick } from './components/TouchJoystick';
import { Sydney3DController } from './game/scene3d';
import { soundEngine } from './game/sound';
import {
  SKIN_OPTIONS,
  getZoneName,
  type CharacterSkin,
  type InputPayload,
  type MapTier,
  type PlayerNetState,
  type RoomSnapshot,
  type ServerToClientMessage,
} from './shared/protocol';

type ScreenState = 'TITLE' | 'PLAYING' | 'PAUSED';

interface HudLeaderboardEntry {
  id: string;
  name: string;
  score: number;
  scale: number;
  isMe: boolean;
}

interface FeedNotice {
  id: string;
  text: string;
}

function getInitialRoomCode(): string {
  if (typeof window === 'undefined') return 'SYDNEY';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room') || 'SYDNEY';
  const clean = raw.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12);
  return clean || 'SYDNEY';
}

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('TITLE');
  const [nickname, setNickname] = useState<string>(() => {
    const saved =
      typeof window !== 'undefined' ? window.localStorage.getItem('blowthem_name') : '';
    return saved || `Mate${Math.floor(10 + Math.random() * 89)}`;
  });
  const [roomCode, setRoomCode] = useState<string>(getInitialRoomCode);
  const [skin, setSkin] = useState<CharacterSkin>('thunder');
  const [muted, setMuted] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [connectionError, setConnectionError] = useState<string>('');

  const [hudScore, setHudScore] = useState<number>(0);
  const [hudKOs, setHudKOs] = useState<number>(0);
  const [hudScale, setHudScale] = useState<number>(1.0);
  const [hudZone, setHudZone] = useState<string>('Central Harbour Hub');
  const [hudMapTier, setHudMapTier] = useState<MapTier>(1);
  const [hudPressure, setHudPressure] = useState<number>(0);
  const [hudCharging, setHudCharging] = useState<boolean>(false);
  const [hudHumans, setHudHumans] = useState<number>(0);
  const [leaderboard, setLeaderboard] = useState<HudLeaderboardEntry[]>([]);
  const [feed, setFeed] = useState<FeedNotice[]>([]);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneCtrlRef = useRef<Sydney3DController | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const myIdRef = useRef<string | null>(null);
  const playersRef = useRef<PlayerNetState[]>([]);
  const mapTierRef = useRef<MapTier>(1);
  const screenRef = useRef<ScreenState>('TITLE');
  const reconnectTimerRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef<boolean>(false);

  const keysHeldRef = useRef({
    left: false,
    right: false,
    up: false,
    down: false,
    jump: false,
    charge: false,
    spin180: false,
  });
  const pointerHeldRef = useRef({
    jump: false,
    charge: false,
    spin180: false,
  });
  const joystickVecRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const lastSentInputRef = useRef<string>('');
  const prevLocalJumpRef = useRef<boolean>(false);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  const pushFeed = useCallback((text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setFeed((prev) => [{ id, text }, ...prev].slice(0, 3));
  }, []);

  const syncInputToServer = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || screenRef.current !== 'PLAYING') {
      return;
    }

    const k = keysHeldRef.current;
    const p = pointerHeldRef.current;

    const keyX = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    const keyZ = (k.down ? 1 : 0) - (k.up ? 1 : 0);
    const moveX = keyX !== 0 || keyZ !== 0 ? keyX : joystickVecRef.current.x;
    const moveZ = keyX !== 0 || keyZ !== 0 ? keyZ : joystickVecRef.current.z;
    const jump = k.jump || p.jump;
    const charge = k.charge || p.charge;
    const spin180 = k.spin180 || p.spin180;

    if (jump && !prevLocalJumpRef.current) {
      const me = playersRef.current.find((pl) => pl.id === myIdRef.current);
      if (me && me.grounded && me.alive) {
        soundEngine.playJump();
      }
    }
    prevLocalJumpRef.current = jump;

    const payload: InputPayload = { moveX, moveZ, jump, charge, spin180 };
    const encoded = `${moveX.toFixed(2)},${moveZ.toFixed(2)},${jump ? 1 : 0},${charge ? 1 : 0},${spin180 ? 1 : 0}`;
    if (encoded !== lastSentInputRef.current) {
      lastSentInputRef.current = encoded;
      ws.send(JSON.stringify({ type: 'input', input: payload }));
    }
  }, []);

  const handleJoystickChange = useCallback(
    (mx: number, mz: number) => {
      soundEngine.unlock();
      joystickVecRef.current = { x: mx, z: mz };
      syncInputToServer();
    },
    [syncInputToServer]
  );

  const applySnapshotToHud = useCallback(
    (snap: RoomSnapshot, isInitialWelcome = false) => {
      playersRef.current = snap.players;
      setHudHumans(snap.humanCount);

      const prevTier = mapTierRef.current;
      mapTierRef.current = snap.mapTier;
      setHudMapTier(snap.mapTier);

      if (!isInitialWelcome && snap.mapTier > prevTier) {
        soundEngine.playKoDing();
        pushFeed(
          snap.mapTier === 2
            ? 'Ring 2 Unlocked! City & Harbour Ring Expanded!'
            : 'Ring 3 Unlocked! Full Outer Harbour Loop Open!'
        );
      }

      const me = snap.players.find((p) => p.id === myIdRef.current);
      if (me) {
        setHudScore(me.score);
        setHudKOs(me.knockouts);
        setHudScale(me.scale);
        setHudZone(getZoneName(me.x, me.z));
        setHudPressure(me.pressure);
        setHudCharging(me.charging);
        soundEngine.updateCharge(me.alive && me.charging, me.pressure);
      } else {
        soundEngine.stopCharge();
      }

      const board = snap.players
        .filter((p) => !p.isNpc)
        .sort((a, b) => b.score - a.score || b.knockouts - a.knockouts)
        .slice(0, 4)
        .map((p) => ({
          id: p.id,
          name: p.name,
          score: p.score,
          scale: p.scale,
          isMe: p.id === myIdRef.current,
        }));
      setLeaderboard(board);
    },
    [pushFeed]
  );

  const connectAndJoin = useCallback(
    (targetRoom: string, targetName: string, targetSkin: CharacterSkin) => {
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      if (wsRef.current) {
        intentionalCloseRef.current = true;
        wsRef.current.close();
        wsRef.current = null;
      }

      intentionalCloseRef.current = false;
      setConnectionError('');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'join',
            roomCode: targetRoom,
            name: targetName,
            skin: targetSkin,
          })
        );
      };

      ws.onmessage = (ev) => {
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(ev.data) as ServerToClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'welcome') {
          myIdRef.current = msg.playerId;
          setRoomCode(msg.roomCode);
          applySnapshotToHud(msg.snapshot, true);
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('room', msg.roomCode);
          window.history.replaceState({}, '', nextUrl.toString());
        } else if (msg.type === 'snapshot') {
          applySnapshotToHud(msg.snapshot);
        } else if (msg.type === 'blast') {
          sceneCtrlRef.current?.spawnBlast(msg.event);
          soundEngine.playFartBlast(msg.event.power, msg.event.overcharged);
          if (msg.event.hitCount > 0) {
            soundEngine.playHitBoing(msg.event.power);
          }
        } else if (msg.type === 'splash') {
          sceneCtrlRef.current?.spawnSplash(msg.event);
          soundEngine.playSplash();
          if (msg.event.attackerId && msg.event.attackerId === myIdRef.current) {
            soundEngine.playKoDing();
          }
          if (msg.event.attackerName) {
            pushFeed(
              `${msg.event.attackerName} blew ${msg.event.victimName} into Sydney Harbour!`
            );
          } else {
            pushFeed(`${msg.event.victimName} splashed into Sydney Harbour!`);
          }
        } else if (msg.type === 'emote') {
          sceneCtrlRef.current?.addEmote(msg.playerId, msg.text);
        } else if (msg.type === 'error') {
          setConnectionError(msg.message);
        }
      };

      ws.onclose = () => {
        soundEngine.stopCharge();
        if (!intentionalCloseRef.current && screenRef.current !== 'TITLE') {
          reconnectTimerRef.current = window.setTimeout(() => {
            connectAndJoin(targetRoom, targetName, targetSkin);
          }, 1200);
        }
      };

      ws.onerror = () => {
        setConnectionError('Connection interrupted. Retrying...');
      };
    },
    [applySnapshotToHud, pushFeed]
  );

  // Seed lively 3D parody preview walkers across the circular Harbour, Bridge, Opera & City
  useEffect(() => {
    const previewWalkers: PlayerNetState[] = [
      {
        id: 'preview-1',
        name: 'Thunder Mate',
        skin: 'thunder',
        isNpc: true,
        x: -22,
        y: 0,
        z: 2,
        vx: 4.0,
        vy: 0,
        vz: 1.0,
        yaw: 1.2,
        scale: 1.4,
        grounded: true,
        charging: false,
        pressure: 0,
        overchargeTimer: 0,
        stunTimer: 0,
        noseHoldTimer: 0,
        alive: true,
        respawnTimer: 0,
        score: 180,
        knockouts: 1,
        splashes: 0,
        lastHitByName: null,
      },
      {
        id: 'preview-2',
        name: 'Glam Star',
        skin: 'glam',
        isNpc: true,
        x: 42,
        y: 0,
        z: 1,
        vx: -3.2,
        vy: 0,
        vz: 1.2,
        yaw: -2.1,
        scale: 1.25,
        grounded: true,
        charging: false,
        pressure: 0,
        overchargeTimer: 0,
        stunTimer: 0,
        noseHoldTimer: 0,
        alive: true,
        respawnTimer: 0,
        score: 120,
        knockouts: 1,
        splashes: 0,
        lastHitByName: null,
      },
      {
        id: 'preview-3',
        name: 'Chill Legend',
        skin: 'chill',
        isNpc: true,
        x: 1,
        y: 0,
        z: 34,
        vx: 1.5,
        vy: 0,
        vz: -3.5,
        yaw: 2.8,
        scale: 1.6,
        grounded: true,
        charging: false,
        pressure: 0,
        overchargeTimer: 0,
        stunTimer: 0,
        noseHoldTimer: 0,
        alive: true,
        respawnTimer: 0,
        score: 290,
        knockouts: 2,
        splashes: 0,
        lastHitByName: null,
      },
    ];
    if (playersRef.current.length === 0) {
      playersRef.current = previewWalkers;
    }
  }, []);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const ctrl = new Sydney3DController(el, {
      getPlayers: () => playersRef.current,
      getMyId: () => myIdRef.current,
      getIsTitle: () => screenRef.current === 'TITLE',
      getMapTier: () => mapTierRef.current,
      onTitleTick: (dt) => {
        for (const p of playersRef.current) {
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          if (Math.hypot(p.x, p.z) > 44) {
            p.vx *= -1;
            p.vz *= -1;
          }
          p.yaw = Math.atan2(p.vx, p.vz);
        }
      },
    });
    sceneCtrlRef.current = ctrl;

    return () => {
      ctrl.dispose();
      sceneCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    const clearKeys = () => {
      keysHeldRef.current = {
        left: false,
        right: false,
        up: false,
        down: false,
        jump: false,
        charge: false,
        spin180: false,
      };
      pointerHeldRef.current = {
        jump: false,
        charge: false,
        spin180: false,
      };
      joystickVecRef.current = { x: 0, z: 0 };
      soundEngine.stopCharge();
      syncInputToServer();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (screenRef.current === 'TITLE') return;

      if (e.key === 'Escape') {
        e.preventDefault();
        setScreen((prev) => (prev === 'PLAYING' ? 'PAUSED' : 'PLAYING'));
        clearKeys();
        return;
      }

      if (screenRef.current !== 'PLAYING') return;

      const code = e.code;
      let changed = false;
      if (code === 'KeyA' || code === 'ArrowLeft') {
        if (!keysHeldRef.current.left) {
          keysHeldRef.current.left = true;
          changed = true;
        }
      } else if (code === 'KeyD' || code === 'ArrowRight') {
        if (!keysHeldRef.current.right) {
          keysHeldRef.current.right = true;
          changed = true;
        }
      } else if (code === 'KeyW' || code === 'ArrowUp') {
        if (!keysHeldRef.current.up) {
          keysHeldRef.current.up = true;
          changed = true;
        }
      } else if (code === 'KeyS' || code === 'ArrowDown') {
        if (!keysHeldRef.current.down) {
          keysHeldRef.current.down = true;
          changed = true;
        }
      } else if (code === 'KeyE' || code === 'ShiftLeft' || code === 'ShiftRight') {
        if (!keysHeldRef.current.jump) {
          keysHeldRef.current.jump = true;
          changed = true;
        }
      } else if (code === 'KeyQ') {
        if (!keysHeldRef.current.spin180) {
          keysHeldRef.current.spin180 = true;
          changed = true;
        }
      } else if (code === 'Space' || code === 'KeyF') {
        e.preventDefault();
        soundEngine.unlock();
        if (!keysHeldRef.current.charge) {
          keysHeldRef.current.charge = true;
          changed = true;
        }
      }

      if (changed) syncInputToServer();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (screenRef.current !== 'PLAYING') return;
      const code = e.code;
      let changed = false;
      if (code === 'KeyA' || code === 'ArrowLeft') {
        keysHeldRef.current.left = false;
        changed = true;
      } else if (code === 'KeyD' || code === 'ArrowRight') {
        keysHeldRef.current.right = false;
        changed = true;
      } else if (code === 'KeyW' || code === 'ArrowUp') {
        keysHeldRef.current.up = false;
        changed = true;
      } else if (code === 'KeyS' || code === 'ArrowDown') {
        keysHeldRef.current.down = false;
        changed = true;
      } else if (code === 'KeyE' || code === 'ShiftLeft' || code === 'ShiftRight') {
        keysHeldRef.current.jump = false;
        changed = true;
      } else if (code === 'KeyQ') {
        keysHeldRef.current.spin180 = false;
        changed = true;
      } else if (code === 'Space' || code === 'KeyF') {
        keysHeldRef.current.charge = false;
        changed = true;
      }
      if (changed) syncInputToServer();
    };

    const onVisChange = () => {
      if (document.hidden) clearKeys();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearKeys);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [syncInputToServer]);

  const handleJoinBridge = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    soundEngine.unlock();
    const cleanName = nickname.trim() || 'Aussie';
    const cleanRoom = roomCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'SYDNEY';
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('blowthem_name', cleanName);
    }
    setNickname(cleanName);
    setRoomCode(cleanRoom);
    setFeed([]);
    setScreen('PLAYING');
    connectAndJoin(cleanRoom, cleanName, skin);
  };

  const handleLeaveToTitle = () => {
    intentionalCloseRef.current = true;
    soundEngine.stopCharge();
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    myIdRef.current = null;
    joystickVecRef.current = { x: 0, z: 0 };
    pointerHeldRef.current = { jump: false, charge: false, spin180: false };
    setHudPressure(0);
    setHudCharging(false);
    setHudScale(1.0);
    setScreen('TITLE');
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    soundEngine.setMuted(next);
  };

  const handleCopyInviteLink = () => {
    const cleanRoom = roomCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'SYDNEY';
    const url = new URL(window.location.href);
    url.searchParams.set('room', cleanRoom);
    void navigator.clipboard?.writeText(url.toString());
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const sendEmote = (text: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'emote', text }));
    }
  };

  const setPointerControl = (
    field: keyof typeof pointerHeldRef.current,
    active: boolean
  ) => {
    soundEngine.unlock();
    pointerHeldRef.current[field] = active;
    syncInputToServer();
  };

  const selectedSkinObj = SKIN_OPTIONS.find((s) => s.id === skin) || SKIN_OPTIONS[0];

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-sky-400">
      <div ref={mountRef} className="h-full w-full touch-none" />

      {/* TITLE SCREEN OVERLAY */}
      {screen === 'TITLE' && (
        <div className="absolute inset-0 overflow-y-auto overscroll-contain px-3 py-3 sm:px-4 sm:py-5">
          <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-between gap-3 [padding-top:env(safe-area-inset-top)] [padding-bottom:env(safe-area-inset-bottom)]">
            <div className="flex flex-col items-center text-center">
              <svg
                viewBox="0 0 540 120"
                className="h-11 w-auto drop-shadow-[0_6px_0_rgba(15,23,42,0.85)] [@media(min-height:520px)]:h-14 sm:h-20"
                aria-label="Blow Them"
              >
                <path
                  d="M 45 100 Q 270 -8 495 100"
                  fill="none"
                  stroke="#1E293B"
                  strokeWidth="10"
                  strokeLinecap="round"
                />
                <path
                  d="M 65 100 Q 270 12 475 100"
                  fill="none"
                  stroke="#475569"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
                <circle cx="54" cy="62" r="20" fill="#A3E635" stroke="#0F172A" strokeWidth="4" />
                <circle cx="34" cy="74" r="13" fill="#BEF264" stroke="#0F172A" strokeWidth="3.5" />
                <text
                  x="276"
                  y="82"
                  textAnchor="middle"
                  fontFamily="Fredoka, sans-serif"
                  fontWeight="700"
                  fontSize="68"
                  letterSpacing="2"
                  fill="#FACC15"
                  stroke="#0F172A"
                  strokeWidth="12"
                  paintOrder="stroke"
                >
                  BLOW THEM
                </text>
              </svg>
              <p className="mt-1 rounded-lg bg-slate-950/75 px-3 py-1 text-[11px] font-semibold tracking-wide text-white sm:text-sm">
                Circular Harbour Rings Expand as Players Join · Bridge, Opera Museum &amp; Sydney City
              </p>
            </div>

            <form
              onSubmit={handleJoinBridge}
              className="w-full rounded-2xl border-2 border-slate-900 bg-white/96 p-3.5 shadow-[0_8px_0_#0F172A] sm:p-5"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3">
                <div>
                  <label
                    htmlFor="nickname-input"
                    className="mb-1 block text-xs font-bold tracking-wide text-slate-700"
                  >
                    Your Display Name
                  </label>
                  <input
                    id="nickname-input"
                    type="text"
                    maxLength={18}
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="HarbourBlaster"
                    className="min-h-[44px] w-full rounded-xl border-2 border-slate-900 bg-slate-50 px-3.5 py-2 text-base font-bold text-slate-900 outline-none focus:border-sky-500 focus:bg-white sm:text-sm"
                  />
                </div>

                <div>
                  <label
                    htmlFor="room-input"
                    className="mb-1 block text-xs font-bold tracking-wide text-slate-700"
                  >
                    Room Code (Join Friends)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="room-input"
                      type="text"
                      maxLength={12}
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                      placeholder="SYDNEY"
                      className="font-mono-num min-h-[44px] w-full rounded-xl border-2 border-slate-900 bg-slate-50 px-3.5 py-2 text-base font-bold text-slate-900 uppercase outline-none focus:border-sky-500 focus:bg-white sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={handleCopyInviteLink}
                      title="Copy invite link so friends join your exact room"
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border-2 border-slate-900 bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-900 transition-transform hover:bg-slate-200 active:scale-95"
                    >
                      {copiedLink ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                      <span>{copiedLink ? 'Copied' : 'Invite'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold tracking-wide text-slate-700">
                    Choose Character ({SKIN_OPTIONS.length})
                  </span>
                  <span className="truncate text-xs font-bold text-sky-700">
                    {selectedSkinObj.label}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                  {SKIN_OPTIONS.map((opt) => {
                    const selected = skin === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setSkin(opt.id);
                          if (!nickname.trim() || SKIN_OPTIONS.some((s) => s.label === nickname.trim()) || nickname.startsWith('Mate')) {
                            setNickname(opt.label);
                          }
                        }}
                        className={`flex min-h-[46px] items-center gap-2 rounded-xl border-2 px-2 py-1.5 text-left transition-transform active:scale-95 ${
                          selected
                            ? 'border-slate-900 bg-amber-300 text-slate-900 shadow-[0_3px_0_#0F172A]'
                            : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400'
                        }`}
                      >
                        <span
                          className="relative flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 border-slate-900"
                          style={{ backgroundColor: opt.shirtColor }}
                        >
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-slate-900"
                            style={{ backgroundColor: opt.skinTone }}
                          />
                          <span
                            className="absolute top-0 inset-x-0 h-1.5"
                            style={{ backgroundColor: opt.hairColor }}
                          />
                        </span>
                        <span className="min-w-0 leading-tight">
                          <span className="block truncate text-[11px] font-bold">
                            {opt.label}
                          </span>
                          <span className="block truncate text-[10px] font-medium text-slate-600">
                            {opt.tagline}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                className="font-display mt-3.5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl border-2 border-slate-900 bg-lime-400 px-6 py-3 text-xl font-bold tracking-wide text-slate-950 shadow-[0_5px_0_#0F172A] transition-transform hover:bg-lime-300 active:translate-y-0.5 active:shadow-[0_2px_0_#0F172A]"
              >
                <Wind className="h-6 w-6" />
                <span>Enter Sydney Arena</span>
              </button>
            </form>

            <div className="rounded-xl bg-slate-950/85 px-3.5 py-2 text-center text-[11px] font-semibold text-white sm:text-sm">
              <span className="sm:hidden">Thumbstick to Steer · Hold Fart Button &amp; Release to Blast!</span>
              <span className="hidden sm:inline">WASD / Arrows Move · E / Shift Jump · Q Flip Butt · Hold Space or Fart Button &amp; Release</span>
            </div>
          </div>
        </div>
      )}

      {/* ACTIVE PLAYING HUD */}
      {screen !== 'TITLE' && (
        <div className="pointer-events-none fixed inset-0 flex flex-col justify-between [padding:max(0.5rem,env(safe-area-inset-top))_max(0.6rem,env(safe-area-inset-right))_max(0.7rem,env(safe-area-inset-bottom))_max(0.6rem,env(safe-area-inset-left))] sm:p-4">
          {/* Top HUD Row */}
          <div className="flex items-start justify-between gap-2">
            <div className="pointer-events-auto flex min-w-0 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border-2 border-slate-900 bg-slate-900/92 px-2.5 py-1.5 text-[11px] text-white shadow-[0_4px_0_rgba(15,23,42,0.5)] sm:gap-2.5 sm:px-3.5 sm:py-2 sm:text-xs">
                <span className="max-w-[120px] truncate font-bold text-sky-300 sm:max-w-none">{hudZone}</span>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="font-mono-num font-bold text-emerald-300">
                  Ring {hudMapTier}/3
                </span>
                <span className="hidden text-slate-600 sm:inline" aria-hidden="true">·</span>
                <div className="hidden items-center gap-1 font-bold text-amber-300 sm:flex">
                  <span>Room:</span>
                  <span className="font-mono-num">{roomCode}</span>
                </div>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <div className="flex items-center gap-1 font-bold text-slate-200">
                  <Users className="h-3.5 w-3.5" />
                  <span className="font-mono-num">{hudHumans}</span>
                </div>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <div className="flex items-center gap-1.5 font-bold sm:gap-2">
                  <span className="font-mono-num text-lime-300">{hudScore} pts</span>
                  <span className="font-mono-num text-amber-300">{hudScale.toFixed(1)}x</span>
                  <span className="font-mono-num hidden text-slate-400 sm:inline">{hudKOs} KO</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyInviteLink}
                  className="ml-0.5 inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-bold text-white transition-colors hover:bg-slate-700 sm:text-xs"
                >
                  {copiedLink ? <Check className="h-3.5 w-3.5 text-lime-400" /> : <Copy className="h-3.5 w-3.5" />}
                  <span className="hidden sm:inline">{copiedLink ? 'Copied' : 'Invite'}</span>
                </button>
              </div>

              {feed.length > 0 && (
                <div className="flex flex-col gap-1">
                  {feed.map((item, idx) => (
                    <div
                      key={item.id}
                      className={`w-fit max-w-[72vw] truncate rounded-lg bg-slate-900/85 px-2.5 py-1 text-[11px] font-semibold text-white sm:max-w-none sm:text-xs ${
                        idx >= 2 ? 'hidden sm:block' : ''
                      }`}
                    >
                      {item.text}
                    </div>
                  ))}
                </div>
              )}

              {connectionError && (
                <div className="w-fit rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white">
                  {connectionError}
                </div>
              )}
            </div>

            {/* Top-right Leaderboard + Sound + Menu */}
            <div className="pointer-events-auto flex shrink-0 items-start gap-1.5 sm:gap-2">
              {leaderboard.length > 0 && (
                <div className="hidden rounded-xl border-2 border-slate-900 bg-slate-900/92 px-3.5 py-2 text-white shadow-[0_4px_0_rgba(15,23,42,0.5)] md:block">
                  <div className="mb-1 text-[11px] font-bold tracking-wide text-slate-400">
                    Biggest Stars
                  </div>
                  <div className="flex flex-col gap-0.5 text-xs">
                    {leaderboard.map((entry, idx) => (
                      <div
                        key={entry.id}
                        className={`flex items-center justify-between gap-4 ${
                          entry.isMe ? 'font-bold text-amber-300' : 'text-slate-200'
                        }`}
                      >
                        <span className="max-w-[120px] truncate">
                          {idx + 1}. {entry.name}
                        </span>
                        <span className="font-mono-num text-lime-300">
                          {entry.score} ({entry.scale.toFixed(1)}x)
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
                className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-slate-900 bg-white text-slate-900 shadow-[0_3px_0_#0F172A] transition-transform hover:bg-slate-100 active:scale-95"
              >
                {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>

              <button
                type="button"
                onClick={() => setScreen((s) => (s === 'PAUSED' ? 'PLAYING' : 'PAUSED'))}
                aria-label="Open menu"
                className="flex h-11 min-w-[44px] items-center justify-center gap-1.5 rounded-xl border-2 border-slate-900 bg-white px-3 text-xs font-bold text-slate-900 shadow-[0_3px_0_#0F172A] transition-transform hover:bg-slate-100 active:scale-95"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Menu</span>
              </button>
            </div>
          </div>

          {/* Bottom HUD Row: 360° Thumbstick (Left) + Right-Thumb Blast Cluster (Right) */}
          <div className="flex items-end justify-between gap-2 sm:gap-4">
            <div className="pointer-events-auto touch-none pb-0.5 pl-0.5">
              <TouchJoystick onChange={handleJoystickChange} />
            </div>

            <div className="pointer-events-auto hidden items-center gap-1.5 lg:flex">
              {['Pee-yoo!', 'Watch out!', 'I am giant!'].map((txt) => (
                <button
                  key={txt}
                  type="button"
                  onClick={() => sendEmote(txt)}
                  className="rounded-xl border-2 border-slate-900 bg-white/95 px-3 py-1.5 text-xs font-bold text-slate-900 shadow-[0_3px_0_#0F172A] transition-transform hover:bg-amber-200 active:scale-95"
                >
                  {txt}
                </button>
              ))}
            </div>

            <div className="pointer-events-auto flex touch-none flex-col items-end gap-1.5 [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:items-end sm:gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 [@media(max-height:480px)]:order-1">
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setPointerControl('spin180', true);
                  }}
                  onPointerUp={() => setPointerControl('spin180', false)}
                  onPointerCancel={() => setPointerControl('spin180', false)}
                  onLostPointerCapture={() => setPointerControl('spin180', false)}
                  className="inline-flex h-11 min-w-[64px] touch-none items-center justify-center gap-1 rounded-xl border-2 border-slate-900 bg-amber-200 px-3 text-xs font-bold text-slate-900 shadow-[0_3px_0_#0F172A] select-none active:translate-y-0.5 sm:h-12"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>FLIP</span>
                </button>
                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setPointerControl('jump', true);
                  }}
                  onPointerUp={() => setPointerControl('jump', false)}
                  onPointerCancel={() => setPointerControl('jump', false)}
                  onLostPointerCapture={() => setPointerControl('jump', false)}
                  className="h-11 min-w-[64px] touch-none rounded-xl border-2 border-slate-900 bg-sky-300 px-3 text-xs font-bold text-slate-900 shadow-[0_3px_0_#0F172A] select-none active:translate-y-0.5 sm:h-12"
                >
                  JUMP
                </button>
              </div>

              <div className="flex flex-col items-end gap-1.5 [@media(max-height:480px)]:order-2">
                <div className="w-40 rounded-xl border-2 border-slate-900 bg-slate-900/95 p-1.5 text-white shadow-[0_4px_0_rgba(15,23,42,0.5)] sm:w-56 sm:p-2">
                  <div className="mb-1 flex items-center justify-between text-[11px] font-bold sm:text-xs">
                    <span className={hudCharging ? 'text-lime-300' : 'text-slate-300'}>
                      {hudPressure >= 95
                        ? 'MAX PRESSURE!'
                        : hudCharging
                          ? 'BUILDING GAS...'
                          : 'PRESSURE'}
                    </span>
                    <span className="font-mono-num text-amber-300">{hudPressure}%</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800 sm:h-3">
                    <div
                      className={`h-full transition-[width] duration-75 ${
                        hudPressure >= 85
                          ? 'bg-red-500'
                          : hudPressure >= 45
                            ? 'bg-amber-400'
                            : 'bg-lime-400'
                      }`}
                      style={{ width: `${hudPressure}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setPointerControl('charge', true);
                  }}
                  onPointerUp={() => setPointerControl('charge', false)}
                  onPointerCancel={() => setPointerControl('charge', false)}
                  onLostPointerCapture={() => setPointerControl('charge', false)}
                  className={`font-display flex min-h-[54px] touch-none items-center justify-center gap-2 rounded-2xl border-2 border-slate-900 px-4 py-3 text-base font-bold tracking-wide whitespace-nowrap text-slate-950 shadow-[0_5px_0_#0F172A] transition-transform select-none sm:min-h-[64px] sm:gap-2.5 sm:px-7 sm:py-4 sm:text-xl ${
                    hudCharging
                      ? 'translate-y-1 bg-amber-400 shadow-[0_2px_0_#0F172A]'
                      : 'bg-lime-400 hover:bg-lime-300 active:translate-y-1 active:shadow-[0_2px_0_#0F172A]'
                  }`}
                >
                  <Wind className="h-5 w-5 sm:h-6 sm:w-6" />
                  <span>{hudCharging ? 'RELEASE TO BLOW!' : 'HOLD TO FART'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PAUSE MODAL */}
      {screen === 'PAUSED' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center overflow-y-auto bg-slate-950/60 px-4 py-4">
          <div className="w-full max-w-sm rounded-2xl border-2 border-slate-900 bg-white p-5 text-center shadow-[0_10px_0_#0F172A] sm:p-6">
            <h2 className="font-display text-3xl font-bold text-slate-900">Paused</h2>
            <p className="mt-1 text-sm font-medium text-slate-600">
              {hudZone} · Room <span className="font-mono-num font-bold text-slate-900">{roomCode}</span> · {hudScale.toFixed(1)}x
            </p>

            {leaderboard.length > 0 && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-left md:hidden">
                <div className="mb-1 text-[11px] font-bold text-slate-500">Biggest Stars</div>
                <div className="flex flex-col gap-0.5 text-xs">
                  {leaderboard.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className={`flex items-center justify-between gap-3 ${
                        entry.isMe ? 'font-bold text-sky-700' : 'text-slate-700'
                      }`}
                    >
                      <span className="truncate">{idx + 1}. {entry.name}</span>
                      <span className="font-mono-num">{entry.score} ({entry.scale.toFixed(1)}x)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setScreen('PLAYING')}
                className="font-display min-h-[48px] rounded-xl border-2 border-slate-900 bg-lime-400 px-5 py-3 text-lg font-bold text-slate-950 shadow-[0_4px_0_#0F172A] hover:bg-lime-300 active:translate-y-0.5"
              >
                Resume Game
              </button>
              <button
                type="button"
                onClick={handleCopyInviteLink}
                className="min-h-[44px] rounded-xl border-2 border-slate-900 bg-sky-100 px-5 py-2.5 text-sm font-bold text-slate-900 hover:bg-sky-200"
              >
                {copiedLink ? 'Invite Link Copied!' : 'Copy Invite Link'}
              </button>
              <button
                type="button"
                onClick={handleLeaveToTitle}
                className="min-h-[44px] rounded-xl border-2 border-slate-900 bg-slate-100 px-5 py-2.5 text-sm font-bold text-slate-900 hover:bg-slate-200"
              >
                Leave Arena
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
