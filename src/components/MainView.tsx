import { Compass, Heart, Search, Waves } from "lucide-react";
import { usePlayerStore } from "../stores/usePlayerStore";

export function MainView() {
  const activeView = usePlayerStore((state) => state.activeView);
  const searchQuery = usePlayerStore((state) => state.searchQuery);
  const setSearchQuery = usePlayerStore((state) => state.setSearchQuery);
  const setActiveView = usePlayerStore((state) => state.setActiveView);

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col p-2 pb-0 md:pl-0">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-gradient-to-b from-zinc-900 via-zinc-900/95 to-zinc-950">
        {/* Barra superior */}
        <header className="flex items-center gap-3 border-b border-zinc-800/60 px-5 py-3.5">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                if (activeView !== "search") {
                  setActiveView("search");
                }
              }}
              placeholder="Buscar canciones, artistas o sets en SoundCloud..."
              className="w-full rounded-full bg-zinc-800/90 py-2 pr-4 pl-10 text-sm text-zinc-100 placeholder-zinc-400 outline-none ring-1 ring-transparent transition focus:bg-zinc-800 focus:ring-orange-500/70"
            />
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-950/60 px-3 py-1 text-[11px] font-medium text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Tauri v2 · Ultraligero
          </span>
        </header>

        {/* Contenido según vista */}
        <div className="flex-1 overflow-y-auto px-6 py-6">
          {activeView === "home" && (
            <section className="mx-auto flex h-full max-w-3xl flex-col justify-center gap-6">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-500/15 text-orange-400 ring-1 ring-orange-500/25">
                  <Waves className="h-6 w-6" />
                </div>
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-white">
                    Bienvenido a BodoSoundcloud
                  </h1>
                  <p className="text-sm text-zinc-400">
                    Tu reproductor rápido y minimalista de SoundCloud para Windows y Android.
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-4">
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Compass className="h-4 w-4 text-orange-400" />
                    Motor listo para SoundCloud
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    El backend en Rust resolverá búsquedas y streams de audio directamente,
                    evitando bloqueos CORS y manteniendo el consumo de RAM al mínimo.
                  </p>
                </div>
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-4">
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Heart className="h-4 w-4 text-orange-400" />
                    Mismo código para Android
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Arquitectura preparada con Tauri v2 Mobile y diseño responsive para
                    reutilizar esta interfaz en la futura versión móvil.
                  </p>
                </div>
              </div>
            </section>
          )}

          {activeView === "search" && (
            <section className="mx-auto max-w-3xl">
              <h1 className="text-xl font-bold tracking-tight text-white">
                Buscar
              </h1>
              <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-16 text-center">
                <Search className="mb-3 h-8 w-8 text-zinc-600" />
                {searchQuery.trim() ? (
                  <>
                    <p className="text-sm font-medium text-zinc-200">
                      Buscando “{searchQuery.trim()}”
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-zinc-500">
                      La integración con la API/resolución de SoundCloud se conectará en el
                      siguiente paso.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-zinc-200">
                      Encuentra tu próxima canción
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-zinc-500">
                      Escribe un artista, canción o enlace de SoundCloud en la barra superior.
                    </p>
                  </>
                )}
              </div>
            </section>
          )}

          {activeView === "library" && (
            <section className="mx-auto max-w-3xl">
              <h1 className="text-xl font-bold tracking-tight text-white">
                Tu Biblioteca
              </h1>
              <div className="mt-6 flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 px-6 py-16 text-center">
                <Heart className="mb-3 h-8 w-8 text-zinc-600" />
                <p className="text-sm font-medium text-zinc-200">
                  Tu biblioteca está vacía
                </p>
                <p className="mt-1 max-w-sm text-xs text-zinc-500">
                  Aquí aparecerán tus pistas con me gusta, historial reciente y playlists
                  locales.
                </p>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
