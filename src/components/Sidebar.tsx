import { Home, Library, Music2, Plus, Search } from "lucide-react";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { ActiveView } from "../types/music";

const NAV_ITEMS: { id: ActiveView; label: string; icon: typeof Home }[] = [
  { id: "home", label: "Inicio", icon: Home },
  { id: "search", label: "Buscar", icon: Search },
  { id: "library", label: "Tu Biblioteca", icon: Library },
];

export function Sidebar() {
  const activeView = usePlayerStore((state) => state.activeView);
  const setActiveView = usePlayerStore((state) => state.setActiveView);
  const playlists = usePlayerStore((state) => state.playlists);

  return (
    <>
      {/* Sidebar desktop */}
      <aside className="app-chrome hidden md:flex w-60 shrink-0 flex-col gap-2 p-2 pb-0">
        <div className="rounded-xl bg-zinc-900/80 p-3">
          <div className="mb-4 flex items-center gap-2.5 px-2 pt-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500 text-zinc-950">
              <Music2 className="h-5 w-5" strokeWidth={2.5} />
            </div>
            <span className="truncate text-sm font-bold tracking-tight text-zinc-100">
              BodoSoundcloud
            </span>
          </div>

          <nav className="flex flex-col gap-1" aria-label="Principal">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const isActive = activeView === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveView(id)}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-zinc-800 text-white"
                      : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-100"
                  }`}
                >
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex min-h-0 flex-1 flex-col rounded-xl bg-zinc-900/80 p-3">
          <div className="mb-3 flex items-center justify-between px-2">
            <span className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
              Playlists
            </span>
            <button
              type="button"
              title="Crear playlist (próximamente)"
              disabled
              className="rounded-full p-1 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {playlists.length === 0 ? (
            <div className="flex flex-1 flex-col justify-center rounded-lg border border-dashed border-zinc-800 p-4 text-center">
              <p className="text-xs font-medium text-zinc-300">
                Sin playlists todavía
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                Guarda tus pistas y sets favoritos de SoundCloud aquí.
              </p>
            </div>
          ) : (
            <ul className="flex flex-1 flex-col gap-1 overflow-y-auto pr-1">
              {playlists.map((playlist) => (
                <li
                  key={playlist.id}
                  className="truncate rounded-md px-2 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800/60"
                >
                  {playlist.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Navegación compacta para pantallas pequeñas / Android */}
      <nav
        className="app-chrome flex md:hidden items-center justify-around border-b border-zinc-800/80 bg-zinc-900/90 px-2 py-2"
        aria-label="Navegación móvil"
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveView(id)}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                isActive
                  ? "bg-zinc-800 text-orange-400"
                  : "text-zinc-400 hover:text-zinc-100"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
