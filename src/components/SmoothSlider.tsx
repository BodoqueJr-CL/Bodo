import { useRef, useState } from "react";

interface SmoothSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  fillColor?: string;
  hideThumbUntilHover?: boolean;
  allowWheel?: boolean;
  ariaLabel: string;
  formatTooltip?: (val: number) => string;
  onChange: (value: number) => void;
  className?: string;
}

/**
 * Slider personalizado con animaciones GPU suaves al hacer clic, arrastrar o usar scroll.
 */
export function SmoothSlider({
  value,
  min = 0,
  max = 1,
  step = 0.001,
  disabled = false,
  fillColor = "var(--sc-accent)",
  hideThumbUntilHover = false,
  allowWheel = false,
  ariaLabel,
  formatTooltip,
  onChange,
  className = "",
}: SmoothSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);

  const range = max - min;
  const safeRatio = range > 0 ? Math.max(0, Math.min(1, (value - min) / range)) : 0;

  const computeValueFromClientX = (clientX: number): { val: number; ratio: number } => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return { val: value, ratio: safeRatio };
    }
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const raw = min + ratio * range;
    const stepped = step > 0 ? Math.round((raw - min) / step) * step + min : raw;
    const clamped = Math.max(min, Math.min(max, Number(stepped.toFixed(4))));
    return { val: clamped, ratio: range > 0 ? (clamped - min) / range : 0 };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    const { val, ratio } = computeValueFromClientX(e.clientX);
    setHoverRatio(ratio);
    onChange(val);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const { val, ratio } = computeValueFromClientX(e.clientX);
    setHoverRatio(ratio);
    if (isDragging) {
      onChange(val);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDragging) {
      setIsDragging(false);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already released.
      }
    }
  };

  const snapValue = (raw: number): number => {
    const stepped = step > 0 ? Math.round((raw - min) / step) * step + min : raw;
    return Math.max(min, Math.min(max, Number(stepped.toFixed(4))));
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!allowWheel || disabled) return;
    e.preventDefault();
    const rawDelta = (e.deltaY < 0 ? 1 : -1) * Math.max(step, range * 0.04);
    onChange(snapValue(value + rawDelta));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const keyboardStep = step >= 0.5 ? step : range >= 10 ? 1 : 0.05;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      onChange(snapValue(value + keyboardStep));
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      onChange(snapValue(value - keyboardStep));
    }
  };

  const showThumb = !disabled && (!hideThumbUntilHover || isHovered || isDragging);
  const showTooltip =
    !disabled && Boolean(formatTooltip) && (isDragging || (isHovered && hoverRatio !== null));
  const tooltipRatio = isDragging ? safeRatio : (hoverRatio ?? safeRatio);
  const tooltipValue = min + tooltipRatio * range;

  const transitionStyle = isDragging
    ? "transform 55ms linear, left 55ms linear"
    : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), left 220ms cubic-bezier(0.22, 1, 0.36, 1)";

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerEnter={() => setIsHovered(true)}
      onPointerLeave={() => {
        setIsHovered(false);
        if (!isDragging) setHoverRatio(null);
      }}
      onWheel={handleWheel}
      onKeyDown={handleKeyDown}
      className={`relative flex h-5 touch-none select-none items-center outline-none ${
        disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"
      } ${className}`}
    >
      {/* Tooltip flotante */}
      {showTooltip && formatTooltip && (
        <span
          className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 whitespace-nowrap rounded-md bg-zinc-900/95 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-white shadow-lg ring-1 ring-white/15 backdrop-blur-md"
          style={{
            left: `${Math.max(4, Math.min(96, tooltipRatio * 100))}%`,
            transition: isDragging ? "none" : "left 100ms ease-out",
          }}
        >
          {formatTooltip(tooltipValue)}
        </span>
      )}

      {/* Pista */}
      <div
        className={`relative w-full overflow-hidden rounded-full bg-white/[0.15] transition-[height] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isHovered || isDragging ? "h-[6px]" : "h-[4px]"
        }`}
      >
        <div
          className="absolute inset-0 origin-left rounded-full"
          style={{
            backgroundColor: fillColor,
            transform: `scaleX(${safeRatio})`,
            transition: transitionStyle,
            willChange: "transform",
          }}
        />
      </div>

      {/* Pulgar (Thumb) */}
      <span
        className={`pointer-events-none absolute h-3 w-3 -translate-x-1/2 rounded-full bg-white shadow-md shadow-black/60 transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          showThumb
            ? isDragging
              ? "opacity-100 scale-125"
              : isHovered
                ? "opacity-100 scale-110"
                : "opacity-100 scale-100"
            : "opacity-0 scale-50"
        }`}
        style={{
          left: `${safeRatio * 100}%`,
          transition: `${transitionStyle}, opacity 150ms ease`,
        }}
      />
    </div>
  );
}
