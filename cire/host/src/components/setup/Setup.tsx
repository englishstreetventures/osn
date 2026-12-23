import { type Component, createEffect, onSettled, Show, untrack } from "solid-js";

import { theme } from "../../lib/preferences";
import CountryPage from "./CountryPage";
import { followKeyboard } from "./follow-keyboard";
import { createLastWave } from "./last-wave";
import { copyLeaving } from "./leave-page";
import MonthPage from "./MonthPage";
import NamesPage from "./NamesPage";
import type { SetupPageProps } from "./page-parts";
import PartnerPage from "./PartnerPage";
import PlanPage from "./PlanPage";
import { createEnvelope } from "./scene/beat";
import { createDesk } from "./scene/desk";
import { createOpening } from "./scene/opening";
import Scene from "./scene/Scene";
import type { SetupPage } from "./setup-pages";
import { createSetupSession, type SetupProps } from "./setup-session";
import SetupBar from "./SetupBar";
import SetupFacts from "./SetupFacts";
import SizePage from "./SizePage";

import "./setup.css";
import "./scene/scene.css";

const PAGES = {
  names: NamesPage,
  partner: PartnerPage,
  country: CountryPage,
  month: MonthPage,
  size: SizePage,
  plan: PlanPage,
} satisfies Record<SetupPage, Component<SetupPageProps>>;

const FIRST_VISIT = 1;

/**
 * Setup's frame, over the whole window: its bar, the desk the invitation is made
 * on, and the page being shown beside it or, in a narrow window, under it. A page
 * is drawn afresh each time it is come to, and only then. A new wedding's opens
 * from the dark. From the last press on it takes no other: the envelope shuts,
 * the seal goes down, and a wave from the button leaves the dashboard.
 */
export default function Setup(props: SetupProps) {
  let frame!: HTMLDivElement;
  let ask!: HTMLElement;
  let question!: HTMLDivElement;
  const envelope = createEnvelope();
  const wave = createLastWave(() => frame);
  const session = createSetupSession(props, envelope, wave);
  const opening = createOpening(
    untrack(() => props.openedFor === null),
    () => frame.querySelector<HTMLElement>(".sc-dark") ?? undefined,
  );
  const desk = createDesk(session, opening, envelope);

  onSettled(() => followKeyboard(frame));
  onSettled(() => {
    const aim = ({ target }: Event) => {
      const button = target instanceof Element ? target.closest("button") : null;
      if (button && frame.contains(button) && session.frame() === "open") wave.aim(button);
    };
    const onClick = (event: MouseEvent) => {
      aim(event);
      if (session.frame() === "open") return;
      event.preventDefault();
      event.stopPropagation();
    };
    // WARNING: listen on the window: the wave reads which side was pressed in its own capture listener on the document, and must know its button by then.
    window.addEventListener("pointerdown", aim, { capture: true, passive: true });
    frame.addEventListener("click", onClick, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", aim, { capture: true });
      frame.removeEventListener("click", onClick, { capture: true });
    };
  });

  let leave: (() => void) | null = null;
  createEffect(
    () => {
      const { key } = session.visit();
      leave = question ? copyLeaving(ask, question, frame.scrollTop) : null;
      return key;
    },
    (_key, was) => {
      if (was === undefined) return;
      frame.scrollTop = 0;
      leave?.();
      leave = null;
    },
  );

  return (
    <div
      ref={frame}
      data-setup={session.frame()}
      data-tone={theme()}
      data-hue={desk.light() ? "" : undefined}
      style={desk.light()?.vars ?? {}}
      class="@container/frame fixed inset-0 z-40 overflow-x-clip overflow-y-auto overscroll-contain"
    >
      <div class="chrome-scope flex min-h-full flex-col">
        <SetupBar session={session} />
        <div class="sc-stage" data-opening={opening()}>
          <Scene desk={desk} />
          <SetupFacts session={session} desk={desk} />
        </div>
        <div class="sc-iris" aria-hidden="true" />
        <div class="sc-dark" aria-hidden="true" />
        <div class="sc-body">
          <main ref={ask} class="sc-ask" data-wide={desk.page() === "plan" ? "" : undefined}>
            <SetupFacts session={session} desk={desk} />
            <div
              ref={question}
              class="view-arrive @container/page"
              data-swapped={session.visit().key > FIRST_VISIT ? "" : undefined}
            >
              <Show when={session.visit().key} keyed>
                {(_visit) => {
                  const Page = PAGES[untrack(session.visit).page];
                  return <Page session={session} />;
                }}
              </Show>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
