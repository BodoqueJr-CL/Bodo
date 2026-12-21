import { useEffect, useRef, useState } from "react";
import {
  hexToRgb,
  hsvToRgb,
  isValidHex,
  normalizeHex,
  rgbToHex,
  rgbToHsv,
} from "../services/colorUtils";

interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  disabled?: boolean;
}

export function ColorPicker({ value, onChange, disabled = false }: ColorPickerProps) {
  const safeHex = normalizeHex(value, "#ff4b33");
  const initialHsv = rgbToHsv(
    hexToRgb(safeHex).r,
    hexToRgb(safeHex).g,
    hexToRgb(safeHex).b,
  );

  const [hsv, setHsv] = useState(initialHsv);
  const hsvRef = useRef(initialHsv);
  const [hexInput, setHexInput] = useState(safeHex);
  const padRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const draggingPad = useRef(false);
  const draggingHue = useRef(false);

  // Sync internal HSV & text input when external prop changes (skip while actively dragging)
  useEffect(() => {
    if (draggingPad.current || draggingHue.current) return;
    setHexInput(safeHex);
    const { r, g, b } = hexToRgb(safeHex);
    const next = rgbToHsv(r, g, b);
    setHsv((prev) => {
      const updated = {
        h: next.s < 0.02 ? prev.h : next.h,
        s: next.s,
        v: next.v,
      };
      hsvRef.current = updated;
      return updated;
    });
  }, [safeHex]);

  const emitHsv = (h: number, s: number, v: number) => {
    const next = { h, s, v };
    hsvRef.current = next;
    setHsv(next);
    const { r, g, b } = hsvToRgb(h, s, v);
    const hex = rgbToHex(r, g, b);
    setHexInput(hex);
    onChange(hex);
  };

  const updatePadFromEvent = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    emitHsv(hsvRef.current.h, s, v);
  };

  const updateHueFromEvent = (clientX: number) => {
    const el = hueRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    emitHsv(ratio * 360, hsvRef.current.s, hsvRef.current.v);
  };

  const pureHueRgb = hsvToRgb(hsv.h, 1, 1);
  const pureHueHex = rgbToHex(pureHueRgb.r, pureHueRgb.g, pureHueRgb.b);

  const handleHexChange = (raw: string) => {
    setHexInput(raw);
    if (isValidHex(raw)) {
      const normalized = normalizeHex(raw, safeHex);
      const { r, g, b } = hexToRgb(normalized);
      const next = rgbToHsv(r, g, b);
      setHsv((prev) => ({
        h: next.s < 0.02 ? prev.h : next.h,
        s: next.s,
        v: next.v,
      }));
      onChange(normalized);
    }
  };

  return (
    <div
      className={`flex flex-col gap-3 transition-opacity duration-200 ${
        disabled ? "pointer-events-none opacity-45" : "opacity-100"
      }`}
    >
      {/* 2D Saturation / Value Pad */}
      <div
        ref={padRef}
        onPointerDown={(e) => {
          if (disabled) return;
          draggingPad.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updatePadFromEvent(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingPad.current) return;
          updatePadFromEvent(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          draggingPad.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingPad.current = false;
        }}
        className="relative h-36 w-full cursor-crosshair touch-none overflow-hidden rounded-xl ring-1 ring-white/10"
        style={{
          backgroundColor: pureHueHex,
          backgroundImage:
            "linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent)",
        }}
      >
        <div
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.65),0_2px_8px_rgba(0,0,0,0.5)]"
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            backgroundColor: safeHex,
          }}
        />
      </div>

      {/* Rainbow Hue Bar */}
      <div
        ref={hueRef}
        onPointerDown={(e) => {
          if (disabled) return;
          draggingHue.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateHueFromEvent(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!draggingHue.current) return;
          updateHueFromEvent(e.clientX);
        }}
        onPointerUp={(e) => {
          draggingHue.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingHue.current = false;
        }}
        className="relative h-3.5 w-full cursor-pointer touch-none rounded-full ring-1 ring-white/10"
        style={{
          background:
            "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)",
        }}
      >
        <div
          className="pointer-events-none absolute top-1/2 h-4.5 w-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_2px_6px_rgba(0,0,0,0.5)]"
          style={{
            left: `${(hsv.h / 360) * 100}%`,
            backgroundColor: pureHueHex,
          }}
        />
      </div>

      {/* Hex Input + Live Swatch */}
      <div className="flex items-center gap-2.5">
        <div
          className="h-9 w-9 shrink-0 rounded-lg ring-1 ring-white/15 shadow-inner"
          style={{ backgroundColor: safeHex }}
        />
        <input
          type="text"
          value={hexInput}
          onChange={(e) => handleHexChange(e.target.value)}
          onBlur={() => setHexInput(safeHex)}
          spellCheck={false}
          maxLength={7}
          placeholder="#ff4b33"
          aria-label="Código hexadecimal de color"
          className="bodo-input h-9 w-28 rounded-lg px-3 font-mono text-[12.5px] uppercase text-white ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
        />
        <span className="text-[11.5px] text-zinc-400">
          Arrastra o escribe cualquier código HEX
        </span>
      </div>
    </div>
  );
}
