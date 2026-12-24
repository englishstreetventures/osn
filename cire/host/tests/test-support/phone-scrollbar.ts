/**
 * Lays the page out as a phone does, whose scrollbar is drawn over the page.
 * The portal keeps a classic scrollbar's width free on the root
 * (`scrollbar-gutter: stable`), which on Linux takes 15px of a phone's 390.
 * Undone by removing the root's `style` attribute after each test.
 */
export function usePhoneScrollbar(): void {
  document.documentElement.style.scrollbarGutter = "auto";
}
