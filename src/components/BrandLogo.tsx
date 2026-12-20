import { Check } from "lucide-react";

interface SoundCloudWaveIconProps {
  className?: string;
  color?: string;
}

/**
 * Icono de nube + barras de onda estilo SoundCloud (hereda color de acento por defecto).
 */
export function SoundCloudWaveIcon({
  className = "h-10 w-16",
  color = "var(--sc-accent)",
}: SoundCloudWaveIconProps) {
  return (
    <svg
      viewBox="0 0 120 60"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="6" y="34" width="3.5" height="14" rx="1.75" fill={color} />
      <rect x="13" y="29" width="3.5" height="21" rx="1.75" fill={color} />
      <rect x="20" y="24" width="3.5" height="26" rx="1.75" fill={color} />
      <rect x="27" y="27" width="3.5" height="23" rx="1.75" fill={color} />
      <rect x="34" y="18" width="3.5" height="32" rx="1.75" fill={color} />
      <rect x="41" y="21" width="3.5" height="29" rx="1.75" fill={color} />
      <rect x="48" y="14" width="3.5" height="36" rx="1.75" fill={color} />
      <path
        d="M55 50V14.5C58.8 11.4 63.7 9.5 69 9.5C80.5 9.5 90 18.2 91.2 29.3C92.4 28.9 93.7 28.7 95 28.7C103.3 28.7 110 33.8 110 39.9C110 45.7 104.2 50 96.5 50H55Z"
        fill={color}
      />
    </svg>
  );
}

export function VerifiedBadge({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <span
      className={`bg-accent inline-flex shrink-0 items-center justify-center rounded-full text-white ${className}`}
      title="Artista verificado"
    >
      <Check className="h-[68%] w-[68%]" strokeWidth={3.5} />
    </span>
  );
}

export function EqualizerBars({
  playing = true,
  color = "var(--sc-accent)",
}: {
  playing?: boolean;
  color?: string;
}) {
  return (
    <span
      className="inline-flex h-4 w-4 items-end justify-center gap-[2px]"
      aria-hidden="true"
    >
      <span
        style={{ backgroundColor: color }}
        className={`w-[2.5px] rounded-full ${playing ? "eq-bar-1" : "h-[6px]"}`}
      />
      <span
        style={{ backgroundColor: color }}
        className={`w-[2.5px] rounded-full ${playing ? "eq-bar-2" : "h-[11px]"}`}
      />
      <span
        style={{ backgroundColor: color }}
        className={`w-[2.5px] rounded-full ${playing ? "eq-bar-3" : "h-[8px]"}`}
      />
    </span>
  );
}
