import { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, For, Show } from "solid-js";

import { friendlyError } from "../lib/api";
import { OSN_ACCOUNT_URL } from "../lib/osn";
import { listMyOrgs, type OrgSummary } from "../lib/vendor-store";
import HollowWait from "./HollowWait";
import { SAMPLE_ORG } from "./PaneParts";

type OrgTile = Pick<OrgSummary, "id" | "name" | "handle">;

const SAMPLE_ORGS: OrgTile[] = [{ id: "sample", ...SAMPLE_ORG }];

function OrgList<T extends OrgTile>(props: { orgs: readonly T[]; onPick: (org: T) => void }) {
  return (
    <div class="flex flex-col gap-3">
      <Eyebrow as="h2">Your organisations</Eyebrow>
      <ul class="auto-grid list-none p-0 [--auto-grid-min:20rem]">
        <For each={props.orgs}>
          {(org) => (
            <li class="contents">
              <button
                type="button"
                data-skeleton="text"
                onClick={() => props.onPick(org)}
                class={`${cardClass({ interactive: true })} gap-1`}
              >
                <span class="font-body text-text font-medium wrap-anywhere">{org.name}</span>
                <span class="font-body text-text-muted text-ui-sm wrap-anywhere">
                  {`@${org.handle}`}
                </span>
              </button>
            </li>
          )}
        </For>
      </ul>
    </div>
  );
}

/** The list on its way: one organisation, as most vendors have, drawn hollow. */
export function OrgListOutline() {
  return <OrgList orgs={SAMPLE_ORGS} onPick={() => {}} />;
}

interface OrgPickerProps {
  onPick: (org: OrgSummary) => void;
  /**
   * The vendor's organisations, when the dashboard has just read them and
   * found no match for an address; read once, as the picker opens. Without
   * it the picker reads the list itself.
   */
  orgs?: OrgSummary[];
}

/**
 * Lists the OSN organisations the signed-in vendor belongs to and lets them
 * pick one. Organisation *creation* is deliberately NOT here — an organisation
 * is an OSN account-level entity, created and managed in the OSN app, not the
 * vendor portal. A vendor with no organisation sees the empty state below and
 * must create one in Musubi first, as their main profile, the one Cire signs
 * them in as.
 *
 * The empty state links to Musubi's Organisations page (`OSN_ACCOUNT_URL`
 * in `lib/osn.ts`): a page that names its own way out also opens it, rather
 * than telling the vendor where to go with nothing to click.
 */
export default function OrgPicker(props: OrgPickerProps) {
  const { authFetch } = useAuth();

  const [loadError, setLoadError] = createSignal<string | null>(null);
  const orgs = createMemo(
    async () => {
      const handed = props.orgs;
      if (handed) return handed;
      try {
        return await listMyOrgs(authFetch);
      } catch (err) {
        setLoadError(friendlyError(err));
        return [];
      }
    },
    { loadingValue: undefined },
  );

  const isEmpty = () => orgs() !== undefined && !loadError() && orgs()!.length === 0;

  return (
    <div class="flex flex-col gap-6">
      <Show when={loadError()}>
        {(message) => (
          <Notice tone="danger" alert>
            {message()}
          </Notice>
        )}
      </Show>

      <Show when={orgs() === undefined}>
        <HollowWait says="Loading your organisations…">
          <OrgListOutline />
        </HollowWait>
      </Show>

      <Show when={(orgs() ?? []).length > 0}>
        <OrgList orgs={orgs() ?? []} onPick={(org) => props.onPick(org)} />
      </Show>

      <Show when={isEmpty()}>
        <EmptyState
          title="No organisations yet"
          description="Vendors publish through a Musubi organisation, and your main profile, the one Cire uses, isn't in one. Switch to it in Musubi and create one, then come back here to publish your listing."
          action={
            <a
              href={`${OSN_ACCOUNT_URL}/organisations`}
              target="_blank"
              rel="noopener noreferrer"
              class={buttonClass({ variant: "outline" })}
            >
              Create one in Musubi
              <span aria-hidden="true">↗</span>
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          }
        />
      </Show>
    </div>
  );
}
