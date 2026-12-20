import { MainView } from "./components/MainView";
import { PlayerBar } from "./components/PlayerBar";
import { Sidebar } from "./components/Sidebar";

export default function App() {
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <Sidebar />
        <MainView />
      </div>
      <PlayerBar />
    </div>
  );
}
