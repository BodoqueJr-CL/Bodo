import { invoke } from "@tauri-apps/api/core";
import type { YouTubeCandidate } from "../types/music";

export interface YouTubeArtist {
  id: string;
  name: string;
  thumbnailUrl?: string | null;
}

export interface YouTubeDiscovery {
  songs: YouTubeCandidate[] | null;
  artists: YouTubeArtist[] | null;
}

export type RecognitionSource = "system" | "microphone";

export interface RecognizedSong {
  title: string;
  artist: string;
}

export function searchYouTubeDiscovery(query: string) {
  return invoke<YouTubeDiscovery>("search_youtube_discovery", { query });
}

export function recognizeSong(source: RecognitionSource) {
  return invoke<RecognizedSong | null>("recognize_song", { source });
}

export function cancelSongRecognition() {
  return invoke<void>("cancel_song_recognition");
}
