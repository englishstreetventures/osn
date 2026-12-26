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

const FIELD = "input, select, textarea";
const CHANGES = /^(?:.|Arrow\w+|Home|End|Page\w+|Enter|Escape|F4|Backspace|Delete)$/u;

const isChord = ({ key, ctrlKey, metaKey }: KeyboardEvent) =>
  key.length === 1 && (ctrlKey || metaKey);

const changesField = (event: KeyboardEvent) =>
  event.target instanceof Element &&
  event.target.matches(FIELD) &&
  CHANGES.test(event.key) &&
  !isChord(event);

/**
 * Setup's frame, over the whole window: its bar, the desk the invitation is made
 * on, and the page being shown beside it or, in a narrow window, under it. A page
 * is drawn afresh each time it is come to, and only then. A new wedding's opens
 * from the dark. From the last press on it takes no other, and no field changes:
 * the envelope shuts, the seal goes down, and a wave from the button leaves the
 * dashboard. Focus can still be moved, and stays where it is until then.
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
    const refuse = (event: Event) => {
      if (session.frame() === "open") return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onClick = (event: MouseEvent) => {
      const { target, detail, clientX } = event;
      const button = target instanceof Element ? target.closest("button") : null;
      if (button && session.frame() === "open") wave.aim(button, detail === 0 ? null : clientX);
      refuse(event);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (changesField(event)) refuse(event);
    };
    const stopped = new AbortController();
    const listening = { capture: true, signal: stopped.signal };
    frame.addEventListener("click", onClick, listening);
    frame.addEventListener("keydown", onKeyDown, listening);
    frame.addEventListener("beforeinput", refuse, listening);
    frame.addEventListener("mousedown", refuse, listening);
    return () => stopped.abort();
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
