import {
  ArrowRight,
  BookmarkPlus,
  Clock3,
  Disc3,
  Heart,
  Link2,
  ListMusic,
  ListPlus,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  formatDuration,
  formatPlayCount,
  formatTotalDuration,
  formatTrackCount,
  isSoundCloudUrl,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { Playlist, Track } from "../types/music";
import { EqualizerBars, VerifiedBadge } from "./BrandLogo";
import { HeroBanner } from "./HeroBanner";
import { PlaylistCard } from "./PlaylistCard";
import { SettingsView } from "./SettingsView";

interface TrackTableProps {
  tracks: Track[];
  onPlayTrack: (track: Track, index: number) => void;
  removablePlaylistId?: string;
}

function TrackTable({ tracks, onPlayTrack, removablePlaylistId }: TrackTableProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const likedTracks = usePlayerStore((state) => state.likedTracks);
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);
  const addToQueue = usePlayerStore((state) => state.addToQueue);
  const removeTrackFromPlaylist = usePlayerStore(
    (state) => state.removeTrackFromPlaylist,
  );

  return (
    <div className="flex flex-col gap-0.5">
      {/* Cabecera de columnas estilo Spotify */}
      <div className="mb-1 flex items-center gap-3 border-b border-white/[0.06] px-3 pb-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
        <span className="w-6 text-center">#</span>
        <span className="flex-1">Título</span>
        <span className="hidden lg:inline w-24 text-right">Reproducciones</span>
        <span className="w-[74px]" />
        <span className="flex w-11 justify-end">
          <Clock3 className="h-3.5 w-3.5" />
        </span>
      </div>

      {tracks.map((track, idx) => {
        const isCurrent = currentTrack?.id === track.id;
        const isLiked = likedTracks.some((t) => t.id === track.id);
        return (
          <div
            key={`${track.id}-${idx}`}
            onClick={() => onPlayTrack(track, idx)}
            className={`track-row group flex cursor-pointer items-center gap-3 rounded-xl px-3 transition-all duration-150 ${
              isCurrent
                ? "queue-active-row"
                : "hover:bg-white/[0.055]"
            }`}
          >
            <div className="flex w-6 shrink-0 items-center justify-center text-[12px] tabular-nums text-zinc-500">
              {isCurrent ? (
                <EqualizerBars playing={isPlaying} />
              ) : (
                <>
                  <span className="group-hover:hidden">{idx + 1}</span>
                  <Play className="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
                </>
              )}
            </div>

            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.06]">
              {track.artworkUrl ? (
                <img
                  src={track.artworkUrl}
                  alt={track.title}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Disc3 className="h-4 w-4 text-zinc-500" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p
                className={`truncate text-[13.5px] font-medium ${
                  isCurrent ? "text-accent-soft" : "text-zinc-100"
                }`}
              >
                {track.title}
              </p>
              <div className="flex items-center gap-1.5">
                <p className="truncate text-[12px] text-zinc-400">{track.artist}</p>
                {track.artistVerified && <VerifiedBadge className="h-3 w-3" />}
              </div>
            </div>

            <span className="hidden lg:inline w-24 shrink-0 text-right text-[11.5px] tabular-nums text-zinc-500">
              {track.playbackCount
                ? formatPlayCount(track.playbackCount).replace(" reproducciones", "")
                : "—"}
            </span>

            <div className="flex w-[74px] items-center justify-end gap-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLikeTrack(track);
                }}
                title={isLiked ? "Quitar de Me gusta" : "Añadir a Me gusta"}
                className={`rounded-full p-1.5 transition active:scale-90 ${
                  isLiked
                    ? "text-accent"
                    : "text-zinc-500 opacity-0 hover:text-white group-hover:opacity-100"
                }`}
              >
                <Heart className="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  addToQueue(track);
                }}
                title="Añadir a la cola"
                className="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-white group-hover:opacity-100"
              >
                <ListPlus className="h-4 w-4" />
              </button>

              {removablePlaylistId && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeTrackFromPlaylist(removablePlaylistId, track.id);
                  }}
                  title="Quitar de la playlist"
                  className="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-red-400 group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <span className="w-11 shrink-0 text-right text-[12px] tabular-nums text-zinc-400">
              {formatDuration(track.durationMs)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function HomeSkeletonSection({ title }: { title: string }) {
  return (
    <section>
      <div className="mb-3.5 flex items-center justify-between">
        <h2 className="text-[19px] font-bold tracking-tight text-white">{title}</h2>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <div className="skeleton-shimmer aspect-square w-full rounded-xl" />
            <div className="skeleton-shimmer h-3.5 w-3/4 rounded" />
            <div className="skeleton-shimmer h-3 w-1/2 rounded" />
          </div>
        ))}
      </div>
    </section>
  );
}

function PlaylistDetailView({ playlist }: { playlist: Playlist }) {
  const [filterText, setFilterText] = useState("");
  const isSyncingPlaylistId = usePlayerStore((state) => state.isSyncingPlaylistId);
  const isLoadingRemotePlaylist = usePlayerStore(
    (state) => state.isLoadingRemotePlaylist,
  );
  const ambientGlow = usePlayerStore((state) => state.settings.ambientGlow);
  const playPlaylist = usePlayerStore((state) => state.playPlaylist);
  const syncPlaylist = usePlayerStore((state) => state.syncPlaylist);
  const deletePlaylist = usePlayerStore((state) => state.deletePlaylist);
  const saveRemotePreviewToLibrary = usePlayerStore(
    (state) => state.saveRemotePreviewToLibrary,
  );

  const isSyncing = isSyncingPlaylistId === playlist.id;
  const totalMs = playlist.tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0);

  const filteredTracks = filterText.trim()
    ? playlist.tracks.filter(
        (t) =>
          t.title.toLowerCase().includes(filterText.toLowerCase()) ||
          t.artist.toLowerCase().includes(filterText.toLowerCase()),
      )
    : playlist.tracks;

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* Cabecera de playlist con halo ambiental */}
      <div className="relative flex flex-col sm:flex-row items-start sm:items-end gap-6 overflow-hidden rounded-2xl bg-[#14151c] p-6 ring-1 ring-white/[0.06]">
        {ambientGlow && playlist.artworkUrl && (
          <div
            className="pointer-events-none absolute -inset-6 scale-110 bg-cover bg-center opacity-28 blur-3xl transition-opacity duration-500"
            style={{ backgroundImage: `url(${playlist.artworkUrl})` }}
          />
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111218]/90 via-[#111218]/55 to-transparent" />

        <div className="relative z-10 flex h-40 w-40 sm:h-44 sm:w-44 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-zinc-800 shadow-2xl ring-1 ring-white/15">
          {playlist.artworkUrl ? (
            <img
              src={playlist.artworkUrl}
              alt={playlist.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <ListMusic className="h-14 w-14 text-zinc-600" />
          )}
        </div>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col gap-2">
          <span className="text-accent-soft text-[11px] font-bold tracking-[0.14em] uppercase">
            {playlist.isRemotePreview
              ? "Playlist de SoundCloud"
              : playlist.isImported
                ? "Playlist importada"
                : "Playlist local"}
          </span>
          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            {playlist.name}
          </h1>
          {playlist.description && (
            <p className="line-clamp-2 max-w-2xl text-[13px] text-zinc-200/80">
              {playlist.description}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-zinc-200">
            <span className="inline-flex items-center gap-1 font-semibold text-white">
              {playlist.creator || "SoundCloud"}
              {playlist.creatorVerified && <VerifiedBadge className="h-3.5 w-3.5" />}
            </span>
            <span className="text-zinc-400">·</span>
            <span>{formatTrackCount(playlist.tracks.length)}</span>
            {totalMs > 0 && (
              <>
                <span className="text-zinc-400">·</span>
                <span className="text-zinc-300">{formatTotalDuration(totalMs)}</span>
              </>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={playlist.tracks.length === 0}
              onClick={() => playPlaylist(playlist, 0, false)}
              className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition-all hover:scale-[1.03] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="h-4 w-4 fill-current" />
              Reproducir
            </button>

            <button
              type="button"
              disabled={playlist.tracks.length === 0}
              onClick={() => playPlaylist(playlist, 0, true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-white backdrop-blur transition hover:bg-white/[0.16] active:scale-[0.97] disabled:opacity-50"
            >
              <Shuffle className="h-3.5 w-3.5" />
              Aleatorio
            </button>

            {playlist.isRemotePreview ? (
              <button
                type="button"
                disabled={playlist.tracks.length === 0}
                onClick={saveRemotePreviewToLibrary}
                className="accent-soft-bg accent-border text-accent-soft inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[12.5px] font-semibold transition hover:text-white disabled:opacity-50"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                Guardar en Biblioteca
              </button>
            ) : (
              <>
                {playlist.sourceUrl && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => void syncPlaylist(playlist.id)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 backdrop-blur transition hover:bg-white/[0.16] disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`}
                    />
                    {isSyncing ? "Sincronizando..." : "Sincronizar"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => deletePlaylist(playlist.id)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-2 text-[12.5px] font-medium text-zinc-300 backdrop-blur transition hover:bg-red-500/20 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Eliminar
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Filtro rápido */}
      {playlist.tracks.length > 0 && (
        <div className="relative max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filtrar en esta playlist..."
            className="h-9 w-full rounded-full bg-[#171820] pr-3 pl-9 text-[12.5px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none transition focus:ring-[var(--sc-accent)]/50"
          />
        </div>
      )}

      {/* Lista de pistas */}
      {isLoadingRemotePlaylist && playlist.tracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-zinc-400">
          <Loader2 className="text-accent h-7 w-7 animate-spin" />
          <p className="text-[13px]">Cargando todas las canciones desde SoundCloud...</p>
        </div>
      ) : filteredTracks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-14 text-center">
          <ListMusic className="mx-auto mb-2.5 h-8 w-8 text-zinc-600" />
          <p className="text-[13.5px] font-medium text-zinc-300">
            {filterText
              ? "No hay canciones que coincidan con el filtro"
              : "Esta playlist todavía no tiene canciones"}
          </p>
        </div>
      ) : (
        <TrackTable
          tracks={filteredTracks}
          removablePlaylistId={playlist.isRemotePreview ? undefined : playlist.id}
          onPlayTrack={(track) => {
            const realIndex = playlist.tracks.findIndex((t) => t.id === track.id);
            playPlaylist(playlist, realIndex >= 0 ? realIndex : 0, false);
          }}
        />
      )}
    </div>
  );
}

export function MainView() {
  const activeView = usePlayerStore((state) => state.activeView);
  const selectedPlaylistId = usePlayerStore((state) => state.selectedPlaylistId);
  const remotePreviewPlaylist = usePlayerStore(
    (state) => state.remotePreviewPlaylist,
  );
  const homeSections = usePlayerStore((state) => state.homeSections);
  const isLoadingHome = usePlayerStore((state) => state.isLoadingHome);
  const homeError = usePlayerStore((state) => state.homeError);
  const searchQuery = usePlayerStore((state) => state.searchQuery);
  const searchResults = usePlayerStore((state) => state.searchResults);
  const isSearching = usePlayerStore((state) => state.isSearching);
  const searchError = usePlayerStore((state) => state.searchError);
  const playlists = usePlayerStore((state) => state.playlists);
  const likedTracks = usePlayerStore((state) => state.likedTracks);

  const loadHomeFeed = usePlayerStore((state) => state.loadHomeFeed);
  const setActiveView = usePlayerStore((state) => state.setActiveView);
  const openPlaylist = usePlayerStore((state) => state.openPlaylist);
  const openRemotePlaylistCard = usePlayerStore(
    (state) => state.openRemotePlaylistCard,
  );
  const playRemotePlaylistCard = usePlayerStore(
    (state) => state.playRemotePlaylistCard,
  );
  const playTrack = usePlayerStore((state) => state.playTrack);
  const importFromUrl = usePlayerStore((state) => state.importFromUrl);
  const setImportModalOpen = usePlayerStore((state) => state.setImportModalOpen);
  const setCreateModalOpen = usePlayerStore((state) => state.setCreateModalOpen);

  const selectedPlaylist =
    playlists.find((p) => p.id === selectedPlaylistId) ??
    (remotePreviewPlaylist?.id === selectedPlaylistId
      ? remotePreviewPlaylist
      : null);

  const viewKey = `${activeView}-${selectedPlaylistId ?? "root"}`;

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-[#0c0d10] px-6 py-5">
      <div key={viewKey} className="animate-view-enter flex flex-col">
        {/* VISTA INICIO */}
        {activeView === "home" && (
          <div className="flex flex-col gap-7 pb-8">
            <HeroBanner />

            {homeError && !isLoadingHome && (
              <div className="flex items-center justify-between gap-4 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
                <span>{homeError}</span>
                <button
                  type="button"
                  onClick={() => void loadHomeFeed(true)}
                  className="shrink-0 rounded-full bg-red-500/20 px-3.5 py-1 text-[12px] font-semibold text-white hover:bg-red-500/30"
                >
                  Reintentar
                </button>
              </div>
            )}

            <div id="home-recommendations" className="flex flex-col gap-8">
              {isLoadingHome ? (
                <>
                  <HomeSkeletonSection title="Recomendado para ti" />
                  <HomeSkeletonSection title="Más como esto" />
                </>
              ) : (
                homeSections.slice(0, 4).map((section) => (
                  <section key={section.id}>
                    <div className="mb-4 flex items-center justify-between">
                      <h2 className="text-[19px] font-bold tracking-tight text-white">
                        {section.title}
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveView("search")}
                        className="inline-flex items-center gap-1 text-[12px] font-medium text-zinc-400 transition hover:text-white"
                      >
                        <span>Ver todo</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                      {section.items.slice(0, 5).map((card, idx) => (
                        <PlaylistCard
                          key={card.id}
                          card={card}
                          index={idx}
                          onOpen={(c) => void openRemotePlaylistCard(c)}
                          onPlay={(c) => void playRemotePlaylistCard(c)}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          </div>
        )}

        {/* VISTA BUSCAR */}
        {activeView === "search" && (
          <div className="flex flex-col gap-6 pb-8">
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-bold tracking-tight text-white">
                {searchQuery.trim()
                  ? `Resultados para “${searchQuery.trim()}”`
                  : "Buscar en SoundCloud"}
              </h1>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3.5 py-1.5 text-[12px] font-medium text-zinc-200 transition hover:bg-white/[0.12]"
              >
                <Link2 className="text-accent h-3.5 w-3.5" />
                Importar por link
              </button>
            </div>

            {isSoundCloudUrl(searchQuery) && (
              <div className="accent-soft-bg accent-border flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-white">
                    Detectamos un enlace de SoundCloud
                  </p>
                  <p className="truncate text-[12px] text-zinc-300">{searchQuery}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void importFromUrl(searchQuery)}
                  className="bg-accent shrink-0 rounded-full px-4 py-1.5 text-[12.5px] font-bold text-white"
                >
                  Importar ahora
                </button>
              </div>
            )}

            {isSearching && (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-zinc-400">
                <Loader2 className="text-accent h-7 w-7 animate-spin" />
                <p className="text-[13px]">Buscando en SoundCloud...</p>
              </div>
            )}

            {searchError && !isSearching && (
              <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
                {searchError}
              </div>
            )}

            {!isSearching && !searchResults && !searchError && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
                <Search className="mb-3 h-9 w-9 text-zinc-600" />
                <p className="text-[14px] font-semibold text-zinc-200">
                  Encuentra canciones, artistas o playlists
                </p>
                <p className="mt-1 max-w-sm text-[12.5px] text-zinc-500">
                  También puedes pegar directamente el link de una playlist de SoundCloud en
                  la barra superior para importarla completa.
                </p>
              </div>
            )}

            {!isSearching && searchResults && (
              <>
                {searchResults.playlists.length > 0 && (
                  <section>
                    <h2 className="mb-4 text-[17px] font-bold text-white">Playlists</h2>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                      {searchResults.playlists.slice(0, 5).map((card, idx) => (
                        <PlaylistCard
                          key={card.id}
                          card={card}
                          index={idx}
                          onOpen={(c) => void openRemotePlaylistCard(c)}
                          onPlay={(c) => void playRemotePlaylistCard(c)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {searchResults.tracks.length > 0 && (
                  <section>
                    <h2 className="mb-3 text-[17px] font-bold text-white">Canciones</h2>
                    <TrackTable
                      tracks={searchResults.tracks}
                      onPlayTrack={(track) => playTrack(track, searchResults.tracks)}
                    />
                  </section>
                )}

                {searchResults.tracks.length === 0 &&
                  searchResults.playlists.length === 0 && (
                    <p className="py-12 text-center text-[13.5px] text-zinc-400">
                      No encontramos resultados para “{searchQuery}”.
                    </p>
                  )}
              </>
            )}
          </div>
        )}

        {/* VISTA TU BIBLIOTECA */}
        {activeView === "library" && (
          <div className="flex flex-col gap-6 pb-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  Tu Biblioteca
                </h1>
                <p className="mt-0.5 text-[13px] text-zinc-400">
                  Tus playlists locales e importadas de SoundCloud.
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14]"
                >
                  <Plus className="h-4 w-4" />
                  Crear playlist
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97]"
                >
                  <Link2 className="h-4 w-4" />
                  Importar playlist con link
                </button>
              </div>
            </div>

            {playlists.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
                <div className="accent-soft-bg text-accent-soft mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
                  <Link2 className="h-7 w-7" />
                </div>
                <h2 className="text-[16px] font-bold text-white">
                  Importa tu primera playlist de SoundCloud
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] text-zinc-400">
                  Pega el enlace de cualquier playlist pública o privada (con token{" "}
                  <code className="rounded bg-white/10 px-1 py-0.5 text-[11px]">/s-...</code>)
                  y todas sus canciones se agregarán automáticamente aquí.
                </p>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="bg-accent accent-shadow mt-5 inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.97]"
                >
                  <Link2 className="h-4 w-4" />
                  Pegar link de playlist
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                {playlists.map((pl, idx) => (
                  <article
                    key={pl.id}
                    onClick={() => openPlaylist(pl.id)}
                    style={{ "--stagger": Math.min(idx, 8) } as React.CSSProperties}
                    className="animate-card-enter group -m-2.5 flex cursor-pointer flex-col rounded-2xl p-2.5 transition-all duration-200 hover:-translate-y-1 hover:bg-white/[0.045]"
                  >
                    <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[#181a22] ring-1 ring-white/[0.06] group-hover:shadow-xl group-hover:shadow-black/45">
                      {pl.artworkUrl ? (
                        <img
                          src={pl.artworkUrl}
                          alt={pl.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900 text-zinc-600">
                          <ListMusic className="h-10 w-10" />
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openPlaylist(pl.id);
                        }}
                        className="bg-accent accent-shadow absolute right-2.5 bottom-2.5 flex h-10 w-10 translate-y-2.5 scale-90 items-center justify-center rounded-full text-white opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100"
                      >
                        <Play className="h-4.5 w-4.5 translate-x-0.5 fill-current" />
                      </button>
                    </div>
                    <div className="mt-2.5 min-w-0 px-0.5">
                      <h3 className="truncate text-[13.5px] font-semibold text-zinc-100 group-hover:text-white">
                        {pl.name}
                      </h3>
                      <p className="mt-0.5 truncate text-[12px] text-zinc-400">
                        {pl.isImported ? `SoundCloud · ${pl.creator || ""}` : "Local"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        {formatTrackCount(pl.tracks.length)}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* VISTA ME GUSTA */}
        {activeView === "liked" && (
          <div className="flex flex-col gap-6 pb-8">
            <div className="relative flex items-end gap-5 overflow-hidden rounded-2xl bg-gradient-to-br from-[rgba(var(--sc-accent-rgb),0.38)] via-[#27161e] to-[#121318] p-6 ring-1 ring-white/[0.06]">
              <div
                className="flex h-36 w-36 shrink-0 items-center justify-center rounded-xl text-white shadow-2xl"
                style={{
                  background:
                    "linear-gradient(135deg, var(--sc-accent) 0%, #8f1d2c 100%)",
                }}
              >
                <Heart className="h-14 w-14 fill-current" />
              </div>
              <div className="flex flex-col gap-2">
                <span className="text-accent-soft text-[11px] font-bold tracking-[0.14em] uppercase">
                  Colección
                </span>
                <h1 className="text-3xl font-extrabold tracking-tight text-white">
                  Me gusta
                </h1>
                <p className="text-[13px] text-zinc-200">
                  {formatTrackCount(likedTracks.length)}
                </p>
                {likedTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => playTrack(likedTracks[0], likedTracks)}
                    className="bg-accent accent-shadow mt-1 inline-flex w-fit items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition hover:scale-[1.03] active:scale-[0.97]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Reproducir todo
                  </button>
                )}
              </div>
            </div>

            {likedTracks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
                <Heart className="mx-auto mb-2.5 h-8 w-8 text-zinc-600" />
                <p className="text-[13.5px] font-medium text-zinc-300">
                  Aún no tienes canciones en Me gusta
                </p>
                <p className="mt-1 text-[12px] text-zinc-500">
                  Pulsa el corazón en cualquier canción para guardarla aquí.
                </p>
              </div>
            ) : (
              <TrackTable
                tracks={likedTracks}
                onPlayTrack={(track) => playTrack(track, likedTracks)}
              />
            )}
          </div>
        )}

        {/* VISTA DETALLE DE PLAYLIST */}
        {activeView === "playlist" && selectedPlaylist && (
          <PlaylistDetailView playlist={selectedPlaylist} />
        )}

        {/* VISTA AJUSTES */}
        {activeView === "settings" && <SettingsView />}
      </div>
    </main>
  );
}
