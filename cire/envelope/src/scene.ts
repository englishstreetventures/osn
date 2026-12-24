import { type Group, PCFShadowMap, PerspectiveCamera, Scene, WebGLRenderer } from "three";

import { haptic } from "./haptics";
import { cssVar, displayFont } from "./hero";
import type { BreakStyle } from "./index";
import { type Backlog, createBacklog } from "./scene/backlog";
import { type Card, createCard, type Viewport } from "./scene/card";
import { type CardPaper, createCardPaper } from "./scene/card-paper";
import {
  buildEnvelope,
  DEPTH,
  type EnvelopeLayout,
  envelopeLayout,
  type EnvelopeModel,
} from "./scene/envelope";
import {
  type Air,
  ARRIVE_S,
  blend,
  flying,
  grown,
  hovering,
  launched,
  opening,
  pocketHeight,
  riding,
  sinking,
  type Stance,
} from "./scene/flight";
import { createLight } from "./scene/light";
import { fitDistance, nextRate } from "./scene/math";
import {
  BREAK_S,
  clamp01,
  FILL_S,
  FLAP_S,
  LAND_WAIT_MS,
  lerp,
  MAX_FRAME_S,
  OPENING_DEADLINE_MS,
  type Phase,
  PROMPT_DELAY_MS,
  RELEASE_S,
  SLIDE_S,
  smooth,
  swell,
  thrown,
} from "./scene/timeline";
import { buildSeal, type Seal } from "./seal";

/** The overlay's marker attribute; the head stylesheet styles it. */
export const OVERLAY_ATTR = "data-envelope-overlay";

/** On the overlay from the first tap: the break the seal is drawing, `split`, `peel` or `crumble`. */
export const BREAK_ATTR = "data-envelope-break";

/** The button's name and the idle prompt's words. */
export const OPEN_LABEL = "Open your invitation";

const FOV = 35;
const MAX_DPR = 3;
const CARD_EDGE = 5;
const PHASES: readonly Phase[] = ["sealed", "breaking", "flap", "slide", "fill", "done"];
const PHASE_S = {
  sealed: 0,
  breaking: BREAK_S,
  flap: FLAP_S,
  slide: SLIDE_S,
  fill: FILL_S,
  done: 0,
} satisfies Record<Phase, number>;
const SLOW_FRAME_S = 0.07;
const STRAIN_LIMIT = 4;
const STRAIN_RELIEF = 0.1;
const LONGEST_WAIT_S = 1;
const UNARMED_FLOAT_S = 3;
const LIFT_S = 1.5;
const isDevelopment = (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV === true;

export interface EnvelopeSceneOptions {
  /** The live hero the card is drawn from, looked up again when the card is redrawn. */
  readonly hero: () => HTMLElement | null;
  /**
   * The hero image as a same-origin URL (`prepareCard` in `./hero`), or
   * `null` for a card without the photo. The caller owns it and revokes it
   * once the scene is disposed.
   */
  readonly blobUrl: string | null;
  /** Where the overlay goes: the page's `<body>`. */
  readonly host: HTMLElement;
  readonly breakStyle: BreakStyle;
}

export interface EnvelopeScene {
  readonly overlay: HTMLElement;
  /**
   * Resolves once the envelope, with the card's first upload in it, is drawn.
   * Until {@link reveal} the overlay is painted (the clone must be, to be
   * uploaded) but takes no taps and holds no focus. Rejects when the scene
   * cannot be built.
   */
  readonly ready: Promise<void>;
  /** Shows the overlay, gives its button focus and brings the envelope in. It comes to rest if {@link arm} does not follow. */
  reveal(): void;
  /** Lets taps open the envelope, keeps it floating until one does, and starts the idle prompt's timer. */
  arm(): void;
  /** Resolves on the final frame, the hero exactly. Rejects if the opening breaks. */
  readonly landed: Promise<void>;
  /** Fades the overlay out and removes it. */
  leave(): Promise<void>;
  dispose(): void;
}

export function createEnvelopeScene(options: EnvelopeSceneOptions): EnvelopeScene {
  const doc = options.host.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error("envelope: no window");

  const overlay = doc.createElement("div");
  overlay.setAttribute(OVERLAY_ATTR, "");
  overlay.dataset["state"] = "loading";
  overlay.dataset["phase"] = "sealed";
  const canvas = doc.createElement("canvas");
  canvas.setAttribute("content", "drawable");
  const button = doc.createElement("button");
  button.type = "button";
  const prompt = doc.createElement("span");
  prompt.setAttribute("data-envelope-prompt", "");
  prompt.textContent = OPEN_LABEL;
  button.append(prompt);
  overlay.append(canvas, button);
  options.host.append(overlay);

  let renderer: WebGLRenderer | null = null;
  let backlog: Backlog | null = null;
  let card: Card | null = null;
  let cardPaper: CardPaper | null = null;
  let envelope: EnvelopeModel | null = null;
  let seal: Seal | null = null;
  let layout: EnvelopeLayout | null = null;
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 1, 10_000);
  const light = createLight(scene);

  let viewport: Viewport = { width: 1, height: 1, dpr: 1 };
  let phase: Phase = "sealed";
  let phaseTime = 0;
  let rate = 1;
  let aloft = 0;
  let lift = 1;
  let strain = 0;
  let armed = false;
  let released = false;
  let fresh = true;
  let painted = false;
  let landWaitFrom = -1;
  let lastFrame = -1;
  let loop = 0;
  let drawRequest = 0;
  let resizeRequest = 0;
  let promptTimer = 0;
  let deadline = 0;
  let disposed = false;

  let resolveLanded: () => void = () => {};
  let rejectLanded: (error: unknown) => void = () => {};
  const landed = new Promise<void>((resolve, reject) => {
    resolveLanded = resolve;
    rejectLanded = reject;
  });
  landed.catch(() => {});

  const measure = (): Viewport => {
    const rect = overlay.getBoundingClientRect();
    return {
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
      dpr: Math.min(MAX_DPR, win.devicePixelRatio || 1),
    };
  };

  const fitCamera = () => {
    camera.aspect = viewport.width / viewport.height;
    const distance = fitDistance(viewport.height, FOV);
    camera.position.set(0, 0, distance);
    camera.near = Math.max(1, distance / 10);
    camera.far = distance * 4;
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    light.fit(viewport.width, viewport.height);
  };

  const buildPaper = () => {
    envelope?.group.removeFromParent();
    envelope?.shade.removeFromParent();
    layout = envelopeLayout(viewport.width, viewport.height);
    envelope = buildEnvelope(
      layout,
      {
        ground: cssVar(doc, "--color-surface-raised", cssVar(doc, "--color-bg", "#14261b")),
        ink: cssVar(doc, "--color-gold", "#c9a86a"),
      },
      Math.min(2, viewport.dpr),
    );
    seal = buildSeal({
      radius: layout.sealRadius,
      flap: envelope.flap,
      drop: viewport.height,
      font: displayFont(doc),
    });
    seal.group.position.copy(envelope.flap.position);
    envelope.group.add(seal.group);
    scene.add(envelope.group, envelope.shade);
  };

  const since = (start: Phase) => {
    const order = PHASES.indexOf(phase);
    const from = PHASES.indexOf(start);
    if (order < from) return 0;
    let time = phaseTime;
    for (let i = from; i < order; i++) time += PHASE_S[PHASES[i]!];
    return phase === "done" ? Number.POSITIVE_INFINITY : time;
  };

  const hold = (group: Group, [x, y, z, pitch, yaw, roll]: Stance) => {
    group.position.set(x, y, z);
    group.rotation.set(pitch, yaw, roll);
  };

  const pose = () => {
    if (!layout || !envelope || !seal || !cardPaper) return;
    const { width, height } = viewport;
    const air: Air = { width, height, layout };
    const done = phase === "done";
    const time = since("breaking");
    const launch = since("slide") / SLIDE_S;
    const flown = done ? 1 : since("fill") / FILL_S;
    const away = flown > 0;

    const body = done
      ? opening(air, RELEASE_S)
      : away
        ? sinking(air, flown * FILL_S)
        : blend(
            hovering(air, aloft, smooth(lift)),
            opening(air, time),
            smooth(time / (RELEASE_S * 0.36)),
          );
    hold(envelope.group, body);
    envelope.group.visible = !done;

    const { shade } = envelope;
    shade.visible = !done;
    shade.position.set(body[0] + width * 0.03, body[1] - height * 0.045, body[2] - height * 0.09);
    shade.rotation.z = body[5];
    shade.material.opacity = 1 - smooth(flown * 2.2);

    const lifted = done ? 0 : since("flap");
    const inPocket = pocketHeight(layout, launch);
    const above = inPocket + layout.cardHeight / 2 - layout.height / 2;
    const clearance = !away && above > 0 ? Math.PI - Math.atan2(DEPTH.CARD * 0.6, above) : 0;
    const rushed = Math.max(0, launch) * SLIDE_S;
    envelope.setFlap({
      angle: Math.max(
        Math.PI * thrown(lifted) + 0.2 * smooth(launch) - 0.8 * smooth((flown - 0.3) / 0.6),
        clearance,
      ),
      curl:
        0.55 * swell(lifted, 0, 0.36) -
        0.95 * swell(lifted, 0.14, 0.62) +
        0.34 * Math.sin(8.5 * rushed) ** 2 * Math.exp(-2.6 * rushed),
      twist: 0.12 * swell(lifted, 0.04, 0.6),
    });
    envelope.setFill(1 - launched(launch));

    hold(cardPaper.group, away ? flying(air, flown) : riding(air, body, launch));
    const fill = grown(flown);
    const cardWidth = lerp(layout.cardWidth, width, fill);
    const cardHeight = lerp(layout.cardHeight, height, fill);
    const shown = Math.min(1, (cardHeight * width) / cardWidth / height);
    cardPaper.texture.repeat.set(1, shown);
    cardPaper.texture.offset.set(0, (1 - shown) / 2);
    const airborne = done ? 0 : Math.max(0, launch - 0.25) * SLIDE_S;
    const calm = done ? 0 : 1 - smooth(flown);
    cardPaper.pose({
      width: cardWidth,
      height: cardHeight,
      edge: CARD_EDGE * calm,
      from: layout.height / 2 - inPocket,
      curl: calm * (-0.5 * swell(launch, 0.2, 2.1) + 0.6 * swell(flown, 0.1, 0.9)),
      flutter: calm * cardHeight * 0.024 * smooth(airborne / 0.25),
      beat: airborne * 1.9,
      cup: cardWidth * 0.09 * swell(flown, -0.2, 0.85) * calm,
      light: done ? 0 : 1 - clamp01(flown / 0.94) ** 3,
    });
  };

  const draw = () => {
    if (!renderer || disposed) return;
    pose();
    renderer.render(scene, camera);
  };

  const requestDraw = () => {
    if (loop || drawRequest || disposed) return;
    drawRequest = win.requestAnimationFrame(() => {
      drawRequest = 0;
      draw();
    });
  };

  const refreshCard = () => {
    if (!card) return;
    fresh = false;
    const refreshing = card.refresh(viewport);
    void (async () => {
      await refreshing;
      fresh = true;
    })();
  };

  const enter = (next: Phase) => {
    phase = next;
    overlay.dataset["phase"] = next;
    if (next === "slide") refreshCard();
  };

  const floatOn = (gap: number) => {
    const dt = Math.min(LONGEST_WAIT_S, gap);
    aloft += dt;
    const rising = armed || aloft < UNARMED_FLOAT_S;
    lift = clamp01(lift + (rising ? dt : -dt) / LIFT_S);
    strain = gap > SLOW_FRAME_S ? strain + 1 : Math.max(0, strain - STRAIN_RELIEF);
    return aloft < ARRIVE_S || ((rising || lift > 0) && strain < STRAIN_LIMIT);
  };

  const advance = (dt: number, now: number) => {
    seal?.update(dt);
    phaseTime += dt;
    if (phase === "breaking" && phaseTime >= BREAK_S && released) {
      phaseTime -= BREAK_S;
      enter("flap");
    }
    if (phase === "flap" && phaseTime >= FLAP_S) {
      phaseTime -= FLAP_S;
      enter("slide");
    }
    if (phase === "slide" && phaseTime >= SLIDE_S) {
      phaseTime -= SLIDE_S;
      enter("fill");
    }
    if (phase === "fill" && phaseTime >= FILL_S) {
      if (landWaitFrom < 0) landWaitFrom = now;
      if (fresh || now - landWaitFrom >= LAND_WAIT_MS) {
        phaseTime = 0;
        enter("done");
      }
    }
  };

  const frame = (now: number) => {
    loop = 0;
    if (disposed) return;
    try {
      if (phase === "sealed" && backlog?.full()) {
        loop = win.requestAnimationFrame(frame);
        return;
      }
      const gap = lastFrame < 0 ? 0 : (now - lastFrame) / 1000;
      lastFrame = now;
      const floating = floatOn(gap);
      if (phase !== "sealed") advance(Math.min(MAX_FRAME_S, gap) * rate, now);
      draw();
      if (phase === "sealed") {
        if (!floating) return;
        backlog?.add();
      }
      if (phase === "done") {
        win.clearTimeout(deadline);
        resolveLanded();
        return;
      }
      loop = win.requestAnimationFrame(frame);
    } catch (error) {
      rejectLanded(error);
    }
  };

  const play = () => {
    lastFrame = -1;
    if (loop) return;
    if (drawRequest) win.cancelAnimationFrame(drawRequest);
    drawRequest = 0;
    loop = win.requestAnimationFrame(frame);
  };

  const start = () => {
    deadline = win.setTimeout(() => {
      if (phase !== "done") rejectLanded(new Error("envelope: the opening did not land"));
    }, OPENING_DEADLINE_MS);
    phaseTime = 0;
    enter("breaking");
    delete overlay.dataset["prompt"];
    win.clearTimeout(promptTimer);
    overlay.setAttribute(BREAK_ATTR, options.breakStyle);
    const breaking = seal?.break(options.breakStyle);
    void (async () => {
      await breaking;
      released = true;
    })();
    play();
  };

  button.addEventListener("click", () => {
    if (!armed || disposed || overlay.dataset["state"] !== "shown") return;
    if (phase === "sealed") {
      haptic("open");
      start();
    } else if (phase !== "done") {
      rate = nextRate(rate);
    }
  });

  canvas.addEventListener("webglcontextlost", () => {
    rejectLanded(new Error("envelope: WebGL context lost"));
  });

  const onFocusIn = (event: FocusEvent) => {
    if (phase !== "sealed" || overlay.dataset["state"] !== "shown") return;
    const target = event.target;
    if (!(target instanceof Node) || overlay.contains(target)) return;
    if (target instanceof Element && target.closest("dialog[open]")) return;
    button.focus({ preventScroll: true });
  };
  doc.addEventListener("focusin", onFocusIn);

  const resize = () => {
    resizeRequest = 0;
    if (disposed || !renderer || phase === "done") return;
    const next = measure();
    if (
      next.width === viewport.width &&
      next.height === viewport.height &&
      next.dpr === viewport.dpr
    ) {
      return;
    }
    viewport = next;
    renderer.setPixelRatio(viewport.dpr);
    renderer.setSize(viewport.width, viewport.height, false);
    fitCamera();
    const outgrown = phase === "sealed" ? [seal, envelope] : [];
    if (phase === "sealed") buildPaper();
    draw();
    for (const old of outgrown) old?.dispose();
    refreshCard();
  };

  const onResize = () => {
    if (disposed || resizeRequest) return;
    resizeRequest = win.requestAnimationFrame(resize);
  };
  win.addEventListener("resize", onResize);

  const ready = (async () => {
    if (!options.hero()) throw new Error("envelope: no hero");
    await doc.fonts?.load(`600 100px ${displayFont(doc)}`).catch(() => []);
    if (disposed) throw new Error("envelope: disposed");

    viewport = measure();
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: viewport.dpr < 2 });
    const gl = canvas.getContext("webgl2");
    if (gl) backlog = createBacklog(gl);
    renderer.debug.checkShaderErrors = isDevelopment;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(viewport.dpr);
    renderer.setSize(viewport.width, viewport.height, false);
    fitCamera();
    buildPaper();
    card = createCard({
      canvas,
      renderer,
      hero: options.hero,
      blobUrl: options.blobUrl,
      viewport,
      onUpload: () => {
        if (painted) requestDraw();
      },
    });
    cardPaper = createCardPaper(card.texture);
    scene.add(cardPaper.group);
    renderer.compile(scene, camera);
    await card.firstUpload;
    if (disposed) throw new Error("envelope: disposed");
    draw();
    painted = true;
  })();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (loop) win.cancelAnimationFrame(loop);
    if (drawRequest) win.cancelAnimationFrame(drawRequest);
    if (resizeRequest) win.cancelAnimationFrame(resizeRequest);
    win.clearTimeout(promptTimer);
    win.clearTimeout(deadline);
    doc.removeEventListener("focusin", onFocusIn);
    win.removeEventListener("resize", onResize);
    card?.dispose();
    seal?.dispose();
    envelope?.dispose();
    cardPaper?.dispose();
    light.dispose();
    const lost = renderer?.getContext().isContextLost() ?? true;
    renderer?.dispose();
    if (!lost) renderer?.forceContextLoss();
    overlay.remove();
    rejectLanded(new Error("envelope: disposed"));
  };

  return {
    overlay,
    ready,
    landed,
    reveal() {
      overlay.dataset["state"] = "shown";
      button.focus({ preventScroll: true });
      play();
    },
    arm() {
      if (armed || disposed) return;
      armed = true;
      overlay.dataset["armed"] = "";
      button.focus({ preventScroll: true });
      if (phase === "sealed") {
        if (overlay.dataset["state"] === "shown") play();
        promptTimer = win.setTimeout(() => {
          if (phase === "sealed") overlay.dataset["prompt"] = "";
        }, PROMPT_DELAY_MS);
      }
    },
    leave() {
      return new Promise<void>((resolve) => {
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          dispose();
          resolve();
        };
        overlay.addEventListener("transitionend", finish, { once: true });
        win.setTimeout(finish, 400);
        overlay.dataset["state"] = "leaving";
      });
    },
    dispose,
  };
}
