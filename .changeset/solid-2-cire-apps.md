---
"@cire/host": minor
"@cire/invites": minor
"@cire/vendor": minor
"@cire/landing": minor
---

On Solid 2 and Kobalte 2.1, with the same markup and behaviour. `@cire/host` draws its icons through a small Solid component over `lucide`'s icon nodes, and its long lists through its own wrapper over `@tanstack/virtual-core`, in place of `lucide-solid` and `@tanstack/solid-virtual`, which have no Solid 2 release. Its non-modal popovers move focus into the panel as they open and back as they close through `createPanelFocus`, since Kobalte 2.1 does that only for modal ones. A reply saved on the RSVP view still reaches the Overview's count, and the invite builder's narrow preview still opens on a design whose wave has not loaded: both flush Solid 2's write before they read it back. `@cire/invites` keeps Solid's unused server-component runtime out of its Worker with a Vite plugin (`stubSolidServerComponents`), and its islands start their browser-only reads in `onSettled`, which the server render never runs. `@cire/landing`'s Astro config keeps every `@cire/*` and `@shared/*` package in Vite's server-render pipeline (`vite.ssr.noExternal`), so its dev server renders the home page. `@cire/vendor`'s enquiry thread shows it is loading while it is read again after a quote, as it did. `@cire/host`'s date picker draws keyboard focus on a day with the portal's own focus ring, PageUp and PageDown move focus to the same day of the next or previous month, the month buttons move the day the grid offers to the keyboard, and those buttons now draw their chevrons.
