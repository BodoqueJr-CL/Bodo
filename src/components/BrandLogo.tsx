import { Check } from "lucide-react";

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
        className={`h-4 w-[2.5px] origin-bottom rounded-full ${playing ? "eq-bar-1" : "scale-y-[0.38]"}`}
      />
      <span
        style={{ backgroundColor: color }}
        className={`h-4 w-[2.5px] origin-bottom rounded-full ${playing ? "eq-bar-2" : "scale-y-[0.7]"}`}
      />
      <span
        style={{ backgroundColor: color }}
        className={`h-4 w-[2.5px] origin-bottom rounded-full ${playing ? "eq-bar-3" : "scale-y-[0.5]"}`}
      />
    </span>
  );
}
