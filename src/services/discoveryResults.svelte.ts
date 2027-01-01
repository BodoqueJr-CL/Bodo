import { searchYouTubeDiscovery, type YouTubeDiscovery } from "./homeDiscovery";

// Keep a single response for the song list and artist grid. Switching filters
// or opening an artist must not start the same request again.
export function discoveryResults(query: () => string) {
  let revision = $state(0);
  let result = $state.raw<YouTubeDiscovery | null>(null);
  let pending = $state(false);
  $effect(() => {
    const value = query().trim();
    void revision;
    result = null;
    pending = !!value;
    if (!value) return;
    let current = true;
    void searchYouTubeDiscovery(value)
      .then(response => { if (current) result = response; })
      .catch(() => { if (current) result = { songs: null, artists: null }; })
      .finally(() => { if (current) pending = false; });
    return () => { current = false; };
  });
  return {
    get results() { return result; },
    get loading() { return pending; },
    refresh() { revision++; },
  };
}
