import { eyebrowClass } from "@cire/ui/eyebrow";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  createCommandController,
} from "@ui-sdk/solid/command";
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/solid/dialog";
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js";

import type { Module } from "../lib/dashboard-route";
import { isModuleLocked, MODULE_NAV } from "../lib/module-nav";
import { setThemePreference, theme } from "../lib/preferences";
import { tierOf } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import { normaliseWeddingRole, surfacesFor } from "../lib/wedding-roles";
import type { WeddingSummary } from "../lib/wedding-summary";
import { Heart, KeyRound, LifeBuoy, List, LogOut, Moon, Sun } from "./icons";
import type { LucideIcon } from "./lucide-icon";
import ModuleIcon from "./ModuleIcon";
import { warmSetupIn } from "./setup/setup-host";

interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  keywords: string;
  run: () => void;
}

const GROUPS = ["Go to", "Weddings", "Account"] as const;

const HELP = "account:help";

const MOVES_HIGHLIGHT = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"]);

const ROW =
  "font-body transition-ui-colors text-text-muted data-highlighted:bg-gold/10 data-highlighted:text-gold-ink forced-colors:data-highlighted:outline-2 forced-colors:data-highlighted:-outline-offset-2 forced-colors:data-highlighted:outline-solid flex cursor-pointer items-center gap-3 rounded-sm px-3 py-2 duration-(--dur-fast) ease-(--ease-out) not-in-data-pointer-active:data-highlighted:outline-ui-focus not-in-data-pointer-active:data-highlighted:outline-2 not-in-data-pointer-active:data-highlighted:-outline-offset-2 not-in-data-pointer-active:data-highlighted:outline-solid";

function matches(command: Command, query: string): boolean {
  if (!query) return true;
  const haystack = `${command.label} ${command.hint ?? ""} ${command.keywords} ${command.group}`;
  return haystack.toLowerCase().includes(query.toLowerCase());
}

/**
 * ⌘K — the portal's keyboard route to anywhere.
 *
 * The rail and the switcher are the pointer paths; this is the one that doesn't
 * care where you are. Every destination the chrome offers is reachable from it,
 * which is what lets the chrome itself stay one row tall: an affordance that
 * would otherwise need a permanent button can live here instead.
 *
 * Built on UI SDK's `Command` inside its `Dialog`: a `combobox` over an
 * always-open `listbox`, where `aria-activedescendant` keeps focus in the field
 * while the highlight moves, and the dialog supplies the focus trap, scroll
 * lock and focus restoration. The palette keeps its own matcher (every word of
 * a row's label, hint, keywords and group, as one substring search), Home and
 * End on the highlight, and Escape closing it whatever the field holds.
 *
 * The ⌘K binding lives in `lib/command-shortcut.ts` so the first press can
 * fetch this chunk.
 *
 * @see wiki/decisions/ui-sdk-pilot.md
 */
export default function CommandPalette(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The open wedding, or null on the list / security views — the "Go to"
   *  group only exists once there is a wedding to go into. */
  wedding: WeddingSummary | null;
  weddings: WeddingSummary[];
  onModule: (module: Module) => void;
  onWedding: (wedding: WeddingSummary) => void;
  onAll: () => void;
  /** Opens Help. Absent while Help is closed. */
  onHelp?: (() => void) | undefined;
  /** The Help row is highlighted: a press may follow. */
  onHelpNear?: () => void;
  onSecurity: () => void;
  onSignOut: () => void;
}) {
  const [query, setQuery] = createSignal("");
  const highlight = createCommandController();
  const [pointerActive, setPointerActive] = createSignal(false);

  const commands = createMemo((): Command[] => {
    const list: Command[] = [];

    const wedding = props.wedding;
    if (wedding && surfacesFor(normaliseWeddingRole(wedding.role)).canOpenDashboard) {
      for (const mod of MODULE_NAV) {
        if (isModuleLocked(mod.id, tierOf(wedding))) continue;
        list.push({
          id: `module:${mod.id}`,
          group: "Go to",
          label: mod.label,
          hint: mod.hint,
          icon: mod.icon,
          keywords: mod.hint,
          run: () => props.onModule(mod.id),
        });
      }
    }

    for (const other of props.weddings) {
      if (wedding && other.id === wedding.id) continue;
      list.push({
        id: `wedding:${other.id}`,
        group: "Weddings",
        label: other.displayName,
        hint: other.slug,
        icon: Heart,
        keywords: other.slug,
        run: () => props.onWedding(other),
      });
    }
    list.push({
      id: "weddings:all",
      group: "Weddings",
      label: "All weddings",
      icon: List,
      keywords: "list home back",
      run: () => props.onAll(),
    });

    list.push(
      {
        id: "account:theme",
        group: "Account",
        label: theme() === "dark" ? "Switch to light theme" : "Switch to dark theme",
        icon: theme() === "dark" ? Sun : Moon,
        keywords: "theme dark light appearance mode",
        run: () => setThemePreference(theme() === "dark" ? "light" : "dark"),
      },
      ...(props.onHelp
        ? [
            {
              id: HELP,
              group: "Account" as const,
              label: "Help",
              icon: LifeBuoy,
              keywords: "support contact question problem request answer",
              run: () => props.onHelp?.(),
            },
          ]
        : []),
      {
        id: "account:security",
        group: "Account",
        label: "Security & passkeys",
        icon: KeyRound,
        keywords: "passkey password sessions devices recovery",
        run: () => props.onSecurity(),
      },
      {
        id: "account:signout",
        group: "Account",
        label: "Sign out",
        icon: LogOut,
        keywords: "log out leave",
        run: () => props.onSignOut(),
      },
    );

    return list;
  });

  const byId = createMemo(() => new Map(commands().map((command) => [command.id, command])));
  const groups = createMemo(() =>
    GROUPS.map((name) => ({
      name,
      commands: commands().filter((command) => command.group === name),
    })).filter((group) => group.commands.length > 0),
  );
  const results = createMemo(() => commands().filter((command) => matches(command, query())));

  function close() {
    haptic("dismiss");
    props.onOpenChange(false);
  }

  function run(id: string) {
    const command = byId().get(id);
    if (!command) return;
    props.onOpenChange(false);
    command.run();
  }

  function highlighted(id: string | null | undefined) {
    if (id === HELP) props.onHelpNear?.();
  }

  function onKeyDown(event: KeyboardEvent) {
    const emacs = event.ctrlKey && (event.key === "n" || event.key === "p");
    if (emacs || MOVES_HIGHLIGHT.has(event.key)) setPointerActive(false);
    if (event.key !== "Home" && event.key !== "End") return;
    const rows = results();
    const row = event.key === "Home" ? rows[0] : rows.at(-1);
    if (!row) return;
    event.preventDefault();
    highlight.setValue(row.id);
  }

  createEffect(
    () => props.open,
    (open) => {
      setQuery("");
      setPointerActive(false);
      if (open) warmSetupIn(untrack(() => props.weddings));
    },
  );

  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (next) props.onOpenChange(true);
        else close();
      }}
    >
      <DialogBackdrop class="palette-scrim bg-bg/70 backdrop-blur-scrim fixed inset-0 m-0 size-auto border-0 p-0" />
      <DialogContent class="palette-rise border-border bg-surface-raised rounded-ui-lg text-text fixed inset-x-4 top-[12vh] bottom-auto mx-auto my-0 flex h-auto w-auto max-w-lg flex-col overflow-hidden border p-0 shadow-(--elev-2) outline-none">
        <DialogTitle class="sr-only">Command palette</DialogTitle>

        <Command
          query={query()}
          onQueryChange={(next, details) => {
            if (details.reason === "escape-key") close();
            else {
              setPointerActive(false);
              setQuery(next);
              highlighted(commands().find((command) => matches(command, next))?.id);
            }
          }}
          filter={(item, text) => {
            const command = byId().get(item.value);
            return command ? matches(command, text) : false;
          }}
          onAction={run}
          controller={highlight}
          onValueChange={highlighted}
          class="flex min-h-0 flex-col"
        >
          <div class="border-border rounded-t-ui-lg flex items-center gap-3 border-b px-4 forced-colors:has-[input:focus-visible]:outline-2 forced-colors:has-[input:focus-visible]:-outline-offset-2 forced-colors:has-[input:focus-visible]:outline-solid">
            <span aria-hidden="true" class="text-gold text-ui-base shrink-0">
              ⌘
            </span>
            <CommandInput
              aria-label="Search commands"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              placeholder="Jump to…"
              onKeyDown={onKeyDown}
              class="font-body text-text placeholder:text-text-muted text-ui-base min-w-0 flex-1 bg-transparent py-3.5 outline-none"
            />
            <kbd class="font-body text-text-muted border-border text-ui-xs tracking-ui-wider hidden shrink-0 rounded-sm border px-1.5 py-0.5 uppercase sm:block">
              Esc
            </kbd>
          </div>

          <CommandList
            aria-label="Commands"
            data-pointer-active={pointerActive() ? "" : undefined}
            onMouseLeave={() => setPointerActive(false)}
            class="flex max-h-[min(22rem,52vh)] min-h-0 flex-col overflow-y-auto p-1.5"
          >
            <For each={groups()}>
              {(group) => (
                <CommandGroup class="flex flex-col">
                  <CommandGroupLabel
                    class={`${eyebrowClass({ tone: "muted" })} px-3 pt-2.5 pb-1.5`}
                  >
                    {group.name}
                  </CommandGroupLabel>
                  <For each={group.commands}>
                    {(command) => (
                      <CommandItem
                        value={command.id}
                        label={command.label}
                        onPointerMove={(event: PointerEvent) => {
                          if (event.pointerType !== "touch") setPointerActive(true);
                        }}
                        class={ROW}
                      >
                        <ModuleIcon icon={command.icon} />
                        <span class="text-ui-sm min-w-0 flex-1 truncate max-[20rem]:whitespace-normal">
                          {command.label}
                        </span>
                        <Show when={command.hint}>
                          {(hint) => (
                            <span class="text-text-muted text-ui-xs hidden max-w-9/20 shrink-0 truncate sm:block">
                              {hint()}
                            </span>
                          )}
                        </Show>
                      </CommandItem>
                    )}
                  </For>
                </CommandGroup>
              )}
            </For>
          </CommandList>

          <CommandEmpty class="font-body text-text-muted text-ui-sm text-center wrap-anywhere data-empty:px-3 data-empty:py-6">
            Nothing matches “{query()}”.
          </CommandEmpty>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
