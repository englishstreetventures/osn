import SegmentedTabs from "@cire/ui/segmented-tabs";
import type { JSX } from "@solidjs/web";
import type { Component } from "solid-js";
import { createSignal, createUniqueId, For, lazy, Loading, Show } from "solid-js";

import { haptic } from "../lib/touch-feedback";
import { confirmNavigation } from "../lib/unsaved-guard";
import { FileSpreadsheet, TableProperties } from "./icons";
import type { ImportKind } from "./ImportPanel";
import PanelLoading from "./PanelLoading";
import {
  createCompact,
  useViewBar,
  ViewBar,
  ViewBarContext,
  type ViewBarContextValue,
} from "./ViewBar";

const loadImportPanel = () => import("./ImportPanel");
const ImportPanel = lazy(loadImportPanel);

function warmImportPanel(): void {
  void loadImportPanel().catch(() => {});
}

type EditMode = "editor" | "import";

const MODES: {
  id: EditMode;
  label: string;
  hint: string;
  icon: Component<{ class?: string; strokeWidth?: number; "aria-hidden"?: "true" }>;
}[] = [
  { id: "editor", label: "Web editor", hint: "Edit here, row by row", icon: TableProperties },
  {
    id: "import",
    label: "Spreadsheet import",
    hint: "Upload a CSV and preview the diff",
    icon: FileSpreadsheet,
  },
];

const NARROW_BAR_REM = { guests: 56, events: 36 } as const satisfies Record<ImportKind, number>;
const OWN_ROW_REM = { guests: 342 / 16, events: 0 } as const satisfies Record<ImportKind, number>;

/**
 * A module's Edit sub-tab: the same data, two ways in — the on-page editor, or a
 * CSV upload. They are the same job (this module's rows, previewed as a diff,
 * applied in one write), so they belong behind one choice rather than in two
 * different corners of the portal. Import used to sit above the guest list on the
 * Guests module's READ tab and carried BOTH sheets, which is how the events
 * import ended up somewhere an organiser editing the schedule would never look.
 *
 * The editor is the default: it needs no file, no template, and no format guide.
 *
 * Switching to import UNMOUNTS the editor, so an unsaved draft would go with it —
 * hence {@link confirmNavigation}, the same guard the module rail asks before it
 * swaps a dirty write surface out. The editor registers its dirty-check while
 * mounted, so a clean draft switches silently.
 *
 * `editor` is a function, not a slot: rendering it eagerly would mount (and,
 * being lazy, fetch) the editor chunk even when the organiser lands straight in
 * import mode.
 */
export default function EditWorkspace(props: {
  weddingId: string;
  kind: ImportKind;
  editor: () => JSX.Element;
  /** True for an owner: the import offers the current rows as a download. */
  canManage?: boolean;
  /** Drawn alone, outside the module shell: whether the switch shows its
   *  icons alone. Inside the shell the panel's width decides. */
  compact?: boolean;
}) {
  const [mode, setMode] = createSignal<EditMode>("editor");
  const { compact } = createCompact(
    () => NARROW_BAR_REM[props.kind],
    () => props.compact ?? false,
  );
  const { compact: ownRow } = createCompact(
    () => OWN_ROW_REM[props.kind],
    () => false,
  );
  const baseId = createUniqueId();
  const hintId = (id: EditMode) => `${baseId}-${id}-hint`;

  const shellBar = useViewBar();
  const [actionsMount, setActionsMount] = createSignal<HTMLElement>();
  const editorBar: ViewBarContextValue | undefined = shellBar && {
    mount: (slot) => (slot === "end" ? actionsMount() : shellBar.mount(slot)),
    panelWidth: shellBar.panelWidth,
    hold: shellBar.hold,
    replaceTabs: shellBar.replaceTabs,
  };

  function choose(next: EditMode) {
    if (next === mode()) return;
    if (
      mode() === "editor" &&
      !confirmNavigation({ message: "You have unsaved changes. Leave without saving?" })
    )
      return;
    haptic("step");
    setMode(next);
  }

  return (
    <div class="flex flex-col gap-6">
      <ViewBar slot={ownRow() ? "row2" : "end"}>
        <span ref={setActionsMount} data-edit-actions class="contents [&>div]:contents" />
        <span
          data-bar-divider
          aria-hidden="true"
          class="bg-border h-5 w-px shrink-0 @max-[20rem]/frame:hidden"
        />
        <SegmentedTabs
          items={MODES.map((m) => ({
            value: m.id,
            label: m.label,
            icon: m.icon,
            describedBy: hintId(m.id),
          }))}
          value={mode()}
          onChange={choose}
          label="How do you want to edit?"
          semantics="radio"
          iconOnly={compact()}
          tipAttribute="data-tip"
          onIntent={(id) => {
            if (id === "import") warmImportPanel();
          }}
          class="shrink-0"
        />
      </ViewBar>

      <For each={MODES}>
        {(m) => (
          <p
            id={hintId(m.id)}
            hidden={mode() !== m.id}
            class="font-body text-text-muted text-ui-sm"
          >
            {m.hint}
          </p>
        )}
      </For>

      <Show when={mode() === "editor"}>
        {editorBar ? (
          <ViewBarContext value={editorBar}>{props.editor()}</ViewBarContext>
        ) : (
          props.editor()
        )}
      </Show>
      <Show when={mode() === "import"}>
        <Loading fallback={<PanelLoading />}>
          <ImportPanel weddingId={props.weddingId} kind={props.kind} canManage={props.canManage} />
        </Loading>
      </Show>
    </div>
  );
}
