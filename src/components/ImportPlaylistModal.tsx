import { ClipboardPaste, Link2, Loader2, X } from "lucide-react";
import { useState } from "react";
import { usePlayerStore } from "../stores/usePlayerStore";

export function ImportPlaylistModal() {
  const isOpen = usePlayerStore((state) => state.isImportModalOpen);
  const isImporting = usePlayerStore((state) => state.isImporting);
  const importError = usePlayerStore((state) => state.importError);
  const setImportModalOpen = usePlayerStore((state) => state.setImportModalOpen);
  const importFromUrl = usePlayerStore((state) => state.importFromUrl);

  const [url, setUrl] = useState("");

  if (!isOpen) return null;

  const handleClose = () => {
    if (isImporting) return;
    setUrl("");
    setImportModalOpen(false);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await importFromUrl(url);
    if (ok) {
      setUrl("");
    }
  };

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        className="animate-modal-pop w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#15161d] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="accent-soft-bg text-accent-soft flex h-10 w-10 items-center justify-center rounded-xl">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-white">
                Importar playlist de SoundCloud
              </h2>
              <p className="text-[12px] text-zinc-400">
                Pega el enlace de una playlist o canción.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isImporting}
            className="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 flex flex-col gap-3">
          <div className="relative flex items-center">
            <input
              type="text"
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={isImporting}
              placeholder="https://soundcloud.com/usuario/sets/mi-playlist"
              className="h-11 w-full rounded-xl bg-[#0e0f14] pr-11 pl-3.5 text-[13px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70 disabled:opacity-60"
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
            Compatible con enlaces largos, links móviles{" "}
            <code className="rounded bg-white/[0.06] px-1 py-0.5 text-zinc-400">
              on.soundcloud.com
            </code>{" "}
            y playlists privadas con token{" "}
            <code className="rounded bg-white/[0.06] px-1 py-0.5 text-zinc-400">
              /s-...
            </code>
            .
          </p>

          {importError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-200">
              {importError}
            </div>
          )}

          <div className="mt-2 flex items-center justify-end gap-2.5">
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
              {isImporting ? "Importando canciones..." : "Importar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
