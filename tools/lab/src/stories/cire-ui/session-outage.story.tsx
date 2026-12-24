import SessionOutage from "@cire/ui/session-outage";
import type { JSX } from "@solidjs/web";
import { type ComponentProps, For } from "solid-js";

import type { Story, StoryArgs } from "../../lab/types.ts";
import { Eyebrow, Gallery, Mono } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/SessionOutage", layout: "padded" as const };

type Outage = ComponentProps<typeof SessionOutage>;

type ThemeChoice = CireTheme | "both";

const THEME_OPTIONS = ["both", "dark", "light"] as const;

const CHECK_MS = 1200;

function themesFor(choice: ThemeChoice): CireTheme[] {
  return choice === "both" ? ["dark", "light"] : [choice];
}

const checkAgain: Outage["onRetry"] = () =>
  new Promise((done) => {
    setTimeout(() => done(undefined), CHECK_MS);
  });

function Gate(props: { theme: CireTheme; reason: Outage["reason"] }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-72 flex-col gap-5 border p-5"
      style={cireStyle(props.theme)}
    >
      <Eyebrow>cire · {props.theme}</Eyebrow>
      <SessionOutage reason={props.reason} onRetry={checkAgain} />
    </div>
  );
}

interface ThemeArgs extends StoryArgs {
  cireTheme: ThemeChoice;
}

const themeControl = { cireTheme: { kind: "select" as const, options: THEME_OPTIONS } };

const PRESS: JSX.Element = (
  <>
    Press <Mono>Try again</Mono>: the button reads "Checking…" for just over a second, nothing
    moves, and the stub check fails again, so the words are read out again. In the app a session
    opens the portal.
  </>
);

function state(title: string, intro: JSX.Element, reason: Outage["reason"]): Story<ThemeArgs> {
  return {
    args: { cireTheme: "both" },
    controls: themeControl,
    render: (args) => (
      <Gallery
        title={`cire/ui SessionOutage — ${title}`}
        intro={
          <>
            {intro} {PRESS}
          </>
        }
      >
        <div class="flex flex-wrap items-start gap-6">
          <For each={themesFor(args.cireTheme)}>
            {(theme) => <Gate theme={theme} reason={reason} />}
          </For>
        </div>
      </Gallery>
    ),
  };
}

export const Network = state(
  "network",
  <>
    Both portals' screen when the session check never reached Cire: the danger notice, with the
    retry inside it.
  </>,
  "network",
);

export const Server = state(
  "server",
  <>Cire answered the check with an error: the danger notice.</>,
  "server",
);

export const RateLimit = state(
  "rate limit",
  <>Cire refused the check as one too many: the warn notice, since waiting clears it.</>,
  "rate_limited",
);
