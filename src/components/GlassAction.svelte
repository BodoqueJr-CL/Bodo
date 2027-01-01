<script lang="ts">
  import type { Snippet } from "svelte";
  import { ArrowRight, Check, Loader2 } from "@lucide/svelte";
  import { player } from "../stores/player.svelte";
  import { springCurve } from "../services/glassMotion";

  let { busy, label, done = false, children }: {
    busy: boolean;
    label: string;
    done?: boolean;
    children?: Snippet;
  } = $props();

  // The same separation and merge springs as the upstream GlassLayer droplet.
  const out = springCurve(5, .72, 1.45);
  const into = springCurve(13, .7, .56);
</script>

{#if player.settings.appTheme === "liquid-glass"}
  <span class={["glass-action", { busy, done }]} style:--out={out} style:--into={into}>
    <span class="drop-label" aria-live="polite">
      {#key label}<span>{label}</span>{/key}
    </span>
    <span class="droplet" aria-hidden="true">
      {#if busy}<Loader2 size={15} class="animate-spin" />
      {:else if done}<Check size={16} strokeWidth={3} />
      {:else}<ArrowRight size={16} strokeWidth={2.5} />{/if}
    </span>
  </span>
{:else}
  {@render children?.()}
  {label}
{/if}

<style>
  .glass-action {
    --drop: 34px;
    --coat: linear-gradient(165deg, #ffffff32, transparent 65%), var(--sc-accent);
    --edge: inset 0 1px 1px #fff8, inset 0 0 0 1px #fff3, inset 0 -1px 1px #0003;
    position: relative;
    display: inline-flex;
    isolation: isolate;
    align-items: center;
    min-height: var(--drop);
    max-width: 100%;
    color: white;
    font-weight: 650;
    text-shadow: 0 1px 3px #0005;
    filter: drop-shadow(0 3px 5px rgba(var(--sc-accent-rgb),.19));
  }
  .glass-action::before, .droplet::before {
    position: absolute;
    content: "";
    inset: 0;
    border-radius: 999px;
    z-index: -1;
    background: var(--coat);
    box-shadow: var(--edge);
  }
  .glass-action::before {
    right: 0;
    transition: right 560ms var(--into);
  }
  .drop-label { padding: 6px 13px 6px 16px; line-height: 1.25; overflow: hidden; }
  .drop-label > span { display: block; animation: rise 250ms ease-out; }
  .droplet {
    position: relative;
    display: grid;
    place-items: center;
    width: var(--drop);
    height: var(--drop);
    flex: none;
    transition: transform 560ms var(--into);
  }
  .droplet::before { opacity: 0; transition: opacity 230ms; }
  :global(button:is(:hover,:focus-visible):enabled:not(:active)) .glass-action:not(.done) .droplet::before { opacity: 1; }
  :global(button:is(:hover,:focus-visible):enabled:not(:active)) .glass-action:not(.done)::before {
    right: calc(var(--drop) + 3px);
    transition: right 1450ms var(--out);
  }
  :global(button:is(:hover,:focus-visible):enabled:not(:active)) .glass-action:not(.done) .droplet {
    transform: translateX(3px);
    transition: transform 1450ms var(--out);
  }
  .glass-action:is(.busy,.done)::before, :global(button:active) .glass-action::before { right: 0; }
  .glass-action:is(.busy,.done) .droplet::before, :global(button:active) .droplet::before { opacity: 0; }
  .glass-action:is(.busy,.done) .droplet { transform: translateX(-5px); }
  .done { animation: swell 560ms ease-out; }
  @keyframes rise { from { opacity: 0; transform: translateY(55%); } }
  @keyframes swell { 35% { transform: scale(1.065,1.1); filter: brightness(1.25); } }
</style>
