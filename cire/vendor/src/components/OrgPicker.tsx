import { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import Loading from "@cire/ui/loading";
import { useAuth } from "@shared/rp-auth/solid";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { createResource, createSignal, For, Show } from "solid-js";

import { friendlyError } from "../lib/api";
import { OSN_ACCOUNT_URL } from "../lib/osn";
import { listMyOrgs, type OrgSummary } from "../lib/vendor-store";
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
 * must create one in musubi first.
 *
 * The empty state links to musubi's organisation settings (`OSN_ACCOUNT_URL`
 * in `lib/osn.ts`): a page that names its own way out also opens it, rather
 * than telling the vendor where to go with nothing to click.
 */
export default function OrgPicker(props: OrgPickerProps) {
  const { authFetch } = useAuth();

  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [orgs] = createResource(async () => {
    const handed = props.orgs;
    if (handed) return handed;
    try {
      return await listMyOrgs(authFetch);
    } catch (err) {
      setLoadError(friendlyError(err));
      return [];
    }
  });

  // Loaded, no error, and the caller belongs to no organisations.
  const isEmpty = () => !orgs.loading && !loadError() && (orgs() ?? []).length === 0;

  return (
    <div class="flex flex-col gap-6">
      <Show when={loadError()}>
        {(message) => (
          <Notice tone="danger" alert>
            {message()}
          </Notice>
        )}
      </Show>

      <Show when={orgs.loading}>
        <Loading label="Loading your organisations…" />
      </Show>

      <Show when={(orgs() ?? []).length > 0}>
        <div class="flex flex-col gap-3">
          <Eyebrow as="h2">Your organisations</Eyebrow>
          {/* One column until there is room for two whole cards. An org row is
              a name and a handle — short enough that a single column on a
              widescreen is mostly empty space. */}
          <ul class="auto-grid list-none p-0 [--auto-grid-min:20rem]">
            <For each={orgs()}>
              {(org) => (
                <li class="contents">
                  {/* A `<button>` wearing `cardClass`, which is the form
                      `@cire/ui`'s Card exports its classes FOR: the whole
                      rectangle is the control, and `<div role="button">` is a
                      worse answer than either a div or a button. */}
                  <button
                    type="button"
                    onClick={() => props.onPick(org)}
                    class={`${cardClass({ interactive: true })} gap-1`}
                  >
                    <span class="font-body text-text font-medium">{org.name}</span>
                    <span class="font-body text-text-muted text-ui-sm">@{org.handle}</span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <Show when={isEmpty()}>
        <EmptyState
          title="No organisations yet"
          description="Vendors publish through an OSN organisation, and your account isn't in one. Create one in musubi, then come back here to publish your listing."
          action={
            <a
              href={`${OSN_ACCOUNT_URL}/settings/organisations`}
              target="_blank"
              rel="noopener noreferrer"
              class={buttonClass({ variant: "outline" })}
            >
              Create one in musubi
              <span aria-hidden="true">↗</span>
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          }
        />
      </Show>
    </div>
  );
}
