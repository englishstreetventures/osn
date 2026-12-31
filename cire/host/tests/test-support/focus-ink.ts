/** `--focus` as the browser computes it under the theme in force. */
export function focusInk(): string {
  const probe = document.createElement("span");
  probe.style.color = "var(--focus)";
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  return ink;
}
