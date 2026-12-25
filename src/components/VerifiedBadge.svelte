<script lang="ts">
  import { Check } from "@lucide/svelte";

  interface Props {
    class?: string;
  }
  let { class: className = "h-3.5 w-3.5" }: Props = $props();
</script>

<span
  class="bg-accent inline-flex shrink-0 items-center justify-center rounded-full text-white {className}"
  title="Artista verificado"
>
  <Check class="h-[68%] w-[68%]" strokeWidth={3.5} />
</span>
