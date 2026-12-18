import { useRef, useState } from 'react';

interface TouchJoystickProps {
  onChange: (moveX: number, moveZ: number) => void;
}

const MAX_RADIUS = 40;
const DEADZONE = 0.14;

export function TouchJoystick({ onChange }: TouchJoystickProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const lastEmitRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  const [knob, setKnob] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const emitVector = (rawX: number, rawY: number, active: boolean) => {
    const dist = Math.hypot(rawX, rawY);
    const clamped = Math.min(MAX_RADIUS, dist);
    const angle = Math.atan2(rawY, rawX);
    const kx = dist > 0.001 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 0.001 ? Math.sin(angle) * clamped : 0;

    setKnob({ x: kx, y: ky, active });

    const norm = clamped / MAX_RADIUS;
    let outX = 0;
    let outZ = 0;
    if (active && norm > DEADZONE) {
      const scaled = (norm - DEADZONE) / (1 - DEADZONE);
      outX = Math.round(Math.cos(angle) * scaled * 20) / 20;
      outZ = Math.round(Math.sin(angle) * scaled * 20) / 20;
    }

    if (outX !== lastEmitRef.current.x || outZ !== lastEmitRef.current.z) {
      lastEmitRef.current = { x: outX, z: outZ };
      onChange(outX, outZ);
    }
  };

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    emitVector(clientX - cx, clientY - cy, true);
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    emitVector(0, 0, false);
  };

  return (
    <div
      ref={padRef}
      role="application"
      aria-label="Move thumbstick"
      onPointerDown={(e) => {
        if (pointerIdRef.current !== null) return;
        e.preventDefault();
        pointerIdRef.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        e.preventDefault();
        resetStick();
      }}
      onPointerCancel={(e) => {
        if (pointerIdRef.current !== e.pointerId) return;
        resetStick();
      }}
      onLostPointerCapture={() => {
        if (pointerIdRef.current !== null) {
          resetStick();
        }
      }}
      className={`relative flex h-24 w-24 touch-none items-center justify-center rounded-full border-2 border-slate-900 select-none [@media(min-height:500px)]:h-28 [@media(min-height:500px)]:w-28 sm:h-32 sm:w-32 ${
        knob.active
          ? 'bg-slate-900/55 shadow-[0_4px_0_rgba(15,23,42,0.55)]'
          : 'bg-slate-900/38 shadow-[0_4px_0_rgba(15,23,42,0.45)]'
      }`}
    >
      <div className="pointer-events-none absolute inset-3 rounded-full border border-white/25" />
      <div className="pointer-events-none absolute h-0.5 w-8 rounded-full bg-white/25" />
      <div className="pointer-events-none absolute h-8 w-0.5 rounded-full bg-white/25" />

      <div
        className={`pointer-events-none h-12 w-12 rounded-full border-2 border-slate-900 shadow-[0_3px_0_#0F172A] transition-colors sm:h-14 sm:w-14 ${
          knob.active ? 'bg-amber-300' : 'bg-white/95'
        }`}
        style={{
          transform: `translate3d(${knob.x}px, ${knob.y}px, 0)`,
        }}
      />
    </div>
  );
}
