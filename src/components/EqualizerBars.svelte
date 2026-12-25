<script lang="ts">
  interface Props {
    playing?: boolean;
    color?: string;
  }
  let { playing = true, color = "var(--sc-accent)" }: Props = $props();
</script>

<span
  class="inline-flex h-4 w-4 items-end justify-center gap-[2px]"
  aria-hidden="true"
>
  <span
    style:background-color={color}
    class="h-4 w-[2.5px] origin-bottom rounded-full {playing ? 'eq-bar-1' : 'scale-y-[0.38]'}"
  ></span>
  <span
    style:background-color={color}
    class="h-4 w-[2.5px] origin-bottom rounded-full {playing ? 'eq-bar-2' : 'scale-y-[0.7]'}"
  ></span>
  <span
    style:background-color={color}
    class="h-4 w-[2.5px] origin-bottom rounded-full {playing ? 'eq-bar-3' : 'scale-y-[0.5]'}"
  ></span>
</span>
