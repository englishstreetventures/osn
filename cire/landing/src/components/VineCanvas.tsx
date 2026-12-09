import { createSignal, For, onCleanup, onMount } from "solid-js";

import { generateField, type VineField } from "../lib/vines/generate";
import { randomSeed } from "../lib/vines/prng";

const SSR_W = 1280;
const SSR_H = 4200;
const TRIGGER = 0.82;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function VineCanvas() {
  const [field, setField] = createSignal<VineField>(
    generateField("cire-ssr-baseline", SSR_W, SSR_H),
  );
  const [animated, setAnimated] = createSignal(false);
  let layerRef!: HTMLDivElement;

  onMount(() => {
    const seed = randomSeed();
    let lastW = 0;

    const regen = () => {
      const w = document.documentElement.clientWidth;
      const h = Math.max(document.documentElement.scrollHeight, window.innerHeight);
      lastW = w;
      setField(generateField(seed, w, h));
    };
    regen();
    setAnimated(true);

    if (prefersReducedMotion()) return;

    let ticking = false;
    const update = () => {
      ticking = false;
      const front = window.scrollY + window.innerHeight * TRIGGER;
      const groups = layerRef.querySelectorAll<SVGGElement>("[data-vine]");
      for (const g of groups) {
        const top = Number(g.dataset.top);
        const span = Math.max(1, Number(g.dataset.bottom) - top);
        const p = Math.min(1, Math.max(0, (front - top) / span)).toFixed(3);
        if (g.dataset.p === p) continue;
        g.dataset.p = p;
        g.style.setProperty("--p", p);
      }
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    };

    let resizeTimer: number | undefined;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (Math.abs(document.documentElement.clientWidth - lastW) >= 24) regen();
        requestAnimationFrame(update);
      }, 200);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    onCleanup(() => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.clearTimeout(resizeTimer);
    });

    requestAnimationFrame(update);
  });

  return (
    <div
      ref={layerRef}
      class="vine-layer"
      classList={{ "is-animated": animated() }}
      aria-hidden="true"
    >
      <svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${field().width} ${field().height}`}
        preserveAspectRatio="none"
      >
        <For each={field().vines}>
          {(vine) => (
            <g
              data-vine
              data-top={vine.top}
              data-bottom={vine.bottom}
              style={{ "--p": animated() ? "0" : "1" }}
            >
              <For each={vine.strands}>
                {(strand) => (
                  <path
                    class="vine-stroke"
                    d={strand.d}
                    pathLength="1"
                    style={{ "--a0": strand.a0, "--a1": strand.a1 }}
                  />
                )}
              </For>
              <g class="vine-organs">
                <For each={vine.leaves}>
                  {(leaf) => <path class="vine-leaf" d={leaf.d} style={{ "--a": leaf.a }} />}
                </For>
                <For each={vine.flowers}>
                  {(flower) => (
                    <g style={{ "--a": flower.a }}>
                      <For each={flower.petals}>{(d) => <path class="vine-petal" d={d} />}</For>
                      <circle class="vine-heart" cx={flower.cx} cy={flower.cy} r={flower.cr} />
                    </g>
                  )}
                </For>
              </g>
            </g>
          )}
        </For>
      </svg>
    </div>
  );
}
