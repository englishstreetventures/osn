import { createEffect, createMemo, createSignal, onSettled } from "solid-js";

import { theme } from "../../../lib/preferences";
import { LINEN } from "./art";
import Card from "./Card";
import { Fallen, Leafy, Light } from "./Cloth";
import type { Desk } from "./desk";
import { EASE_OUT, fade, still } from "./motion";
import { Defs, EnvelopeBack, EnvelopeFront, envelopesFor, Mail, pilesFor, Seal } from "./Post";
import Stamp from "./Stamp";
import { paperTile } from "./texture";

const GHOST_MS = 240;
const LOW_WITHOUT_A_MONTH = 0.3;
const MANY_FROM = 200;
const MANY_TO = 10_000;

/**
 * The invitation being made, on a linen cloth lit by the month it is for. A
 * picture and nothing else: it is hidden from assistive technology, holds
 * nothing that takes focus, and all it shows is in words on the page. Nothing
 * waits for its pictures; one that does not arrive leaves the plain cloth.
 */
export default function Scene(props: { desk: Desk }) {
  let world!: HTMLDivElement;
  const [paper, setPaper] = createSignal("");
  const [isLit, setIsLit] = createSignal(false);
  onSettled(() => {
    setPaper(
      paperTile(0.17, [
        [60, 1],
        [124, 1],
      ]),
    );
  });

  const pose = createMemo(() => {
    const { envelope, page, guests } = props.desk;
    const beat = envelope.beat();
    if (beat !== "idle") return beat;
    return page() === "size" && envelopesFor(guests()) > 0 ? "mail" : page();
  });

  let ghost: HTMLElement | undefined;
  createEffect(
    () => {
      const now = pose();
      if (world && still()) {
        ghost = world.cloneNode(true) as HTMLElement;
        for (const named of ghost.querySelectorAll("[id]")) named.removeAttribute("id");
      }
      return now;
    },
    (_now, was) => {
      const last = ghost;
      ghost = undefined;
      if (was === undefined || !last) return;
      world.after(last);
      fade(last, [1, 0], { duration: GHOST_MS, easing: EASE_OUT, hold: true }, () => last.remove());
    },
  );

  const isCounting = () => props.desk.page() === "size" && props.desk.envelope.beat() === "idle";
  const lift = () => (isCounting() ? pilesFor(props.desk.guests())[0]! : 0);
  const many = () => {
    if (!isCounting()) return 0;
    const over = Math.log(Math.max(props.desk.guests(), 1) / MANY_FROM);
    return Math.min(1, Math.max(0, over / Math.log(MANY_TO / MANY_FROM)));
  };
  const sun = () => (still() ? 0 : (props.desk.light()?.across ?? 0));
  const low = () =>
    still() ? LOW_WITHOUT_A_MONTH : (props.desk.light()?.low ?? LOW_WITHOUT_A_MONTH);

  return (
    <div
      class="sc-scene"
      aria-hidden="true"
      data-tone={theme()}
      data-wide={props.desk.page() === "plan" ? "" : undefined}
      data-opening={props.desk.opening()}
      style={{
        "--grain": paper() ? `url(${paper()})` : "none",
        "--weave": `url(${LINEN.weave})`,
        "--folds": `url(${LINEN.folds})`,
        "--sun": sun().toFixed(3),
        "--low": low().toFixed(3),
        "--lift": lift(),
        "--many": many().toFixed(3),
      }}
    >
      <Defs paper={paper()} />
      <div class="sc-desk" />
      <Light desk={props.desk} class="sc-on-desk" />
      <div class="sc-linen" />
      <div class="sc-foot" />
      <Fallen desk={props.desk} />
      <div
        ref={world}
        class="sc-world"
        data-pose={pose()}
        data-reopened={props.desk.envelope.reopened() ? "" : undefined}
      >
        <div class="sc-rig">
          <Mail desk={props.desk} />
          <EnvelopeBack desk={props.desk} />
          <Card desk={props.desk} />
          <EnvelopeFront desk={props.desk} />
          <Stamp desk={props.desk} />
          <Seal desk={props.desk} />
        </div>
      </div>
      <div class="sc-fall" data-lit={isLit() ? "" : undefined}>
        <Light desk={props.desk} class="sc-in-shade" />
        <Leafy desk={props.desk} onLit={() => void setIsLit(true)} />
      </div>
      <div class="sc-vignette" />
    </div>
  );
}
