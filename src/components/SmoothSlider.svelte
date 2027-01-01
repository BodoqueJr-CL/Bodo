<script lang="ts">
  import { glassThumb } from "../services/glassMotion";
  interface Props {
    value: number;
    min?: number;
    max?: number;
    step?: number;
    disabled?: boolean;
    fillColor?: string;
    hideThumbUntilHover?: boolean;
    allowWheel?: boolean;
    commitOnRelease?: boolean;
    ariaLabel: string;
    formatTooltip?: (val: number) => string;
    onChange: (value: number) => void;
    class?: string;
  }

  let {
    value,
    min = 0,
    max = 1,
    step = 0.001,
    disabled = false,
    fillColor = "var(--sc-accent)",
    hideThumbUntilHover = false,
    allowWheel = false,
    commitOnRelease = false,
    ariaLabel,
    formatTooltip,
    onChange,
    class: className = "",
  }: Props = $props();

  let trackEl = $state<HTMLDivElement | null>(null);
  let isDragging = $state(false);
  let isHovered = $state(false);
  let hoverRatio = $state<number | null>(null);

  let range = $derived(max - min);
  let safeRatio = $derived(
    commitOnRelease && isDragging && hoverRatio !== null
      ? hoverRatio
      : range > 0 ? Math.max(0, Math.min(1, (value - min) / range)) : 0,
  );
  let displayedValue = $derived(commitOnRelease && isDragging ? min + safeRatio * range : value);
  let showThumb = $derived(
    !disabled && (!hideThumbUntilHover || isHovered || isDragging),
  );
  let showTooltip = $derived(
    !disabled && Boolean(formatTooltip) && (isDragging || (isHovered && hoverRatio !== null)),
  );
  let tooltipRatio = $derived(isDragging ? safeRatio : (hoverRatio ?? safeRatio));
  let tooltipValue = $derived(min + tooltipRatio * range);
  let transitionStyle = $derived(
    isDragging
      ? "transform 55ms linear, left 55ms linear"
      : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), left 220ms cubic-bezier(0.22, 1, 0.36, 1)",
  );

  function computeValueFromClientX(clientX: number): { val: number; ratio: number } {
    const rect = trackEl?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return { val: value, ratio: safeRatio };
    }
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const clamped = snapValue(min + ratio * range);
    return { val: clamped, ratio: range > 0 ? (clamped - min) / range : 0 };
  }

  function snapValue(raw: number): number {
    const stepped = step > 0 ? Math.round((raw - min) / step) * step + min : raw;
    return Math.max(min, Math.min(max, Number(stepped.toFixed(4))));
  }

  function handlePointerDown(e: PointerEvent) {
    if (disabled || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    try {
      (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    } catch {
      // No pointerup is guaranteed outside the track. Treat this as a tap.
      onChange(computeValueFromClientX(e.clientX).val);
      return;
    }
    isDragging = true;
    const { val, ratio } = computeValueFromClientX(e.clientX);
    hoverRatio = ratio;
    if (!commitOnRelease) onChange(val);
  }

  function handlePointerMove(e: PointerEvent) {
    if (disabled || !e.isPrimary) return;
    const { val, ratio } = computeValueFromClientX(e.clientX);
    hoverRatio = ratio;
    if (isDragging && !commitOnRelease) {
      onChange(val);
    }
  }

  function handlePointerUp(e: PointerEvent) {
    if (!isDragging || !e.isPrimary) return;
    isDragging = false;
    // A long scrub should issue one media seek, even on high-rate touchscreens.
    if (commitOnRelease && !disabled && e.type === "pointerup") {
      onChange(computeValueFromClientX(e.clientX).val);
    }
    if (e.pointerType === "touch") {
      isHovered = false;
      hoverRatio = null;
    }
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture was already released.
    }
  }

  function handleWheel(e: WheelEvent) {
    if (!allowWheel || disabled || !e.deltaY) return;
    e.preventDefault();
    const rawDelta = (e.deltaY < 0 ? 1 : -1) * Math.max(step, range * 0.04);
    onChange(snapValue(value + rawDelta));
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (disabled) return;
    const keyboardStep = step >= 0.5 ? step : range >= 10 ? 1 : 0.05;
    const pageStep = Math.max(keyboardStep * 2, range * 0.1);
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      onChange(snapValue(value + keyboardStep));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      onChange(snapValue(value - keyboardStep));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      onChange(snapValue(value + pageStep));
    } else if (e.key === "PageDown") {
      e.preventDefault();
      onChange(snapValue(value - pageStep));
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(min);
    } else if (e.key === "End") {
      e.preventDefault();
      onChange(max);
    }
  }
</script>

<div
  bind:this={trackEl}
  role="slider"
  {@attach glassThumb}
  data-fraction={safeRatio}
  style:--glass-fill={fillColor}
  tabindex={disabled ? -1 : 0}
  aria-label={ariaLabel}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuenow={displayedValue}
  aria-valuetext={formatTooltip?.(displayedValue)}
  aria-disabled={disabled}
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
  onlostpointercapture={() => (isDragging = false)}
  onpointerenter={() => (isHovered = true)}
  onpointerleave={() => {
    isHovered = false;
    if (!isDragging) hoverRatio = null;
  }}
  onwheel={handleWheel}
  onkeydown={handleKeyDown}
  class="relative flex h-5 touch-none select-none items-center outline-none {disabled
    ? 'cursor-not-allowed opacity-45'
    : 'cursor-pointer'} {className}"
>
  {#if showTooltip && formatTooltip}
    <span
      class="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 whitespace-nowrap rounded-md bg-zinc-900/95 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-white shadow-lg ring-1 ring-white/15 backdrop-blur-md"
      style="left: {Math.max(4, Math.min(96, tooltipRatio * 100))}%; transition: {isDragging ? 'none' : 'left 100ms ease-out'}"
    >
      {formatTooltip(tooltipValue)}
    </span>
  {/if}

  <div
    class="slider-rail relative w-full overflow-hidden rounded-full bg-white/[0.15] transition-[height] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] {isHovered || isDragging
      ? 'h-[6px]'
      : 'h-[4px]'}"
  >
    <div
      class="absolute inset-0 origin-left rounded-full"
      style="background-color: {fillColor}; transform: scaleX({safeRatio}); transition: {transitionStyle}; will-change: transform"
    ></div>
  </div>

  <span
    data-dragging={isDragging ? "true" : "false"}
    class="bodo-slider-thumb pointer-events-none absolute h-3 w-3 -translate-x-1/2 rounded-full bg-white shadow-md shadow-black/60 {showThumb
      ? isDragging
        ? 'opacity-100 scale-125'
        : isHovered
          ? 'opacity-100 scale-110'
          : 'opacity-100 scale-100'
      : 'opacity-0 scale-50'}"
    style:left="var(--knob-x, {safeRatio * 100}%)"
  ></span>
</div>
