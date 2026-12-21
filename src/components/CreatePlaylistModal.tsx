import {
  ArrowLeft,
  ChevronRight,
  ClipboardPaste,
  Files,
  FolderOpen,
  ImagePlus,
  Link2,
  ListPlus,
  Loader2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  detectUrlPlatform,
  pickLocalAudioFiles,
  pickLocalAudioFolder,
  pickLocalImageFile,
  resolveMediaSrc,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { PlaylistCreateMode } from "../types/music";

const PLATFORM_PILLS = [
  {
    id: "spotify",
    label: "Spotify",
    activeClass: "bg-emerald-500/20 text-emerald-300 ring-emerald-500/45",
  },
  {
    id: "soundcloud",
    label: "SoundCloud",
    activeClass: "bg-[#ff5500]/20 text-[#ff8a4c] ring-[#ff5500]/45",
  },
  {
    id: "youtube",
    label: "YouTube",
    activeClass: "bg-red-500/20 text-red-300 ring-red-500/45",
  },
] as const;

function getFolderBaseName(folderPath: string): string {
  return folderPath.split(/[\\/]/).filter(Boolean).pop() ?? "";
}

export function CreatePlaylistModal() {
  const isOpen = usePlayerStore((state) => state.isCreateModalOpen);
  const initialMode = usePlayerStore((state) => state.createModalMode);
  const isImporting = usePlayerStore((state) => state.isImporting);
  const isImportingLocal = usePlayerStore((state) => state.isImportingLocal);
  const importError = usePlayerStore((state) => state.importError);
  const importProgress = usePlayerStore((state) => state.importProgress);

  const setCreateModalOpen = usePlayerStore((state) => state.setCreateModalOpen);
  const importFromUrl = usePlayerStore((state) => state.importFromUrl);
  const createCustomPlaylist = usePlayerStore(
    (state) => state.createCustomPlaylist,
  );

  const [mode, setMode] = useState<PlaylistCreateMode>("menu");
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [coverPath, setCoverPath] = useState<string | null>(null);
  const [localFolderPath, setLocalFolderPath] = useState<string | null>(null);
  const [localFiles, setLocalFiles] = useState<string[]>([]);

  const isBusy = isImporting || isImportingLocal;

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) {
        setUrl("");
        setName("");
        setDescription("");
        setCoverPath(null);
        setLocalFolderPath(null);
        setLocalFiles([]);
        setCreateModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isBusy, setCreateModalOpen]);

  if (!isOpen) return null;

  const resetForm = () => {
    setUrl("");
    setName("");
    setDescription("");
    setCoverPath(null);
    setLocalFolderPath(null);
    setLocalFiles([]);
  };

  const handleClose = () => {
    if (isBusy) return;
    resetForm();
    setCreateModalOpen(false);
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setUrl(text.trim());
      }
    } catch {
      // Clipboard API may be denied; user can paste manually with Ctrl+V.
    }
  };

  const handlePickFolder = async () => {
    const folders = await pickLocalAudioFolder();
    if (folders.length === 0) return;
    const chosen = folders[0];
    setLocalFolderPath(chosen);
    setLocalFiles([]);
    if (!name.trim()) {
      const base = getFolderBaseName(chosen);
      if (base) setName(base);
    }
  };

  const handlePickFiles = async () => {
    const files = await pickLocalAudioFiles();
    if (files.length === 0) return;
    setLocalFiles(files);
    setLocalFolderPath(null);
  };

  const handlePickCover = async () => {
    const img = await pickLocalImageFile();
    if (img) {
      setCoverPath(img);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    const ok = await importFromUrl(url);
    if (ok) {
      resetForm();
    }
  };

  const handleLocalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const paths = localFolderPath ? [localFolderPath] : localFiles;
    if (!name.trim() || paths.length === 0) return;
    const ok = await createCustomPlaylist({
      name,
      description,
      artworkUrl: coverPath,
      localPaths: paths,
      localFolderPath,
    });
    if (ok) {
      resetForm();
    }
  };

  const handleEmptySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const ok = await createCustomPlaylist({
      name,
      description,
      artworkUrl: coverPath,
    });
    if (ok) {
      resetForm();
    }
  };

  const detected = detectUrlPlatform(url);
  const coverPreview = resolveMediaSrc(coverPath);

  const progressPct =
    importProgress && importProgress.total > 0
      ? Math.round((importProgress.current / importProgress.total) * 100)
      : 0;

  const progressPlatformLabel =
    importProgress?.platform === "spotify"
      ? "Spotify"
      : importProgress?.platform === "youtube"
        ? "YouTube"
        : "SoundCloud";

  const hasLocalSelection = Boolean(localFolderPath) || localFiles.length > 0;

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        className="bodo-modal animate-modal-pop max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-white/[0.1] p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera común */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {mode !== "menu" ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setMode("menu")}
                title="Volver"
                aria-label="Volver al menú"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300 transition hover:bg-white/[0.12] hover:text-white disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : (
              <div className="accent-soft-bg text-accent-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                <ListPlus className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="truncate text-[16px] font-bold text-white">
                {mode === "menu"
                  ? "Nueva playlist"
                  : mode === "import"
                    ? "Importar desde enlace"
                    : mode === "local"
                      ? "Playlist de música local"
                      : "Playlist vacía"}
              </h2>
              <p className="truncate text-[12px] text-zinc-400">
                {mode === "menu"
                  ? "Elige cómo quieres empezar"
                  : mode === "import"
                    ? "Pega un link de Spotify, SoundCloud o YouTube"
                    : mode === "local"
                      ? "Selecciona una carpeta o archivos de audio"
                      : "Empieza desde cero con tu propia portada"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="Cerrar"
            className="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* MODO MENÚ PRINCIPAL */}
        {mode === "menu" && (
          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => setMode("import")}
              className="group flex items-center gap-3.5 rounded-xl bg-white/[0.03] p-3.5 text-left ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.065] hover:ring-emerald-500/40 active:scale-[0.99]"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/25">
                <Link2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold text-white">
                  Importar desde enlace
                </p>
                <p className="mt-0.5 text-[11.5px] text-zinc-400">
                  Spotify, SoundCloud o YouTube · playlists completas sin límite
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
            </button>

            <button
              type="button"
              onClick={() => setMode("local")}
              className="group flex items-center gap-3.5 rounded-xl bg-white/[0.03] p-3.5 text-left ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.065] hover:ring-amber-500/40 active:scale-[0.99]"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/25">
                <FolderOpen className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold text-white">
                  Música local
                </p>
                <p className="mt-0.5 text-[11.5px] text-zinc-400">
                  Elige una carpeta o archivos locales (MP3, FLAC, WAV, M4A...)
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
            </button>

            <button
              type="button"
              onClick={() => setMode("empty")}
              className="group flex items-center gap-3.5 rounded-xl bg-white/[0.03] p-3.5 text-left ring-1 ring-white/[0.07] transition-all hover:bg-white/[0.065] hover:ring-white/20 active:scale-[0.99]"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-zinc-200 ring-1 ring-white/[0.1]">
                <ListPlus className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold text-white">
                  Playlist vacía
                </p>
                <p className="mt-0.5 text-[11.5px] text-zinc-400">
                  Empieza desde cero con nombre, descripción y portada propia
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-200" />
            </button>
          </div>
        )}

        {/* MODO IMPORTAR ENLACE */}
        {mode === "import" && (
          <form onSubmit={(e) => void handleImportSubmit(e)} className="mt-4 flex flex-col gap-3">
            <div className="flex items-center gap-2">
              {PLATFORM_PILLS.map((pill) => {
                const isMatched = detected === pill.id;
                return (
                  <span
                    key={pill.id}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 transition-all duration-200 ${
                      isMatched
                        ? `${pill.activeClass} scale-105`
                        : "bg-white/[0.04] text-zinc-400 ring-white/[0.06]"
                    }`}
                  >
                    {pill.label}
                  </span>
                );
              })}
            </div>

            <div className="relative flex items-center">
              <input
                type="text"
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={isImporting}
                placeholder="https://open.spotify.com/playlist/... o link de YT / SC"
                className="h-11 w-full rounded-xl bodo-input pr-11 pl-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => void handlePaste()}
                disabled={isImporting}
                title="Pegar desde el portapapeles"
                className="absolute right-2 rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
              >
                <ClipboardPaste className="h-4 w-4" />
              </button>
            </div>

            <p className="text-[11.5px] leading-relaxed text-zinc-500">
              Las playlists de <strong className="text-zinc-300">Spotify</strong> se importan{" "}
              <strong className="text-zinc-300">completas (sin límite de 100)</strong>{" "}
              conservando sus portadas y metadatos, y reproducen audio directo vía{" "}
              <strong className="text-zinc-300">yt-dlp</strong>.
            </p>

            {isImporting && importProgress && (
              <div className="animate-view-enter rounded-xl bg-black/30 p-3 ring-1 ring-white/[0.07]">
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="truncate font-medium text-zinc-200">
                    {importProgress.total > 0
                      ? `Importando de ${progressPlatformLabel}: ${importProgress.current} / ${importProgress.total}`
                      : `Leyendo canciones de ${progressPlatformLabel}...`}
                  </span>
                  {importProgress.total > 0 && (
                    <span className="text-accent-soft shrink-0 tabular-nums font-semibold">
                      {progressPct}%
                    </span>
                  )}
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                  <div
                    className="bg-accent h-full rounded-full transition-all duration-200 ease-out"
                    style={{
                      width:
                        importProgress.total === 0
                          ? "22%"
                          : `${Math.max(4, progressPct)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {importError && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-200">
                {importError}
              </div>
            )}

            <div className="mt-1 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleClose}
                disabled={isImporting}
                className="rounded-full px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-white/[0.07] hover:text-white disabled:opacity-40"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isImporting || !url.trim()}
                className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isImporting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isImporting ? "Importando..." : "Importar"}
              </button>
            </div>
          </form>
        )}

        {/* MODO PLAYLIST DESDE TU PC */}
        {mode === "local" && (
          <form onSubmit={(e) => void handleLocalSubmit(e)} className="mt-5 flex flex-col gap-4">
            {/* Ubicación / origen */}
            <div>
              <p className="mb-2 text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
                Ubicación
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isImportingLocal}
                  onClick={() => void handlePickFolder()}
                  className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[12.5px] font-semibold ring-1 transition active:scale-[0.98] ${
                    localFolderPath
                      ? "bg-amber-500/15 text-amber-200 ring-amber-500/40"
                      : "bg-white/[0.04] text-zinc-200 ring-white/[0.08] hover:bg-white/[0.09]"
                  }`}
                >
                  <FolderOpen className="h-4 w-4 shrink-0" />
                  <span>Elegir carpeta</span>
                </button>
                <button
                  type="button"
                  disabled={isImportingLocal}
                  onClick={() => void handlePickFiles()}
                  className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[12.5px] font-semibold ring-1 transition active:scale-[0.98] ${
                    localFiles.length > 0
                      ? "bg-amber-500/15 text-amber-200 ring-amber-500/40"
                      : "bg-white/[0.04] text-zinc-200 ring-white/[0.08] hover:bg-white/[0.09]"
                  }`}
                >
                  <Files className="h-4 w-4 shrink-0" />
                  <span>Elegir archivos</span>
                </button>
              </div>

              {localFolderPath && (
                <div className="mt-2.5 flex items-center gap-2 rounded-xl bodo-input px-3 py-2 ring-1 ring-white/[0.07]">
                  <FolderOpen className="h-4 w-4 shrink-0 text-amber-300" />
                  <span
                    className="min-w-0 flex-1 truncate text-[12px] text-zinc-300"
                    title={localFolderPath}
                  >
                    {localFolderPath}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLocalFolderPath(null)}
                    aria-label="Quitar carpeta"
                    className="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {localFiles.length > 0 && (
                <div className="mt-2.5 flex items-center gap-2 rounded-xl bodo-input px-3 py-2 ring-1 ring-white/[0.07]">
                  <Files className="h-4 w-4 shrink-0 text-amber-300" />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-zinc-300">
                    {localFiles.length}{" "}
                    {localFiles.length === 1 ? "archivo seleccionado" : "archivos seleccionados"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLocalFiles([])}
                    aria-label="Quitar archivos"
                    className="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {localFolderPath && (
                <p className="mt-1.5 text-[11px] text-zinc-500">
                  Podrás pulsar <strong className="text-zinc-300">Sincronizar</strong> en la
                  playlist para añadir archivos nuevos de esta carpeta.
                </p>
              )}
            </div>

            {/* Portada + Nombre + Descripción */}
            <div className="flex items-start gap-3">
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePickCover()}
                  title="Elegir portada (opcional)"
                  className="flex h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-xl bodo-input text-zinc-500 ring-1 ring-white/[0.1] transition hover:text-zinc-200 hover:ring-white/25"
                >
                  {coverPreview ? (
                    <img
                      src={coverPreview}
                      alt="Portada"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1">
                      <ImagePlus className="h-5 w-5" />
                      <span className="text-[10px] font-medium">Portada</span>
                    </div>
                  )}
                </button>
                {coverPath && (
                  <button
                    type="button"
                    onClick={() => setCoverPath(null)}
                    aria-label="Quitar portada"
                    className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-zinc-300 ring-1 ring-white/20 hover:bg-red-500 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isImportingLocal}
                  placeholder="Nombre de la playlist"
                  className="h-10 w-full rounded-xl bodo-input px-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70"
                />
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isImportingLocal}
                  placeholder="Descripción (opcional)"
                  className="h-9 w-full rounded-xl bodo-input px-3.5 text-[12.5px] text-zinc-200 placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none transition focus:ring-[var(--sc-accent)]/60"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={isImportingLocal}
                className="rounded-full px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-white/[0.07] disabled:opacity-40"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isImportingLocal || !name.trim() || !hasLocalSelection}
                className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isImportingLocal && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isImportingLocal ? "Creando..." : "Crear playlist"}
              </button>
            </div>
          </form>
        )}

        {/* MODO PLAYLIST VACÍA */}
        {mode === "empty" && (
          <form onSubmit={(e) => void handleEmptySubmit(e)} className="mt-5 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePickCover()}
                  title="Elegir portada (opcional)"
                  className="flex h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-xl bodo-input text-zinc-500 ring-1 ring-white/[0.1] transition hover:text-zinc-200 hover:ring-white/25"
                >
                  {coverPreview ? (
                    <img
                      src={coverPreview}
                      alt="Portada"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1">
                      <ImagePlus className="h-5 w-5" />
                      <span className="text-[10px] font-medium">Portada</span>
                    </div>
                  )}
                </button>
                {coverPath && (
                  <button
                    type="button"
                    onClick={() => setCoverPath(null)}
                    aria-label="Quitar portada"
                    className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 text-zinc-300 ring-1 ring-white/20 hover:bg-red-500 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <input
                  type="text"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Música para programar"
                  className="h-10 w-full rounded-xl bodo-input px-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70"
                />
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Descripción (opcional)"
                  className="h-9 w-full rounded-xl bodo-input px-3.5 text-[12.5px] text-zinc-200 placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none transition focus:ring-[var(--sc-accent)]/60"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="rounded-full px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-white/[0.07]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={!name.trim()}
                className="bg-accent accent-shadow rounded-full px-5 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50"
              >
                Crear playlist
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
