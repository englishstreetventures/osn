/**
 * Stops the page under setup from scrolling and keeps its title. The function
 * it answers puts both back, the first time it is called.
 */
export function holdPage(): () => void {
  const root = document.documentElement;
  const { title } = document;
  const { overflow } = root.style;
  root.style.overflow = "hidden";
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    root.style.overflow = overflow;
    document.title = title;
  };
}
