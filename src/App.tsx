import { X } from "lucide-react";
import { useEffect } from "react";
import { CreatePlaylistModal } from "./components/CreatePlaylistModal";
import { ExpandedPlayerOverlay } from "./components/ExpandedPlayerOverlay";
import { ImportPlaylistModal } from "./components/ImportPlaylistModal";
import { MainView } from "./components/MainView";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { usePlayerStore } from "./stores/usePlayerStore";

export default function App() {
  const initAudioEngine = usePlayerStore((state) => state.initAudioEngine);
  const initAppData = usePlayerStore((state) => state.initAppData);
  const loadHomeFeed = usePlayerStore((state) => state.loadHomeFeed);
  const settings = usePlayerStore((state) => state.settings);
  const toast = usePlayerStore((state) => state.toast);
  const clearToast = usePlayerStore((state) => state.clearToast);

  useEffect(() => {
    initAudioEngine();
    void initAppData();
    void loadHomeFeed();
  }, [initAudioEngine, initAppData, loadHomeFeed]);

  // Mantener atributos de tema/densidad/animación sincronizados
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = settings.accentTheme;
    root.dataset.density = settings.density;
    root.dataset.motion = settings.motion;
  }, [settings.accentTheme, settings.density, settings.motion]);

  // Atajos globales de teclado
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      const store = usePlayerStore.getState();

      if ((event.ctrlKey || event.metaKey) && event.key === ",") {
        event.preventDefault();
        store.openSettings("audio");
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "i") {
        event.preventDefault();
        store.setImportModalOpen(true);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowRight") {
        event.preventDefault();
        store.playNext(false);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowLeft") {
        event.preventDefault();
        store.playPrevious();
        return;
      }

      if (isEditable) return;

      if (event.code === "Space") {
        event.preventDefault();
        store.togglePlay();
      } else if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        store.setVolume(store.volume === 0 ? 0.78 : 0);
      } else if (event.key.toLowerCase() === "l" && store.currentTrack) {
        event.preventDefault();
        store.toggleLikeTrack(store.currentTrack);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0c0d10] text-zinc-100">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TopBar />
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <MainView />
            <QueuePanel />
          </div>
        </div>
      </div>

      <PlayerBar />

      {/* Modales y vista expandida */}
      <ImportPlaylistModal />
      <CreatePlaylistModal />
      <ExpandedPlayerOverlay />

      {/* Notificación toast animada */}
      {toast && (
        <div
          key={toast.id}
          className={`animate-toast-in fixed right-5 bottom-24 z-50 flex items-center gap-3 rounded-xl border px-4 py-2.5 text-[13px] font-medium shadow-2xl backdrop-blur-md ${
            toast.tone === "error"
              ? "border-red-500/35 bg-[#231417]/95 text-red-100"
              : toast.tone === "success"
                ? "accent-border bg-[#17161d]/95 text-white"
                : "border-white/[0.12] bg-[#181922]/95 text-zinc-100"
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={clearToast}
            className="rounded-full p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
