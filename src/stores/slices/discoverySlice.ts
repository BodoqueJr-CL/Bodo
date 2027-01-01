import type { StateCreator } from "zustand/vanilla";
import { tRuntime } from "../../i18n";
import { getArtistProfile, searchSoundCloud } from "../../services/soundcloud";
import type { ArtistSummary, SearchResults } from "../../types/music";
import { formatErrorMessage } from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";
import { computeTopArtists, extractPrimaryArtistName } from "./statsSlice";

let artistRequestToken = 0;
let genreRequestToken = 0;
let personalizedRequestToken = 0;

export type DiscoverySlice = Pick<
  PlayerState,
  | "activeArtistProfile"
  | "isLoadingArtist"
  | "artistError"
  | "selectedHomeGenre"
  | "homeGenreCache"
  | "isLoadingHomeGenre"
  | "personalizedSeedArtist"
  | "personalizedResults"
  | "isLoadingPersonalized"
  | "openArtistProfile"
  | "openArtistByName"
  | "selectHomeGenre"
  | "loadPersonalizedDiscovery"
>;

export const createDiscoverySlice: StateCreator<
  PlayerState,
  [],
  [],
  DiscoverySlice
> = (set, get) => ({
  activeArtistProfile: null,
  isLoadingArtist: false,
  artistError: null,
  selectedHomeGenre: "all",
  homeGenreCache: {},
  isLoadingHomeGenre: false,
  personalizedSeedArtist: null,
  personalizedResults: null,
  isLoadingPersonalized: false,

  openArtistProfile: async (artist: ArtistSummary, catalogTracks) => {
    const token = ++artistRequestToken;
    set({
      activeView: "artist",
      isExpandedPlayerOpen: false,
      activeArtistProfile: {
        artist,
        description: null,
        bannerUrl: null,
        topTracks: [],
        tracks: catalogTracks ?? [],
        playlists: [],
      },
      isLoadingArtist: !catalogTracks,
      artistError: null,
    });
    // YouTube results already have playable credits. Their channel IDs must
    // never be resolved as SoundCloud user IDs.
    if (catalogTracks) return;
    try {
      const profile = await getArtistProfile({
        artistId: artist.id,
        permalinkUrl: artist.permalinkUrl,
        queryName: artist.name,
      });
      if (token !== artistRequestToken) return;
      set({
        activeArtistProfile: { ...profile, artist: { ...profile.artist, name: artist.name } },
        isLoadingArtist: false,
        artistError: null,
      });
    } catch (error) {
      if (token !== artistRequestToken) return;
      set({
        isLoadingArtist: false,
        artistError: formatErrorMessage(error, tRuntime("artist.loadError")),
      });
    }
  },

  openArtistByName: async (artistName: string) => {
    const primary = extractPrimaryArtistName(artistName);
    if (!primary) return;
    const token = ++artistRequestToken;
    set({
      activeView: "artist",
      isExpandedPlayerOpen: false,
      activeArtistProfile: null,
      isLoadingArtist: true,
      artistError: null,
    });
    try {
      const profile = await getArtistProfile({ queryName: primary });
      if (token !== artistRequestToken) return;
      set({
        activeArtistProfile: profile,
        isLoadingArtist: false,
        artistError: null,
      });
    } catch (error) {
      if (token !== artistRequestToken) return;
      set({
        isLoadingArtist: false,
        artistError: formatErrorMessage(error, tRuntime("artist.loadError")),
      });
    }
  },

  selectHomeGenre: async (genreId: string, query: string) => {
    set({ selectedHomeGenre: genreId });
    if (genreId === "all") return;
    if (get().homeGenreCache[genreId]) {
      set({ isLoadingHomeGenre: false });
      return;
    }
    const token = ++genreRequestToken;
    set({ isLoadingHomeGenre: true });
    try {
      const res: SearchResults = await searchSoundCloud(query, 18);
      if (token !== genreRequestToken) return;
      set((state) => ({
        homeGenreCache: {
          ...state.homeGenreCache,
          [genreId]: res,
        },
        isLoadingHomeGenre: false,
      }));
    } catch {
      if (token !== genreRequestToken) return;
      set({ isLoadingHomeGenre: false });
    }
  },

  loadPersonalizedDiscovery: async (force = false) => {
    const state = get();
    const topArtists = computeTopArtists(state.listeningStats, 3);
    const seed =
      topArtists[0]?.artist ||
      (state.history[0] ? extractPrimaryArtistName(state.history[0].artist) : "") ||
      (state.likedTracks[0] ? extractPrimaryArtistName(state.likedTracks[0].artist) : "");

    if (!seed || seed === "Archivo local" || seed === "—") return;
    if (
      !force &&
      state.personalizedSeedArtist === seed &&
      state.personalizedResults
    ) {
      return;
    }

    const token = ++personalizedRequestToken;
    set({ isLoadingPersonalized: true });
    try {
      const res = await searchSoundCloud(seed, 16);
      if (token !== personalizedRequestToken) return;
      set({
        personalizedSeedArtist: seed,
        personalizedResults: res,
        isLoadingPersonalized: false,
      });
    } catch {
      if (token !== personalizedRequestToken) return;
      set({ isLoadingPersonalized: false });
    }
  },
});
