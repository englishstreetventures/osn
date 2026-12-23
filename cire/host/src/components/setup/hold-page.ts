/**
 * Stops the page under setup from scrolling and keeps its title. The function
 * it answers gives both back, the first time it is called. The attribute is
 * setup's own (`styles/global.css`), so nothing else that locks the page can
 * leave it locked.
 */
export function holdPage(): () => void {
  const root = document.documentElement;
  const { title } = document;
  root.toggleAttribute("data-setup-open", true);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    root.removeAttribute("data-setup-open");
    document.title = title;
  };
}
