export interface Track {
  id: string;
  title: string;
  artist: string;
  artworkUrl?: string;
  durationMs: number;
  streamUrl?: string;
  permalinkUrl?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  tracks: Track[];
}

export type RepeatMode = "off" | "all" | "one";

export type ActiveView = "home" | "search" | "library";
