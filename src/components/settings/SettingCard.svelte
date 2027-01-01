<script lang="ts">
  import { glassSurface } from "../../services/glassSurfaces";
  import type { Snippet } from "svelte";

  interface Props {
    title: string;
    subtitle?: string;
    right?: Snippet;
    children: Snippet;
  }

  let { title, subtitle, right, children }: Props = $props();
</script>

<section
  {@attach glassSurface} class="bodo-surface-card settings-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]"
>
  <div class="flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0 flex-1">
      <h3 class="text-[14.5px] sm:text-[15px] font-bold text-white">{title}</h3>
      {#if subtitle}
        <p class="mt-0.5 text-[12px] sm:text-[12.5px] text-zinc-400">
          {subtitle}
        </p>
      {/if}
    </div>
    {#if right}
      <div class="shrink-0">{@render right()}</div>
    {/if}
  </div>
  <div class="mt-3.5 sm:mt-4">{@render children()}</div>
</section>
