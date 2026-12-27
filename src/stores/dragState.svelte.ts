import type { Track } from "../types/music";

class DragTrackState {
  track = $state<Track | null>(null);
  pointerX = $state(0);
  pointerY = $state(0);
  hoverPlaylistId = $state<string | null>(null);
  hoverLiked = $state(false);

  start(track: Track, x: number, y: number) {
    this.track = track;
    this.update(x, y);
  }

  update(x: number, y: number) {
    this.pointerX = x;
    this.pointerY = y;
    if (typeof document === "undefined") return;
    const el = document.elementFromPoint(x, y);
    const plTarget = el?.closest<HTMLElement>("[data-drop-playlist-id]");
    const likedTarget = el?.closest<HTMLElement>("[data-drop-liked]");
    this.hoverPlaylistId = plTarget?.dataset.dropPlaylistId ?? null;
    this.hoverLiked = Boolean(likedTarget);
  }

  clear() {
    this.track = null;
    this.hoverPlaylistId = null;
    this.hoverLiked = false;
  }
}

export const dragState = new DragTrackState();
