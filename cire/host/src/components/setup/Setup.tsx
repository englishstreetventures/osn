import { type Component, Show, untrack } from "solid-js";

import CountryPage from "./CountryPage";
import MonthPage from "./MonthPage";
import NamesPage from "./NamesPage";
import type { SetupPageProps } from "./page-parts";
import PartnerPage from "./PartnerPage";
import PlanPage from "./PlanPage";
import type { SetupPage } from "./setup-pages";
import { createSetupSession, type SetupProps } from "./setup-session";
import SetupBar from "./SetupBar";
import SizePage from "./SizePage";

const PAGES = {
  names: NamesPage,
  partner: PartnerPage,
  country: CountryPage,
  month: MonthPage,
  size: SizePage,
  plan: PlanPage,
} satisfies Record<SetupPage, Component<SetupPageProps>>;

/**
 * Setup's frame, over the whole window: its bar, and the page being shown. A
 * page is drawn afresh each time it is come to, and only then.
 */
export default function Setup(props: SetupProps) {
  const session = createSetupSession(props);
  return (
    <div
      data-setup={session.frame()}
      class="bg-bg fixed inset-0 z-40 overflow-y-auto overscroll-contain"
    >
      <SetupBar session={session} />
      <main class="page-frame @container/page py-8">
        <div class="max-w-xl">
          <Show when={session.visit().key} keyed>
            {(_visit) => {
              const Page = PAGES[untrack(session.visit).page];
              return <Page session={session} />;
            }}
          </Show>
        </div>
      </main>
    </div>
  );
}
