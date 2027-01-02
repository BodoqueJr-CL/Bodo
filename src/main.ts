import { mount } from "svelte";
import App from "./App.svelte";
import { restorePlayer } from "./stores/usePlayerStore";
import "./index.css";

// No component may write defaults or start playback before the native read.
void restorePlayer().then(() => {
  mount(App, { target: document.getElementById("root") as HTMLElement });
});
