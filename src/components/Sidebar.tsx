import { Heart, Home, Library, ListMusic, Plus, Search, Settings } from "lucide-react";
import appLogo from "../assets/app-logo.png";
import { useI18n } from "../i18n/useI18n";
import type { TranslationKey } from "../i18n";
import {
  formatTrackCount,
  resolveMediaSrc,
  resolveThumbnailSrc,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { ActiveView } from "../types/music";

const NAV_ITEMS: { id: ActiveView; labelKey: TranslationKey; icon: typeof Home }[] = [
  { id: "home", labelKey: "nav.home", icon: Home },
  { id: "library", labelKey: "nav.library", icon: Library },
  { id: "liked", labelKey: "nav.liked", icon: Heart },
];

export function Sidebar() {
  const { t } = useI18n();
  const activeView = usePlayerStore((state) => state.activeView);
  const selectedPlaylistId = usePlayerStore((state) => state.selectedPlaylistId);
  const playlists = usePlayerStore((state) => state.playlists);
  const likedCount = usePlayerStore((state) => state.likedTracks.length);

  const setActiveView = usePlayerStore((state) => state.setActiveView);
  const openPlaylist = usePlayerStore((state) => state.openPlaylist);
  const openCreateModal = usePlayerStore((state) => state.openCreateModal);

  return (
    <>
      {/* Sidebar desktop */}
      <aside
        data-liquid-panel="sidebar"
        className="bodo-sidebar app-chrome hidden md:flex w-[236px] shrink-0 flex-col border-r"
      >
        {/* Marca compacta alineada con TopBar (64px) */}
        <button
          type="button"
          onClick={() => setActiveView("home")}
          className="flex h-16 shrink-0 items-center gap-2.5 px-4 text-left transition-opacity hover:opacity-90 active:opacity-80"
          title={t("nav.home")}
        >
          <img
            src={appLogo}
            alt="Bodo"
            className="h-[34px] w-[34px] shrink-0 object-contain"
          />
          <span className="truncate text-[15px] font-bold tracking-tight text-white">
            Bodo
          </span>
        </button>

        {/* Navegación principal */}
        <nav className="flex flex-col gap-0.5 px-2.5 pt-1" aria-label="Principal">
          {NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
            const label = t(labelKey);
            const isActive = activeView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveView(id)}
                className={`group relative flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-[13.5px] font-medium transition-all duration-200 active:scale-[0.985] ${
                  isActive
                    ? "nav-active-pill text-white"
                    : "text-zinc-400 hover:bg-white/[0.045] hover:text-zinc-100"
                }`}
              >
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 transition-transform duration-200 ${
                    isActive
                      ? "text-white"
                      : "text-zinc-400 group-hover:scale-105 group-hover:text-zinc-100"
                  }`}
                  fill={id === "home" && isActive ? "currentColor" : "none"}
                />
                <span className="truncate">{label}</span>
                {id === "liked" && likedCount > 0 && (
                  <span className="ml-auto text-[11px] tabular-nums text-zinc-500">
                    {likedCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mx-4 my-3.5 h-px bg-white/[0.06]" />

        {/* Cabecera Playlists con botón único + */}
        <div className="mb-2 flex items-center justify-between px-4">
          <span className="text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
            {t("nav.playlistsHeader")}
          </span>
          <button
            type="button"
            onClick={() => openCreateModal("menu")}
            title={t("nav.newPlaylistShortcut")}
            aria-label={t("nav.newPlaylist")}
            className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition hover:bg-white/[0.08] hover:text-white active:scale-95"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 pb-4">
          {playlists.length === 0 ? (
            <div className="mx-1.5 rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] p-3.5 text-center">
              <p className="text-[12px] font-medium text-zinc-300">
                {t("nav.emptyPlaylistsTitle")}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                {t("nav.emptyPlaylistsBody")}
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {playlists.map((pl) => {
                const isSelected =
                  activeView === "playlist" && selectedPlaylistId === pl.id;
                const art = resolveThumbnailSrc(pl.artworkUrl);
                const fullArt = resolveMediaSrc(pl.artworkUrl);
                return (
                  <li key={pl.id}>
                    <button
                      type="button"
                      onClick={() => openPlaylist(pl.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-all duration-150 active:scale-[0.985] ${
                        isSelected
                          ? "bg-white/[0.09] text-white"
                          : "text-zinc-300 hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-zinc-800 ring-1 ring-white/[0.06]">
                        {art ? (
                          <img
                            src={art}
                            alt={pl.name}
                            width={36}
                            height={36}
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              if (fullArt && e.currentTarget.src !== fullArt) {
                                e.currentTarget.src = fullArt;
                              }
                            }}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ListMusic className="h-4 w-4 text-zinc-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-medium leading-tight">
                          {pl.name}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                          {formatTrackCount(pl.tracks.length)}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </>
  );
}

const MOBILE_NAV_ITEMS: { id: ActiveView; labelKey: TranslationKey; icon: typeof Home }[] = [
  { id: "home", labelKey: "nav.home", icon: Home },
  { id: "search", labelKey: "nav.search", icon: Search },
  { id: "library", labelKey: "nav.libraryShort", icon: Library },
  { id: "liked", labelKey: "nav.liked", icon: Heart },
  { id: "settings", labelKey: "nav.settings", icon: Settings },
];

export function MobileBottomNav() {
  const { t } = useI18n();
  const activeView = usePlayerStore((state) => state.activeView);
  const settingsTab = usePlayerStore((state) => state.settingsTab);
  const playlistsCount = usePlayerStore((state) => state.playlists.length);
  const likedCount = usePlayerStore((state) => state.likedTracks.length);
  const setActiveView = usePlayerStore((state) => state.setActiveView);
  const openSettings = usePlayerStore((state) => state.openSettings);

  return (
    <nav
      className="bodo-mobile-nav app-chrome flex md:hidden shrink-0 items-center justify-around border-t px-1.5 py-1.5 backdrop-blur-xl"
      aria-label="Navegación móvil"
    >
      {MOBILE_NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
        const label = t(labelKey);
        const isActive =
          activeView === id || (id === "library" && activeView === "playlist");
        return (
          <button
            key={id}
            type="button"
            onClick={() => {
              if (id === "settings") {
                const defaultTab =
                  playlistsCount === 0 && likedCount === 0
                    ? "sync"
                    : settingsTab || "audio";
                openSettings(defaultTab);
              } else {
                setActiveView(id);
              }
            }}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold transition active:scale-95 ${
              isActive ? "text-white" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                isActive ? "accent-soft-bg text-accent-soft" : ""
              }`}
            >
              <Icon
                className="h-[18px] w-[18px]"
                fill={
                  (id === "home" || id === "liked") && isActive
                    ? "currentColor"
                    : "none"
                }
              />
            </span>
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
