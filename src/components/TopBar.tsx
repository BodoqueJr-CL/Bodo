import { Link2, Loader2, Plus, Search, Settings, X } from "lucide-react";
import { useEffect, useRef } from "react";
import appLogo from "../assets/app-logo.png";
import { useI18n } from "../i18n/useI18n";
import { isImportableUrl } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

export function TopBar() {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchQuery = usePlayerStore((state) => state.searchQuery);
  const activeView = usePlayerStore((state) => state.activeView);
  const isImporting = usePlayerStore((state) => state.isImporting);
  const isCreateModalOpen = usePlayerStore((state) => state.isCreateModalOpen);
  const importProgress = usePlayerStore((state) => state.importProgress);
  const setSearchQuery = usePlayerStore((state) => state.setSearchQuery);
  const runSearch = usePlayerStore((state) => state.runSearch);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const openCreateModal = usePlayerStore((state) => state.openCreateModal);
  const setActiveView = usePlayerStore((state) => state.setActiveView);

  const looksLikeUrl = isImportableUrl(searchQuery);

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

    if (!value.trim() || isImportableUrl(value)) {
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
    <header
      data-liquid-panel="topbar"
      className="bodo-topbar app-chrome flex h-14 md:h-16 shrink-0 items-center justify-between gap-2.5 md:gap-4 border-b px-3 md:px-5 backdrop-blur-md"
    >
      {/* Marca compacta en móvil (el sidebar desktop está oculto) */}
      <button
        type="button"
        onClick={() => setActiveView("home")}
        aria-label={t("nav.home")}
        className="flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl transition active:scale-95"
      >
        <img
          src={appLogo}
          alt="Bodo"
          className="h-7 w-7 object-contain"
        />
      </button>

      {/* Barra de búsqueda global */}
      <form
        onSubmit={handleSubmit}
        className="relative flex min-w-0 flex-1 md:flex-none md:w-full md:max-w-[460px] items-center transition-all md:focus-within:max-w-[520px]"
      >
        <Search className="pointer-events-none absolute left-3.5 md:left-4 h-4 w-4 text-zinc-400" />
        <input
          ref={inputRef}
          data-global-search="true"
          type="text"
          value={searchQuery}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={t("topbar.searchPlaceholder")}
          className="bodo-input h-9 md:h-10 w-full rounded-full pr-10 sm:pr-24 pl-10 md:pl-11 text-[13px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none transition-all duration-200 focus:ring-[var(--sc-accent)]/60"
        />

        {looksLikeUrl ? (
          <button
            type="submit"
            disabled={isImporting}
            className="bg-accent absolute right-1 md:right-1.5 inline-flex items-center gap-1 rounded-full px-2.5 md:px-3 py-1 text-[11px] font-semibold text-white transition active:scale-95 disabled:opacity-60"
          >
            {isImporting ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Link2 className="h-3 w-3" />
            )}
            {t("topbar.import")}
          </button>
        ) : searchQuery ? (
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              void runSearch("");
            }}
            aria-label={t("topbar.clearSearch")}
            className="absolute right-2.5 md:right-3 rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-3 hidden md:inline-flex items-center rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] font-semibold text-zinc-500 ring-1 ring-white/[0.07]">
            Ctrl K
          </kbd>
        )}
      </form>

      {/* Acciones derechas */}
      <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
        {isImporting && !isCreateModalOpen && importProgress && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 md:px-3 py-1 text-[11px] md:text-[11.5px] font-medium text-zinc-200">
            <Loader2 className="text-accent h-3 w-3 animate-spin" />
            {importProgress.total > 0
              ? `${importProgress.current}/${importProgress.total}`
              : "..."}
          </span>
        )}

        {/* En móvil: acceso directo + para crear o importar playlist */}
        <button
          type="button"
          onClick={() => openCreateModal("menu")}
          title={t("topbar.newPlaylistOrImport")}
          aria-label={t("nav.newPlaylist")}
          className="flex md:hidden h-9 w-9 items-center justify-center rounded-full bg-white/[0.07] text-zinc-200 transition active:scale-90"
        >
          <Plus className="h-[18px] w-[18px]" />
        </button>

        {/* En desktop: Ajustes (en móvil está en la barra inferior sin duplicar) */}
        <button
          type="button"
          onClick={() => openSettings("audio")}
          title={t("topbar.settingsTooltip")}
          aria-label={t("nav.settings")}
          className={`hidden md:flex h-9 w-9 items-center justify-center rounded-full transition-colors duration-150 ${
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
