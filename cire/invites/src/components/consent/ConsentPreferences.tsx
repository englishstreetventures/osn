import Button, { proseLinkClass } from "@cire/ui/button";
import { CATEGORY_LIST, type ConsentCategory } from "@cire/ui/consent-categories";
import { gatedVendorsInCategory } from "@cire/ui/consent-vendors";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Modal } from "@shared/ui/ui/modal";
import { ModalFooter } from "@shared/ui/ui/modal-parts";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, For, Show } from "solid-js";

import type { ConsentGrants } from "../../lib/consent/record";
import { closeConsentPreferences, currentGrants, saveShownConsent } from "../../lib/consent/store";

const SWITCHES = CATEGORY_LIST.filter((category) => !category.required);

/**
 * The "Choose" sheet — one switch per third party the guest can refuse (the
 * Pinterest moodboard, the Google venue map, the visit count) and Save. Nothing
 * else: what the site stores to work at all is necessary, needs no switch, and
 * is described in the privacy notice.
 *
 * Switches are seeded from the guest's stored decision and edited LOCALLY
 * until they press Save. Writing each flip straight through to the cookie
 * would mean a guest who opened the sheet to read it, flicked a switch to see
 * what it covered, and then closed it had silently granted consent they never
 * confirmed. Nothing here persists without the explicit Save, so Save stays in
 * view at every height: the rows scroll above it.
 */
export function ConsentPreferences() {
  const titleId = createUniqueId();
  const descriptionId = createUniqueId();

  const [draft, setDraft] = createSignal<ConsentGrants>({ ...currentGrants() });
  const [open, setOpen] = createSignal(true);
  const touched = new Set<ConsentCategory>();

  function toggle(category: ConsentCategory, next: boolean) {
    touched.add(category);
    setDraft((current) => ({ ...current, [category]: next }));
  }

  return (
    <Modal
      open={open()}
      onClose={() => setOpen(false)}
      afterClose={closeConsentPreferences}
      labelledBy={titleId}
      aria-describedby={descriptionId}
      presentation="sheet"
      surface="ground"
      class="max-w-lg"
      frame
    >
      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-8 pb-6">
        <h2 id={titleId} class="font-display text-text text-ui-lg leading-ui-tight font-light">
          Privacy choices
        </h2>
        <p id={descriptionId} class="font-body text-text-muted text-ui-sm leading-ui-normal mt-2">
          Choose what the invite may use. You can change this at any time from the link in the
          footer of any page.
        </p>
        <p class="font-body text-text-muted/80 text-ui-sm leading-ui-normal mt-1.5">
          What you turn off stops when you save, and the page may reload. Data already sent can't be
          recalled.
        </p>

        <div class="mt-5 flex flex-col gap-4">
          <For each={SWITCHES}>
            {(category) => (
              <SwitchRow
                id={category.id}
                title={category.title}
                summary={category.summary}
                checked={draft()[category.id]}
                onChange={(next) => toggle(category.id, next)}
              />
            )}
          </For>
        </div>
      </div>

      <ModalFooter class="mb-[env(safe-area-inset-bottom)] shrink-0">
        <Button
          variant="primary"
          size="sm"
          class="mr-2"
          onClick={() => saveShownConsent(draft(), [...touched])}
        >
          Save choices
        </Button>
      </ModalFooter>
    </Modal>
  );
}

function SwitchRow(props: {
  id: ConsentCategory;
  title: string;
  summary: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}): JSX.Element {
  const vendor = () => gatedVendorsInCategory(props.id)[0];

  return (
    <div class="border-border/60 bg-surface-raised/40 rounded-sm border px-4 py-3.5">
      <Checkbox
        box="native"
        checked={props.checked}
        onChange={props.onChange}
        label={props.title}
        description={props.summary}
        note={
          <Show when={vendor()?.privacyUrl}>
            {(url) => (
              <p class="font-body text-text-muted text-ui-xs leading-ui-snug">
                <Show when={vendor()?.transfer}>{(transfer) => <>{transfer()} · </>}</Show>
                <a href={url()} target="_blank" rel="noopener noreferrer" class={proseLinkClass()}>
                  privacy policy <span aria-hidden="true">↗</span>
                  <span class="sr-only"> (opens in a new tab)</span>
                </a>
              </p>
            )}
          </Show>
        }
      />
    </div>
  );
}
