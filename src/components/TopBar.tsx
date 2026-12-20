import { Link2, Search, Settings, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { isSoundCloudUrl } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

export function TopBar() {
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchQuery = usePlayerStore((state) => state.searchQuery);
  const activeView = usePlayerStore((state) => state.activeView);
  const setSearchQuery = usePlayerStore((state) => state.setSearchQuery);
  const runSearch = usePlayerStore((state) => state.runSearch);
  const setImportModalOpen = usePlayerStore((state) => state.setImportModalOpen);
  const openSettings = usePlayerStore((state) => state.openSettings);

  const looksLikeUrl = isSoundCloudUrl(searchQuery);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleChange = (value: string) => {
    setSearchQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!value.trim() || isSoundCloudUrl(value)) {
      return;
    }

    debounceRef.current = setTimeout(() => {
      void runSearch(value);
    }, 380);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!searchQuery.trim()) return;
    void runSearch(searchQuery);
  };

  return (
    <header className="app-chrome flex h-16 shrink-0 items-center justify-between gap-4 border-b border-white/[0.04] bg-[#0c0d10]/90 px-5 backdrop-blur-md">
      {/* Barra de búsqueda */}
      <form
        onSubmit={handleSubmit}
        className="relative flex w-full max-w-[460px] items-center transition-all focus-within:max-w-[500px]"
      >
        <Search className="pointer-events-none absolute left-4 h-4 w-4 text-zinc-400" />
        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => handleChange(e.target.value)}
          placeholder="Buscar en SoundCloud o pegar link de playlist..."
          className="h-10 w-full rounded-full bg-[#1a1c22] pr-24 pl-11 text-[13.5px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.05] outline-none transition-all duration-200 focus:bg-[#21242c] focus:ring-[var(--sc-accent)]/60"
        />

        {looksLikeUrl ? (
          <button
            type="submit"
            className="bg-accent absolute right-1.5 inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold text-white transition active:scale-95"
          >
            <Link2 className="h-3 w-3" />
            Importar
          </button>
        ) : searchQuery ? (
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              void runSearch("");
            }}
            aria-label="Limpiar búsqueda"
            className="absolute right-3 rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </form>

      {/* Acciones derechas */}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => setImportModalOpen(true)}
          className="accent-soft-bg accent-border text-accent-soft hidden sm:inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12px] font-semibold transition-all hover:text-white active:scale-[0.97]"
        >
          <Link2 className="h-3.5 w-3.5" />
          Importar playlist
        </button>

        <button
          type="button"
          onClick={() => openSettings("audio")}
          title="Ajustes (Ctrl+,)"
          className={`flex h-9 w-9 items-center justify-center rounded-full transition-all duration-200 hover:rotate-45 ${
            activeView === "settings"
              ? "accent-soft-bg text-accent-soft"
              : "text-zinc-400 hover:bg-white/[0.07] hover:text-white"
          }`}
        >
          <Settings className="h-[18px] w-[18px]" />
        </button>
      </div>
    </header>
  );
}
