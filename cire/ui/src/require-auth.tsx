import { useAuth } from "@shared/rp-auth/solid";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, Match, type ParentProps, Switch } from "solid-js";

import Loading from "./loading";
import SessionOutage from "./session-outage";

type AuthGateState = "loading" | "unavailable" | "signed_out" | "signed_in";

/**
 * The portals' gate: what stands in for a portal until its session is known.
 *
 * - A session draws the portal, and goes on drawing it when a later check
 *   fails, since the last answer still stands.
 * - No answer yet is "Checking session…".
 * - A check that failed is `SessionOutage`, never a trip to sign-in: the person
 *   may well be signed in.
 * - Signed out calls `onSignedOut`, where each portal keeps its own redirect.
 *
 * `frame` is the portal's own `<main>`, drawn around whichever of these stands
 * in while the gate is shut.
 * Runs inside `@shared/rp-auth/solid`'s `AuthProvider`.
 */
export default function RequireAuth(
  props: ParentProps<{
    frame: (props: ParentProps) => JSX.Element;
    onSignedOut: () => void;
  }>,
) {
  const auth = useAuth();

  const gateState = createMemo<AuthGateState>(() => {
    const session = auth.session();
    if (session) return "signed_in";
    if (session === null) return "signed_out";
    return auth.sessionError() === null ? "loading" : "unavailable";
  });

  createEffect(gateState, (state) => {
    if (state === "signed_out") props.onSignedOut();
  });

  return (
    <Switch>
      <Match when={gateState() === "signed_in"}>{props.children}</Match>
      <Match when={gateState() === "unavailable"}>
        <props.frame>
          <SessionOutage reason={auth.sessionError() ?? "server"} onRetry={() => auth.refresh()} />
        </props.frame>
      </Match>
      <Match when={true}>
        <props.frame>
          <Loading label="Checking session…" />
        </props.frame>
      </Match>
    </Switch>
  );
}
