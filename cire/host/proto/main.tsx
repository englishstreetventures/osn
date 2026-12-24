import "../src/styles/global.css";
import { Toaster } from "@shared/toast";
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";

import type { WeddingSummary } from "../src/components/CreateWeddingForm";
import ModuleShell from "../src/components/ModuleShell";
import TopBar from "../src/components/TopBar";
import { defaultSub, isModule, type Module } from "../src/lib/dashboard-route";

const read = () => {
  const [mod = "", sub = "", theme = ""] = location.hash.slice(1).split("-");
  return { module: (isModule(mod) ? mod : "overview") as Module, sub, theme };
};
const start = read();
document.documentElement.dataset.theme = start.theme === "dark" ? "dark" : "light";
const [module, setModule] = createSignal<Module>(start.module);
const [sub, setSub] = createSignal(start.sub || defaultSub(start.module));
const [rsvpEvent, setRsvpEvent] = createSignal<string | undefined>("evt_reception");
const go = (next: Module, nextSub?: string) => {
  setModule(next);
  setSub(nextSub || defaultSub(next));
  parent.postMessage({ module: next, sub: nextSub || defaultSub(next) }, "*");
};
addEventListener("message", (e) => {
  const d = e.data as { go?: string; sub?: string; theme?: string };
  if (d.theme) document.documentElement.dataset.theme = d.theme;
  if (d.go && isModule(d.go) && (d.go !== module() || (d.sub && d.sub !== sub()))) {
    setModule(d.go);
    setSub(d.sub || defaultSub(d.go));
  }
});

const wedding: WeddingSummary = {
  id: "wed_1",
  slug: "rosa-and-viktor",
  displayName: "Rosa & Viktor",
  role: "owner",
  entitlements: [],
  guestCap: 1000,
};
const session = {
  osnProfileId: "usr_1",
  email: "rosa@example.com",
  handle: "rosa",
  displayName: "Rosa",
  avatarUrl: null,
  expiresAt: "2099-01-01T00:00:00Z",
};

render(
  () => (
    <div class="@container/frame">
      <div class="chrome-scope contents">
        <TopBar
          session={session}
          wedding={wedding}
          weddings={[wedding]}
          sectionLabel="All weddings"
          onWedding={() => {}}
          onAll={() => {}}
          onSecurity={() => {}}
          onRemoveData={() => {}}
          onSignOut={() => {}}
          onOpenPalette={() => {}}
        />
        <main class="page-frame @container/page flex flex-col gap-8 py-8 @2xl/frame:py-10">
          <ModuleShell
            weddingId="wed_1"
            weddingName="Rosa & Viktor"
            weddingSlug="rosa-and-viktor"
            callerRole="owner"
            canManage
            canEdit
            module={module()}
            sub={sub()}
            onModule={go}
            onSub={(s) => go(module(), s)}
            rsvpEvent={rsvpEvent()}
            onRsvpEvent={setRsvpEvent}
            tier="crimson"
            entitlements={[]}
            guestCap={1000}
          />
        </main>
      </div>
      <Toaster position="bottom-right" topLayer />
    </div>
  ),
  document.getElementById("app")!,
);
