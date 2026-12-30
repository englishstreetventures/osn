const SKIES = [
  ["#f3c98b", "#c9718a"],
  ["#bcd7e6", "#6f9bb8"],
  ["#e8d9b0", "#9fb48a"],
  ["#3b3f63", "#16192e"],
] as const;

const SUBJECTS = [
  `<path d="M250 420V270l150-90 150 90v150z" fill="#7b3f35"/><path d="M230 280l170-105 170 105-14 20-156-96-156 96z" fill="#4a2a26"/><path d="M350 420v-90h100v90z" fill="#f6e3bd"/>`,
  `<path d="M80 470h640v26H80z" fill="#f4efe6"/><g fill="#6d8c5a"><circle cx="200" cy="440" r="34"/><circle cx="400" cy="430" r="42"/><circle cx="600" cy="440" r="34"/></g><g fill="#e7a9a0"><circle cx="190" cy="424" r="12"/><circle cx="410" cy="406" r="16"/><circle cx="606" cy="424" r="12"/></g>`,
  `<path d="M270 470V250a130 130 0 0 1 260 0v220" fill="none" stroke="#f8f3e8" stroke-width="22"/><g fill="#d98f86"><circle cx="280" cy="230" r="26"/><circle cx="330" cy="160" r="30"/><circle cx="470" cy="160" r="30"/><circle cx="520" cy="230" r="26"/></g>`,
  `<path d="M0 180q200 90 400 0t400 0" fill="none" stroke="#2b2b2b" stroke-width="4"/><g fill="#ffe3a1"><circle cx="100" cy="212" r="13"/><circle cx="200" cy="226" r="13"/><circle cx="300" cy="212" r="13"/><circle cx="500" cy="152" r="13"/><circle cx="600" cy="138" r="13"/><circle cx="700" cy="152" r="13"/></g>`,
] as const;

/** A picture drawn for a test: a barn, a table, an arch or a string of lights, by its number. */
export function drawnPhoto(number: number): string {
  const [high, low] = SKIES[Math.floor(number / SUBJECTS.length + number) % SKIES.length]!;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${high}"/><stop offset="1" stop-color="${low}"/></linearGradient></defs><path d="M0 0h800v600H0z" fill="url(#s)"/><path d="M0 420q200-60 400 0t400 0v180H0z" fill="#5f7d4e"/>${SUBJECTS[number % SUBJECTS.length]}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
