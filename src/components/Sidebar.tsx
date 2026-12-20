import {
  ArrowRight,
  Heart,
  Home,
  Library,
  Link2,
  ListMusic,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import { formatTrackCount } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { ActiveView } from "../types/music";
import { SoundCloudWaveIcon } from "./BrandLogo";

const NAV_ITEMS: { id: ActiveView; label: string; icon: typeof Home }[] = [
  { id: "home", label: "Inicio", icon: Home },
  { id: "search", label: "Buscar", icon: Search },
  { id: "library", label: "Tu Biblioteca", icon: Library },
  { id: "liked", label: "Me gusta", icon: Heart },
];

export function Sidebar() {
  const activeView = usePlayerStore((state) => state.activeView);
  const selectedPlaylistId = usePlayerStore((state) => state.selectedPlaylistId);
  const playlists = usePlayerStore((state) => state.playlists);
  const likedCount = usePlayerStore((state) => state.likedTracks.length);

  const setActiveView = usePlayerStore((state) => state.setActiveView);
  const openPlaylist = usePlayerStore((state) => state.openPlaylist);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const setImportModalOpen = usePlayerStore((state) => state.setImportModalOpen);
  const setCreateModalOpen = usePlayerStore((state) => state.setCreateModalOpen);

  return (
    <>
      {/* Sidebar desktop */}
      <aside className="app-chrome hidden md:flex w-[238px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0e0f13]">
        {/* Logo superior */}
        <button
          type="button"
          onClick={() => setActiveView("home")}
          className="flex flex-col items-center gap-0.5 px-4 pt-5 pb-4 transition-opacity hover:opacity-90 active:scale-[0.98]"
        >
          <SoundCloudWaveIcon className="h-9 w-16" color="var(--sc-accent)" />
          <span className="text-[11px] font-extrabold tracking-[0.18em] text-white">
            SOUNDCLOUD
          </span>
        </button>

        {/* Navegación principal */}
        <nav className="flex flex-col gap-0.5 px-2.5" aria-label="Principal">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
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
                {isActive && (
                  <span className="bg-accent absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r-full transition-all duration-200" />
                )}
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

        <div className="mx-4 my-3 h-px bg-white/[0.06]" />

        {/* Acciones de playlists */}
        <div className="flex flex-col gap-0.5 px-2.5">
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="group flex items-center gap-3 rounded-lg px-3.5 py-2 text-[13.5px] font-medium text-zinc-300 transition-all hover:bg-white/[0.05] hover:text-white active:scale-[0.985]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full border border-zinc-500 text-zinc-300 transition-colors group-hover:border-white group-hover:text-white">
              <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
            </span>
            <span>Crear playlist</span>
          </button>

          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="group flex items-center gap-3 rounded-lg px-3.5 py-2 text-[13.5px] font-medium text-zinc-300 transition-all hover:bg-white/[0.05] hover:text-white active:scale-[0.985]"
          >
            <span className="accent-soft-bg text-accent-soft flex h-5 w-5 items-center justify-center rounded-full transition-transform group-hover:scale-105">
              <Link2 className="h-3 w-3" strokeWidth={2.5} />
            </span>
            <span className="truncate">Importar con link</span>
          </button>
        </div>

        <div className="mx-4 my-3 h-px bg-white/[0.06]" />

        {/* Sección Playlists */}
        <div className="mb-2 flex items-center justify-between px-5">
          <span className="text-[12px] font-semibold tracking-wide text-zinc-300">
            Playlists
          </span>
          <button
            type="button"
            onClick={() => setActiveView("library")}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 transition hover:text-zinc-200"
          >
            <span>Ver todo</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 pb-2">
          {playlists.length === 0 ? (
            <div className="mx-1.5 rounded-xl border border-dashed border-white/[0.1] bg-white/[0.02] p-3.5 text-center">
              <p className="text-[12px] font-medium text-zinc-300">
                Sin playlists aún
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Importa tus playlists de SoundCloud pegando su enlace.
              </p>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="bg-accent mt-2.5 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-white transition active:scale-95"
              >
                <Link2 className="h-3 w-3" />
                Importar
              </button>
            </div>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {playlists.map((pl) => {
                const isSelected =
                  activeView === "playlist" && selectedPlaylistId === pl.id;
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
                        {pl.artworkUrl ? (
                          <img
                            src={pl.artworkUrl}
                            alt={pl.name}
                            loading="lazy"
                            decoding="async"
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

        {/* Footer limpio con acceso directo a Ajustes */}
        <div className="border-t border-white/[0.06] p-2.5">
          <button
            type="button"
            onClick={() => openSettings("audio")}
            className={`group relative flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-[13.5px] font-medium transition-all duration-200 active:scale-[0.985] ${
              activeView === "settings"
                ? "nav-active-pill text-white"
                : "text-zinc-400 hover:bg-white/[0.045] hover:text-zinc-100"
            }`}
          >
            {activeView === "settings" && (
              <span className="bg-accent absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r-full" />
            )}
            <Settings className="h-[18px] w-[18px] shrink-0 transition-transform duration-300 group-hover:rotate-45" />
            <span>Ajustes</span>
            <span className="ml-auto text-[10.5px] font-medium text-zinc-500">
              Ctrl+,
            </span>
          </button>
        </div>
      </aside>

      {/* Barra compacta móvil / Android */}
      <nav
        className="app-chrome flex md:hidden items-center justify-around border-b border-white/[0.06] bg-[#0e0f13] px-2 py-2"
        aria-label="Navegación móvil"
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveView(id)}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                isActive
                  ? "accent-soft-bg text-accent-soft"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => openSettings("audio")}
          className={`rounded-full p-1.5 transition ${
            activeView === "settings" ? "accent-soft-bg text-accent-soft" : "text-zinc-400"
          }`}
          aria-label="Ajustes"
        >
          <Settings className="h-4 w-4" />
        </button>
      </nav>
    </>
  );
}
