import type { Attachment } from "svelte/attachments";

export const autofocus: Attachment<HTMLInputElement> = (node) => {
  queueMicrotask(() => node.focus());
};

export const portal: Attachment<HTMLElement> = (node) => {
  document.body.appendChild(node);
  return () => {
    node.remove();
  };
};
