import { X } from "lucide-react";
import { useEffect } from "react";
import { CreatePlaylistModal } from "./components/CreatePlaylistModal";
import { ExpandedPlayerOverlay } from "./components/ExpandedPlayerOverlay";
import { MainView } from "./components/MainView";
import { PlayerBar } from "./components/PlayerBar";
import { QueuePanel } from "./components/QueuePanel";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { YouTubePlayerDock } from "./components/YouTubePlayerDock";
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

  // Bloquear menú contextual nativo del navegador / WebView2
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Atajos globales de teclado (y bloqueo de atajos de navegador / DevTools)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      // Bloquear atajos propios del navegador / WebView2
      if (
        event.key === "F3" ||
        event.key === "F5" ||
        event.key === "F7" ||
        event.key === "F12" ||
        (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) ||
        (mod && event.shiftKey && (key === "i" || key === "j" || key === "c" || key === "r")) ||
        (mod &&
          !event.shiftKey &&
          (key === "r" ||
            key === "p" ||
            key === "s" ||
            key === "u" ||
            key === "f" ||
            key === "g" ||
            key === "+" ||
            key === "=" ||
            key === "-" ||
            key === "0"))
      ) {
        event.preventDefault();
        return;
      }

      const store = usePlayerStore.getState();

      if (mod && !event.shiftKey && key === "n") {
        event.preventDefault();
        store.openCreateModal("menu");
        return;
      }

      if (mod && event.key === ",") {
        event.preventDefault();
        store.openSettings("audio");
        return;
      }

      if (mod && key === "i") {
        event.preventDefault();
        store.openCreateModal("import");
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

      {/* Modales, reproductor YouTube y vista expandida */}
      <YouTubePlayerDock />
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
