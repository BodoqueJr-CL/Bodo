import { Check, FolderPlus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { Track } from "../types/music";

interface AddToPlaylistMenuProps {
  track: Track;
}

export function AddToPlaylistMenu({ track }: AddToPlaylistMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [openDown, setOpenDown] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const playlists = usePlayerStore((state) => state.playlists);
  const addTrackToPlaylist = usePlayerStore((state) => state.addTrackToPlaylist);
  const removeTrackFromPlaylist = usePlayerStore(
    (state) => state.removeTrackFromPlaylist,
  );
  const setCreateModalOpen = usePlayerStore((state) => state.setCreateModalOpen);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  return (
    <div
      ref={containerRef}
      className="relative"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => {
          if (!open && containerRef.current) {
            setOpenDown(containerRef.current.getBoundingClientRect().top < 260);
          }
          setOpen((v) => !v);
        }}
        title={t("menu.addToPlaylist")}
        className={`rounded-full p-1.5 transition active:scale-90 ${
          open
            ? "accent-soft-bg text-accent-soft opacity-100"
            : "text-zinc-500 opacity-0 hover:text-white group-hover:opacity-100"
        }`}
      >
        <Plus className="h-4 w-4" />
      </button>

      {open && (
        <div
          className={`bodo-modal animate-modal-pop absolute right-0 z-30 w-56 overflow-hidden rounded-xl border border-white/[0.1] p-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl ${
            openDown ? "top-full mt-1.5" : "bottom-full mb-1.5"
          }`}
        >
          <p className="px-2.5 pt-1 pb-1.5 text-[10.5px] font-bold tracking-wider text-zinc-400 uppercase">
            {t("menu.addToPlaylist")}
          </p>

          {playlists.length > 0 ? (
            <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {playlists.map((pl) => {
                const alreadyIn = pl.tracks.some((t) => t.id === track.id);
                return (
                  <li key={pl.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (alreadyIn) {
                          removeTrackFromPlaylist(pl.id, track.id);
                        } else {
                          addTrackToPlaylist(pl.id, track);
                        }
                        setOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
                    >
                      <span className="truncate">{pl.name}</span>
                      {alreadyIn && (
                        <Check className="text-accent h-3.5 w-3.5 shrink-0" strokeWidth={3} />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-2.5 py-2 text-[12px] text-zinc-500">
              {t("menu.noPlaylists")}
            </p>
          )}

          <div className="my-1 h-px bg-white/[0.07]" />

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setCreateModalOpen(true);
            }}
            className="text-accent-soft flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-semibold transition hover:bg-white/[0.07]"
          >
            <FolderPlus className="h-3.5 w-3.5 shrink-0" />
            {t("nav.newPlaylist")}
          </button>
        </div>
      )}
    </div>
  );
}
