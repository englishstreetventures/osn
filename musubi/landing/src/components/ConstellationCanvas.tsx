import { onCleanup, onMount } from "solid-js";

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

const LINK_DIST = 132;
const MAX_NODES = 120;
const AREA_PER_NODE = 18000;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function ConstellationCanvas() {
  let canvasRef!: HTMLCanvasElement;

  onMount(() => {
    const canvas = canvasRef;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let cssW = 0;
    let cssH = 0;
    let nodes: Node[] = [];
    let raf = 0;
    const reduced = prefersReducedMotion();

    const styles = getComputedStyle(document.documentElement);
    const accent = styles.getPropertyValue("--color-accent").trim() || "oklch(0.7 0.14 250)";
    const line = styles.getPropertyValue("--color-border").trim() || "rgba(255,255,255,0.1)";

    function buildNodes() {
      const target = Math.min(MAX_NODES, Math.floor((cssW * cssH) / AREA_PER_NODE));
      nodes = [];
      for (let i = 0; i < target; i++) {
        nodes.push({
          x: Math.random() * cssW,
          y: Math.random() * cssH,
          vx: (Math.random() - 0.5) * 0.12,
          vy: (Math.random() - 0.5) * 0.12,
          r: 1 + Math.random() * 1.6,
        });
      }
    }

    const fit = () => {
      cssW = document.documentElement.clientWidth;
      cssH = window.innerHeight;
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      ctx.clearRect(0, 0, cssW, cssH);

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d = Math.hypot(dx, dy);
          if (d < LINK_DIST) {
            const alpha = (1 - d / LINK_DIST) * 0.5;
            ctx.strokeStyle = line;
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      ctx.globalAlpha = 0.85;
      ctx.fillStyle = accent;
      for (const n of nodes) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    function step() {
      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0 || n.x > cssW) n.vx *= -1;
        if (n.y < 0 || n.y > cssH) n.vy *= -1;
      }
      draw();
      raf = requestAnimationFrame(step);
    }

    fit();
    buildNodes();

    if (reduced) {
      draw();
    } else {
      raf = requestAnimationFrame(step);
    }

    let lastW = cssW;
    let resizeTimer: number | undefined;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        fit();
        if (Math.abs(document.documentElement.clientWidth - lastW) >= 24) {
          lastW = document.documentElement.clientWidth;
          buildNodes();
        }
        if (reduced) draw();
      }, 200);
    };
    window.addEventListener("resize", onResize, { passive: true });

    const onVisibility = () => {
      if (reduced) return;
      if (document.hidden) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      } else if (raf === 0) {
        raf = requestAnimationFrame(step);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    onCleanup(() => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    });
  });

  return (
    <div class="constellation-layer" aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
