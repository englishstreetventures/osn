/** Calls `show` once no dialog is open: at once, or as the last one closes. */
export function whenNoModalOpen(show: () => void): void {
  const open = document.querySelector("dialog[open]");
  if (!open) {
    show();
    return;
  }
  open.addEventListener("close", () => whenNoModalOpen(show), { once: true });
}
