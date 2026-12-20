import { Plus, X } from "lucide-react";
import { useState } from "react";
import { usePlayerStore } from "../stores/usePlayerStore";

export function CreatePlaylistModal() {
  const isOpen = usePlayerStore((state) => state.isCreateModalOpen);
  const setCreateModalOpen = usePlayerStore((state) => state.setCreateModalOpen);
  const createCustomPlaylist = usePlayerStore(
    (state) => state.createCustomPlaylist,
  );
  const [name, setName] = useState("");

  if (!isOpen) return null;

  const handleClose = () => {
    setName("");
    setCreateModalOpen(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    createCustomPlaylist(name);
    setName("");
  };

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        className="animate-modal-pop w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#15161d] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.08] text-white">
              <Plus className="h-5 w-5" />
            </div>
            <h2 className="text-[16px] font-bold text-white">Nueva playlist</h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej. Música para programar"
            className="h-11 w-full rounded-xl bg-[#0e0f14] px-3.5 text-[13.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.1] outline-none transition focus:ring-[var(--sc-accent)]/70"
          />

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
              Crear
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
