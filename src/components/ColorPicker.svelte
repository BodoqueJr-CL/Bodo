<script lang="ts">
  import { untrack } from "svelte";
  import {
    hexToRgb,
    hsvToRgb,
    isValidHex,
    normalizeHex,
    rgbToHex,
    rgbToHsv,
  } from "../services/colorUtils";

  interface Props {
    value: string;
    onChange: (hex: string) => void;
    disabled?: boolean;
  }

  let { value, onChange, disabled = false }: Props = $props();

  const safeHex = $derived(normalizeHex(value, "#ff4b33"));

  function makeInitialHsv() {
    const rgb = hexToRgb(normalizeHex(value, "#ff4b33"));
    return rgbToHsv(rgb.r, rgb.g, rgb.b);
  }

  let hsv = $state(makeInitialHsv());
  let hexInput = $state(normalizeHex(value, "#ff4b33"));
  let padEl = $state<HTMLDivElement | null>(null);
  let hueEl = $state<HTMLDivElement | null>(null);
  let draggingPad = false;
  let draggingHue = false;

  $effect(() => {
    const target = safeHex;
    if (draggingPad || draggingHue) return;
    hexInput = target;
    const { r, g, b } = hexToRgb(target);
    const next = rgbToHsv(r, g, b);
    const prevHue = untrack(() => hsv.h);
    hsv = {
      h: next.s < 0.02 ? prevHue : next.h,
      s: next.s,
      v: next.v,
    };
  });

  function emitHsv(h: number, s: number, v: number) {
    hsv = { h, s, v };
    const { r, g, b } = hsvToRgb(h, s, v);
    const hex = rgbToHex(r, g, b);
    hexInput = hex;
    onChange(hex);
  }

  function updatePadFromEvent(clientX: number, clientY: number) {
    if (!padEl) return;
    const rect = padEl.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    emitHsv(hsv.h, s, v);
  }

  function updateHueFromEvent(clientX: number) {
    if (!hueEl) return;
    const rect = hueEl.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    emitHsv(ratio * 360, hsv.s, hsv.v);
  }

  const pureHueHex = $derived.by(() => {
    const rgb = hsvToRgb(hsv.h, 1, 1);
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  });

  function handleHexInput(raw: string) {
    hexInput = raw;
    if (isValidHex(raw)) {
      const normalized = normalizeHex(raw, safeHex);
      const { r, g, b } = hexToRgb(normalized);
      const next = rgbToHsv(r, g, b);
      hsv = {
        h: next.s < 0.02 ? hsv.h : next.h,
        s: next.s,
        v: next.v,
      };
      onChange(normalized);
    }
  }
</script>

<div
  class="flex flex-col gap-3 transition-opacity duration-200 {disabled
    ? 'pointer-events-none opacity-45'
    : 'opacity-100'}"
>
  <!-- 2D Saturation / Value Pad -->
  <div
    bind:this={padEl}
    role="presentation"
    onpointerdown={(e) => {
      if (disabled) return;
      draggingPad = true;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore capture error on synthetic/ended pointers
      }
      updatePadFromEvent(e.clientX, e.clientY);
    }}
    onpointermove={(e) => {
      if (!draggingPad) return;
      updatePadFromEvent(e.clientX, e.clientY);
    }}
    onpointerup={(e) => {
      draggingPad = false;
      const el = e.currentTarget as HTMLElement;
      try {
        if (el.hasPointerCapture(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }}
    onpointercancel={() => {
      draggingPad = false;
    }}
    onlostpointercapture={() => {
      draggingPad = false;
    }}
    class="relative h-36 w-full cursor-crosshair touch-none overflow-hidden rounded-xl ring-1 ring-white/10"
    style="background-color: {pureHueHex}; background-image: linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent);"
  >
    <div
      class="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgba(0,0,0,0.65),0_2px_8px_rgba(0,0,0,0.5)]"
      style="left: {hsv.s * 100}%; top: {(1 - hsv.v) * 100}%; background-color: {safeHex};"
    ></div>
  </div>

  <!-- Rainbow Hue Bar -->
  <div
    bind:this={hueEl}
    role="presentation"
    onpointerdown={(e) => {
      if (disabled) return;
      draggingHue = true;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // ignore capture error on synthetic/ended pointers
      }
      updateHueFromEvent(e.clientX);
    }}
    onpointermove={(e) => {
      if (!draggingHue) return;
      updateHueFromEvent(e.clientX);
    }}
    onpointerup={(e) => {
      draggingHue = false;
      const el = e.currentTarget as HTMLElement;
      try {
        if (el.hasPointerCapture(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }}
    onpointercancel={() => {
      draggingHue = false;
    }}
    onlostpointercapture={() => {
      draggingHue = false;
    }}
    class="relative h-3.5 w-full cursor-pointer touch-none rounded-full ring-1 ring-white/10"
    style="background: linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%);"
  >
    <div
      class="pointer-events-none absolute top-1/2 h-4.5 w-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_2px_6px_rgba(0,0,0,0.5)]"
      style="left: {(hsv.h / 360) * 100}%; background-color: {pureHueHex};"
    ></div>
  </div>

  <!-- Hex Input + Live Swatch -->
  <div class="flex items-center gap-2.5">
    <div
      class="h-9 w-9 shrink-0 rounded-lg ring-1 ring-white/15 shadow-inner"
      style="background-color: {safeHex};"
    ></div>
    <input
      type="text"
      value={hexInput}
      oninput={(e) => handleHexInput((e.currentTarget as HTMLInputElement).value)}
      onblur={() => (hexInput = safeHex)}
      spellcheck={false}
      maxlength={7}
      placeholder="#ff4b33"
      aria-label="Código hexadecimal de color"
      class="bodo-input h-9 w-28 rounded-lg px-3 font-mono text-[12.5px] uppercase text-white ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
    />
    <span class="text-[11.5px] text-zinc-400">
      Arrastra o escribe cualquier código HEX
    </span>
  </div>
</div>
