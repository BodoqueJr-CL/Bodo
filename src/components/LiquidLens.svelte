<script lang="ts">
  import { player } from "../stores/player.svelte";

  function attach(canvas: HTMLCanvasElement) {
    let disposed = false;
    let remove: (() => void) | undefined;
    void import("../services/liquidGlassControls").then(({ mountLens }) => {
      if (!disposed) remove = mountLens(canvas);
    }).catch((error) => console.warn("Glass lens unavailable", error));
    return () => {
      disposed = true;
      remove?.();
    };
  }
</script>

{#if player.settings.appTheme === "liquid-glass"}
  <canvas aria-hidden="true" {@attach attach}></canvas>
{/if}

<style>
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: -1;
    pointer-events: none;
    opacity: 0;
    transition: opacity 240ms ease;
  }
  canvas:global([data-ready]) { opacity: .46; }
</style>
