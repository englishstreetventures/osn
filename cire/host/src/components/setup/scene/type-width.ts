const EM_PER_LETTER = 0.45;

const displayFace = () =>
  getComputedStyle(document.documentElement).getPropertyValue("--font-flair") ||
  getComputedStyle(document.body).fontFamily;

let ruler: CanvasRenderingContext2D | null | undefined;
let face: string | undefined;

/** How wide words are in the display face, in ems. The face is asked for once. */
export function widthOf(words: string, weight: 400 | 600): number {
  ruler ??= document.createElement("canvas").getContext("2d");
  if (!ruler) return words.length * EM_PER_LETTER;
  face ??= displayFace();
  ruler.font = `${weight} 100px ${face}`;
  return ruler.measureText(words).width / 100;
}
