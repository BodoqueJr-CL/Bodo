import { Disc3, Play } from "lucide-react";
import type { CSSProperties } from "react";
import { useI18n } from "../i18n/useI18n";
import { formatPlayCount, formatTrackCount } from "../services/soundcloud";
import type { HomePlaylistCard } from "../types/music";
import { VerifiedBadge } from "./BrandLogo";

interface PlaylistCardProps {
  card: HomePlaylistCard;
  index?: number;
  onOpen: (card: HomePlaylistCard) => void;
  onPlay: (card: HomePlaylistCard) => void;
}

export function PlaylistCard({ card, index = 0, onOpen, onPlay }: PlaylistCardProps) {
  const { t } = useI18n();
  const meta =
    formatPlayCount(card.playbackCount) ||
    (card.trackCount ? formatTrackCount(card.trackCount) : "Playlist");

  return (
    <article
      onClick={() => onOpen(card)}
      style={{ "--stagger": Math.min(index, 6) } as CSSProperties}
      className="bodo-playlist-card animate-card-enter group m-0 sm:-m-2.5 flex cursor-pointer flex-col rounded-2xl p-1.5 sm:p-2.5 hover:-translate-y-1"
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/[0.06] transition-shadow duration-300 group-hover:shadow-xl group-hover:shadow-black/45">
        {card.artworkUrl ? (
          <img
            src={card.artworkUrl}
            alt={card.title}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900 text-zinc-600">
            <Disc3 className="h-10 w-10" />
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100" />

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPlay(card);
          }}
          aria-label={t("menu.playItem", { title: card.title })}
          className="bg-accent accent-shadow absolute right-2 bottom-2 sm:right-2.5 sm:bottom-2.5 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-white opacity-95 sm:opacity-0 sm:translate-y-2.5 sm:scale-90 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-110 active:scale-95 sm:group-hover:translate-y-0 sm:group-hover:scale-100 sm:group-hover:opacity-100"
        >
          <Play className="h-4 w-4 sm:h-4.5 sm:w-4.5 translate-x-0.5 fill-current" />
        </button>
      </div>

      <div className="mt-2.5 min-w-0 px-0.5">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate text-[13.5px] font-semibold text-zinc-100 transition-colors group-hover:text-white">
            {card.title}
          </h3>
          {card.creatorVerified && <VerifiedBadge className="h-3.5 w-3.5" />}
        </div>
        <p className="mt-0.5 truncate text-[12px] text-zinc-400">{card.creator}</p>
        <p className="mt-0.5 truncate text-[11px] text-zinc-500">{meta}</p>
      </div>
    </article>
  );
}
