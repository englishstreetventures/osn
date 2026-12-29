import type { EnvelopeId } from "@cire/envelope";
import { DEFAULT_FRAME_ID } from "@cire/invite-frames";
import {
  derivePalette,
  fontStack,
  paletteAdjustments,
  SECTION_TONES,
  type SectionState,
  type SectionTone,
  typographyVars,
} from "@cire/theme";
import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import { GLASS_FILL } from "@cire/ui/lib/glass";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
  createStore,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../../lib/api";
import { type CropOutcome, imageVersionOf, isImageChanged } from "../../lib/crop-save";
import { INVITE_VIEWS, type InviteView } from "../../lib/dashboard-route";
import type { ImageCrop } from "../../lib/image-crop";
import { faqState, footerState, heroState, storyState } from "../../lib/invite-emptiness";
import {
  invalidateInvite,
  patchInviteFaqs,
  refuseInvite,
  setFreshInvite,
} from "../../lib/invite-store";
import { CIRE_WEB_URL } from "../../lib/osn";
import { rootFontPx } from "../../lib/root-font";
import { CLEAR_OF_SAVE_BAR, saveBarHeight } from "../../lib/save-bar";
import { haptic } from "../../lib/touch-feedback";
import { registerUnsavedGuard } from "../../lib/unsaved-guard";
import { ChevronDown } from "../icons";
import PaletteField, { resolvedSeeds } from "../PaletteField";
import PanelLoading from "../PanelLoading";
import { createCompact, useViewBar, ViewBar } from "../ViewBar";
import EnvelopePicker from "./EnvelopePicker";
import FaqEditor from "./FaqEditor";
import {
  ChoiceField,
  HiddenSectionIcon,
  isHiddenState,
  SECTION_STATE_LABELS,
  SectionCard,
  SliderField,
  TextAreaField,
  TextField,
} from "./fields";
import { frameLayout } from "./frame-layout";
import FramePicker from "./FramePicker";
import ImageField from "./ImageField";
import InviteMessageCopy from "./InviteMessageCopy";
import {
  BACKDROP_BLUR_MAX,
  BACKDROP_BLUR_MIN,
  BACKDROP_OPACITY_MAX,
  BACKDROP_OPACITY_MIN,
  COPY_CAPS,
  DEFAULTS,
  draftFromCustomisation,
  emptyDraft,
  type FaqEntry,
  FONT_OPTIONS,
  FONT_STYLE_OPTIONS,
  FONT_WEIGHT_OPTIONS,
  fontOrDefault,
  HEADING_SIZE_OPTIONS,
  HERO_BLUR_DEFAULT,
  HERO_BLUR_MAX,
  HERO_BLUR_MIN,
  faqSampleBody,
  type ImageSlot,
  type InviteCustomisation,
  isInviteCustomisation,
  sampleCopy,
  SLOT_LABELS,
  textPayload,
  themePayload,
  type ThemeSection,
  visibilityPayload,
} from "./model";
import {
  createNarrowPreview,
  PREVIEW_REGION,
  PREVIEW_REGION_FOCUS,
  PreviewFrame,
  PreviewView,
  previewWaveFrom,
} from "./NarrowPreview";
import PreviewPane, { type PreviewPaneProps } from "./PreviewPane";
import { HeroPreview, SectionPreview } from "./previews";
import { createWriteTracker } from "./write-tracker";

const BUILDER_CLASS = `${cardClass({ padding: "lg" })} @container/builder gap-8`;

export { isFrameLocked } from "./model";

interface InviteBuilderProps {
  weddingId: string;
  /** The wedding's slug — builds the public guest-invite preview link. */
  weddingSlug: string;
  /** The wedding's name — the default first line of the copied invite message. */
  weddingName: string;
  /** Owner or editor: copying a household's message also marks it sent. */
  canEdit: boolean;
  /** The wedding's entitlement keys — locks premium designs in the selector. */
  entitlements: string[];
  /** Which of the Invite module's views to show. */
  view: InviteView;
  /** Move to another view — the phone menu's choice. */
  onView?: (view: InviteView) => void;
  /** Alone, outside a module shell: draw the phone's pill and menu. */
  compact?: boolean;
  /** The line pointing at the other place that shapes the invite message,
   *  shown under the Codes view's message. */
  inviteMessageLinks?: JSX.Element;
  /** Counts the owner's re-mints on Codes, so the message's copy reads the new
   *  codes. */
  codesRevision?: number;
}

const WIDE_BUILDER_REM = 56;

const PHONE_REM = 30;

const REREAD_TIMEOUT_MS = 30_000;

const SAME_ROW_REM = 58;

type PreviewLayer = "unknown" | "narrow" | "wide";

const CONTENT_SECTIONS = [
  { id: "invite-hero", label: "Hero" },
  { id: "invite-story", label: "Our story" },
  { id: "invite-welcome", label: "Welcome" },
  { id: "invite-events", label: "Events" },
  { id: "invite-faq", label: "FAQ" },
  { id: "invite-closing", label: "Closing" },
] as const;

type ContentSectionId = (typeof CONTENT_SECTIONS)[number]["id"];

const VIEW_LABEL = {
  template: "Template",
  style: "Style",
  content: "Content",
  codes: "Codes",
} satisfies Readonly<Record<InviteView, string>>;

export default function InviteBuilder(props: InviteBuilderProps) {
  const { authFetch } = useAuth();

  const weddingId = untrack(() => props.weddingId);
  const base = () => weddingPath(weddingId, "/invite");

  const [faqs, setFaqs] = createSignal<FaqEntry[] | undefined>(undefined);
  let faqsLoaded = false;
  const [faqPending, setFaqPending] = createSignal(false);

  const [envelopesOffered, setEnvelopesOffered] = createSignal(false);
  const [envelopeEntitled, setEnvelopeEntitled] = createSignal(false);

  const leaveIfExpired = (err: unknown): never => {
    if (isAuthExpired(err)) redirectToLogin();
    throw err;
  };

  const [loadFailed, setLoadFailed] = createSignal(false);
  const [data, setData] = createSignal<InviteCustomisation | undefined>(
    async () => {
      const res = await authFetch(apiUrl(`${base()}?include=faqs`)).catch(leaveIfExpired);
      if (!res.ok) {
        refuseInvite(weddingId);
        setLoadFailed(true);
        return undefined;
      }
      setLoadFailed(false);
      const body = adopt((await res.json()) as InviteCustomisation);
      keep(body);
      return body;
    },
    { loadingValue: undefined },
  );
  function adopt(body: InviteCustomisation): InviteCustomisation {
    if (!faqsLoaded) {
      faqsLoaded = true;
      setFaqs(body.faqs);
    }
    setEnvelopesOffered("envelopeId" in body);
    setEnvelopeEntitled(body.envelopeEntitled === true);
    return body;
  }
  function keep(body: InviteCustomisation) {
    setFreshInvite(weddingId, structuredClone({ ...body, faqs: untrack(faqs) ?? body.faqs }));
  }
  function commit(body: InviteCustomisation) {
    setData(body);
    keep(body);
  }

  const [reloadFailed, setReloadFailed] = createSignal(false);
  const { write, unsettled } = createWriteTracker(async (isCurrent) => {
    let refused = false;
    let body: unknown;
    try {
      const res = await authFetch(apiUrl(base()), {
        signal: AbortSignal.timeout(REREAD_TIMEOUT_MS),
      });
      refused = !res.ok;
      if (res.ok) body = await res.json();
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return false;
      }
    }
    if (!isCurrent()) return false;
    if (isInviteCustomisation(body)) {
      commit(adopt(body));
      setReloadFailed(false);
      return true;
    }
    if (refused) refuseInvite(weddingId);
    else invalidateInvite(weddingId);
    setReloadFailed(true);
    return false;
  });
  onCleanup(() => {
    if (unsettled()) invalidateInvite(weddingId);
  });

  const [draft, setDraft] = createStore(emptyDraft());
  const [seeded, setSeeded] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const saveBarError = () =>
    error() ??
    (reloadFailed() ? "Could not reload the invite. Reload the page to see what was saved." : null);
  const [slotErrors, setSlotErrors] = createStore<Record<ImageSlot, string | null>>({
    hero: null,
    story: null,
    footer: null,
  });
  const [uploading, setUploading] = createStore<Record<ImageSlot, boolean>>({
    hero: false,
    story: false,
    footer: false,
  });

  const [savedText, setSavedText] = createSignal("");
  const [savedTheme, setSavedTheme] = createSignal("");
  const [savedVisibility, setSavedVisibility] = createSignal("");

  createEffect(
    () => (seeded() ? undefined : data()),
    (d) => {
      if (!d) return;
      const next = draftFromCustomisation(d);
      setDraft(() => next);
      setSavedText(JSON.stringify(textPayload(next)));
      setSavedTheme(JSON.stringify(themePayload(next)));
      setSavedVisibility(JSON.stringify(visibilityPayload(next)));
      setSeeded(true);
    },
  );

  const textDirty = createMemo(
    () => seeded() && JSON.stringify(textPayload(draft)) !== savedText(),
  );
  const themeDirty = createMemo(
    () => seeded() && JSON.stringify(themePayload(draft)) !== savedTheme(),
  );
  const visibilityDirty = createMemo(
    () => seeded() && JSON.stringify(visibilityPayload(draft)) !== savedVisibility(),
  );
  const isDirty = () => textDirty() || themeDirty() || visibilityDirty();

  onSettled(() => {
    const unregister = registerUnsavedGuard(
      () => isDirty() || faqPending(),
      (next) =>
        next.view === "weddings" && next.weddingId === props.weddingId && next.module === "invite",
    );
    return unregister;
  });
  createEffect(
    () => isDirty() || faqPending(),
    (unsaved) => {
      if (!unsaved) return;
      const onBeforeUnload = (e: BeforeUnloadEvent) => {
        e.preventDefault();
        e.returnValue = "";
      };
      window.addEventListener("beforeunload", onBeforeUnload);
      return () => window.removeEventListener("beforeunload", onBeforeUnload);
    },
  );

  const paletteSeeds = createMemo(() => resolvedSeeds(draft.palette));
  const seedAdjustments = createMemo(() => paletteAdjustments(paletteSeeds()));
  const previewTokens = createMemo((): Record<string, string> => {
    const vars: Record<string, string> = derivePalette(paletteSeeds());
    const heading = fontStack(fontOrDefault(draft.headingFont));
    if (heading) vars["--font-display"] = heading;
    const body = fontStack(fontOrDefault(draft.bodyFont));
    if (body) vars["--font-body"] = body;
    Object.assign(
      vars,
      typographyVars({
        headingSize: fontOrDefault(draft.headingSize),
        headingWeight: fontOrDefault(draft.headingWeight),
        headingStyle: fontOrDefault(draft.headingStyle),
        bodyWeight: fontOrDefault(draft.bodyWeight),
        bodyStyle: fontOrDefault(draft.bodyStyle),
      }),
    );
    return vars;
  });

  const [previewLayer, setPreviewLayer] = createSignal<PreviewLayer>("unknown");
  const showInlinePreviews = () => previewLayer() !== "wide";
  const showPreviewPane = () => previewLayer() !== "narrow";

  const watchBuilderWidth = (el: HTMLElement): (() => void) | undefined => {
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (width === 0) return;
      setPreviewLayer(width >= WIDE_BUILDER_REM * rootFontPx() ? "wide" : "narrow");
    });
    observer.observe(el);
    return () => observer.disconnect();
  };
  let builderEl: HTMLElement | undefined;
  onSettled(() => (builderEl ? watchBuilderWidth(builderEl) : undefined));

  const [activeSection, setActiveSection] = createSignal<ContentSectionId>(CONTENT_SECTIONS[0].id);
  const messageOpened = createMemo<boolean>((opened = false) => opened || props.view === "codes");

  const shownSection = () => (props.view === "content" ? activeSection() : undefined);

  const phone = createCompact(
    () => PHONE_REM,
    () => props.compact ?? false,
  ).compact;
  const stacked = createCompact(
    () => SAME_ROW_REM,
    () => true,
  ).compact;

  const previewable = () => previewLayer() !== "wide" && props.view !== "codes";
  const preview = createNarrowPreview({
    kind: previewWaveFrom(location.search),
    previewable,
    place: () => [activeSection(), props.view],
  });

  const toneSurface = (section: ThemeSection): string => {
    switch (draft.tones[section]) {
      case "card":
        return "var(--color-surface)";
      case "raised":
        return "var(--color-surface-raised)";
      default:
        return "var(--color-bg)";
    }
  };

  const heroSectionState = () =>
    heroState(draft.visibility.hero, {
      imageUrl: data()?.hero.imageUrl,
      title: draft.heroTitle,
      subtitle: draft.heroSubtitle,
    });
  const storySectionState = () =>
    storyState(draft.visibility.story, {
      heading: draft.storyHeading,
      body: draft.storyBody,
      imageUrl: data()?.story.imageUrl,
    });
  const footerSectionState = () =>
    footerState(draft.visibility.footer, {
      message: draft.footerMessage,
      imageUrl: data()?.footer?.imageUrl,
    });

  const faqSectionState = () => faqState(draft.visibility.faq, faqs());

  const navState = (id: string): SectionState | undefined => {
    switch (id) {
      case "invite-hero":
        return heroSectionState();
      case "invite-story":
        return storySectionState();
      case "invite-faq":
        return faqSectionState();
      case "invite-closing":
        return footerSectionState();
      default:
        return undefined;
    }
  };

  const hiddenNote = (id: string): string | undefined => {
    const state = navState(id);
    return isHiddenState(state) ? `(${SECTION_STATE_LABELS[state!].toLowerCase()})` : undefined;
  };

  const sectionItems = createMemo(() =>
    CONTENT_SECTIONS.map((section) => {
      const note = hiddenNote(section.id);
      return {
        value: section.id,
        label: section.label,
        icon: note ? HiddenSectionIcon : undefined,
        name: note ? `${section.label} ${note}` : undefined,
      };
    }),
  );

  const place = () => {
    if (props.view !== "content") return { label: VIEW_LABEL[props.view], note: undefined };
    const section = CONTENT_SECTIONS.find((s) => s.id === activeSection())!;
    return { label: section.label, note: hiddenNote(section.id) };
  };

  async function saveInvite(e?: Event) {
    e?.preventDefault();
    if (saving()) return;
    setError(null);

    const textBody = JSON.stringify(textPayload(draft));
    const themeBody = JSON.stringify(themePayload(draft));
    const visibilityBody = JSON.stringify(visibilityPayload(draft));
    const textIsDirty = textBody !== savedText();
    const themeIsDirty = themeBody !== savedTheme();
    const visibilityIsDirty = visibilityBody !== savedVisibility();
    if (!textIsDirty && !themeIsDirty && !visibilityIsDirty) return;

    setSaving(true);
    try {
      if (textIsDirty) {
        await write(async () => {
          const textRes = await authFetch(apiUrl(`${base()}/text`), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: textBody,
          });
          if (!textRes.ok) {
            const body = (await textRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(body.error ?? `Save failed (${textRes.status})`);
          }
          setSavedText(textBody);
          commit((await textRes.json()) as InviteCustomisation);
        });
      }

      if (themeIsDirty) {
        await write(async () => {
          const themeRes = await authFetch(apiUrl(`${base()}/theme`), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: themeBody,
          });
          if (!themeRes.ok) {
            const body = (await themeRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(body.error ?? `Save failed (${themeRes.status})`);
          }
          setSavedTheme(themeBody);
          commit((await themeRes.json()) as InviteCustomisation);
        });
      }

      if (visibilityIsDirty) {
        await write(async () => {
          const visibilityRes = await authFetch(apiUrl(`${base()}/visibility`), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: visibilityBody,
          });
          if (!visibilityRes.ok) {
            const body = (await visibilityRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(body.error ?? `Save failed (${visibilityRes.status})`);
          }
          setSavedVisibility(visibilityBody);
          commit((await visibilityRes.json()) as InviteCustomisation);
        });
      }
      haptic("commit");
      toast.success("Invite saved");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  const [savingFrame, setSavingFrame] = createSignal(false);

  const currentFrame = () => data()?.frameId ?? DEFAULT_FRAME_ID;

  const selectFrame = async (frameId: string) => {
    if (savingFrame() || currentFrame() === frameId) return;
    setSavingFrame(true);
    try {
      await write(async () => {
        const res = await authFetch(apiUrl(`${base()}/frame`), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ frameId }),
        });
        if (!res.ok) throw new Error(`Frame save failed (${res.status})`);
        commit((await res.json()) as InviteCustomisation);
      });
      haptic("commit");
      toast.success("Frame updated");
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return;
      }
      haptic("reject");
      toast.error("Could not update the frame");
    } finally {
      setSavingFrame(false);
    }
  };

  const [savingEnvelope, setSavingEnvelope] = createSignal(false);

  const currentEnvelope = () => data()?.envelopeId ?? null;

  const selectEnvelope = async (envelopeId: EnvelopeId | null) => {
    if (savingEnvelope() || currentEnvelope() === envelopeId) return;
    setSavingEnvelope(true);
    try {
      await write(async () => {
        const res = await authFetch(apiUrl(`${base()}/envelope`), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ envelopeId }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          if (body.error === "premium_envelope") setEnvelopeEntitled(false);
          throw new Error(`Envelope save failed (${res.status})`);
        }
        commit((await res.json()) as InviteCustomisation);
      });
      haptic("commit");
      toast.success("Envelope updated");
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return;
      }
      haptic("reject");
      toast.error("Could not update the envelope");
    } finally {
      setSavingEnvelope(false);
    }
  };

  const guestBaseUrl = () =>
    `${CIRE_WEB_URL}/cire/invite?slug=${encodeURIComponent(props.weddingSlug)}`;

  function framePreviewHref(frameId: string): string {
    const url = guestBaseUrl();
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}frame=${encodeURIComponent(frameId)}`;
  }

  async function uploadImage(slot: ImageSlot, file: File) {
    setSlotErrors((errors) => {
      errors[slot] = null;
    });
    setUploading((slots) => {
      slots[slot] = true;
    });
    try {
      await write(async (answerUnusable) => {
        const res = await authFetch(apiUrl(`${base()}/image/${slot}`), {
          method: "POST",
          body: file,
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `Upload failed (${res.status})`);
        }
        const answer: unknown = await res.json().catch(() => null);
        if (isInviteCustomisation(answer)) commit(answer);
        else answerUnusable();
      });
      toast.success(`${SLOT_LABELS[slot]} image updated`);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setSlotErrors((errors) => {
        errors[slot] = err instanceof Error ? err.message : "Upload failed.";
      });
    } finally {
      setUploading((slots) => {
        slots[slot] = false;
      });
    }
  }

  async function removeImage(slot: ImageSlot) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Remove the ${SLOT_LABELS[slot].toLowerCase()} image? It disappears from your live invite immediately.`,
      )
    ) {
      return;
    }
    setSlotErrors((errors) => {
      errors[slot] = null;
    });
    try {
      await write(async () => {
        const res = await authFetch(apiUrl(`${base()}/image/${slot}`), { method: "DELETE" });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `Remove failed (${res.status})`);
        }
        commit((await res.json()) as InviteCustomisation);
      });
      toast.success("Image removed");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setSlotErrors((errors) => {
        errors[slot] = err instanceof Error ? err.message : "Remove failed.";
      });
    }
  }

  async function saveCrop(
    slot: ImageSlot,
    drawnOn: string,
    crop: ImageCrop | null,
    screen?: "mobile",
  ): Promise<CropOutcome> {
    let outcome: CropOutcome = "saved";
    await write(async (answerUnusable) => {
      const res = await authFetch(apiUrl(`${base()}/image/${slot}/crop`), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crop, screen, imageVersion: imageVersionOf(drawnOn) }),
      }).catch(leaveIfExpired);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
        if (isImageChanged(res, body)) {
          outcome = "image-changed";
          answerUnusable();
          return;
        }
        throw new Error(body.error ?? `Save failed (${res.status})`);
      }
      commit((await res.json()) as InviteCustomisation);
    });
    if (outcome === "saved") {
      const noun = screen === "mobile" ? "Phone crop" : "Crop";
      toast.success(crop ? `${noun} saved` : `${noun} reset`);
    }
    return outcome;
  }

  const resetLook = () =>
    setDraft((state) => {
      Object.assign(state, {
        headingFont: "default",
        bodyFont: "default",
        headingSize: "default",
        headingWeight: "default",
        headingStyle: "default",
        bodyWeight: "default",
        bodyStyle: "default",
        palette: { preset: null, seeds: {} },
      });
    });
  const resetHero = () => {
    setDraft((state) => {
      Object.assign(state, {
        heroTitle: "",
        heroSubtitle: "",
        heroBlur: HERO_BLUR_DEFAULT,
        titleBackdropOpacity: 0,
        titleBackdropBlur: 0,
      });
    });
    setDraft((state) => {
      state.tones.hero = null;
    });
    setDraft((state) => {
      state.visibility.hero = true;
    });
  };
  const resetStory = () => {
    setDraft((state) => {
      Object.assign(state, { storyEyebrow: "", storyHeading: "", storyBody: "" });
    });
    setDraft((state) => {
      state.tones.story = null;
    });
    setDraft((state) => {
      state.visibility.story = true;
    });
  };
  const resetWelcome = () => {
    setDraft((state) => {
      state.welcomeMessage = "";
    });
    setDraft((state) => {
      state.tones.welcome = null;
    });
  };
  const resetEvents = () => {
    setDraft((state) => {
      Object.assign(state, { detailsEyebrow: "", detailsHeading: "" });
    });
    setDraft((state) => {
      state.tones.details = null;
    });
  };

  const heroPreviewProps = (d: () => InviteCustomisation): PreviewPaneProps["hero"] => ({
    state: heroSectionState(),
    imageUrl: d().hero.imageUrl,
    crop: d().hero.imageCrop,
    cropMobile: d().hero.imageCropMobile ?? null,
    title: draft.heroTitle,
    heroBlur: draft.heroBlur,
    backdropOpacity: draft.titleBackdropOpacity,
    backdropBlur: draft.titleBackdropBlur,
  });
  const storyPreviewProps = (): PreviewPaneProps["story"] => ({
    state: storySectionState(),
    eyebrow: draft.storyEyebrow,
    heading: draft.storyHeading,
    body: draft.storyBody,
  });
  const welcomePreviewProps = (): PreviewPaneProps["welcome"] => ({
    message: draft.welcomeMessage,
  });
  const eventsPreviewProps = (): PreviewPaneProps["events"] => ({
    eyebrow: draft.detailsEyebrow,
    heading: draft.detailsHeading,
  });
  const faqPreviewProps = (): PreviewPaneProps["faq"] => ({
    state: faqSectionState(),
    questions: (faqs() ?? []).map((e) => e.question),
  });
  const closingPreviewProps = (d: () => InviteCustomisation): PreviewPaneProps["closing"] => ({
    state: footerSectionState(),
    message: draft.footerMessage,
    imageUrl: d().footer?.imageUrl ?? null,
    imageCrop: d().footer?.imageCrop ?? null,
  });

  const showSection = (id: ContentSectionId) => {
    setActiveSection(id);
    if (props.view !== "content") props.onView?.("content");
  };

  const sectionStrip = () => (
    <SegmentedTabs
      items={sectionItems()}
      value={activeSection()}
      onChange={setActiveSection}
      label="Invite sections"
      semantics="tabs"
      tabId={(id) => `${id}-tab`}
      panelId={(id) => id}
      scroll
      class="max-w-full min-w-0"
    />
  );

  function PlaceButton(buttonProps: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
    return (
      <button
        type="button"
        {...buttonProps}
        class="group mr-auto flex h-(--strip-h) min-w-0 items-center gap-1.5 rounded-full"
      />
    );
  }

  function PhonePlace() {
    const release = useViewBar()?.replaceTabs();
    onCleanup(() => release?.());
    return (
      <DropdownMenu placement="bottom-start" gutter={6}>
        <DropdownMenuTrigger
          render={(attrs) => <PlaceButton {...attrs} />}
          aria-label={`Invite: ${place().label}${place().note ? ` ${place().note}` : ""}. Choose a view or section`}
        >
          <span
            class={`${GLASS_FILL} font-body text-gold-ink text-ui-xs flex h-(--strip-h) min-w-0 items-center gap-1.5 rounded-full px-3 leading-none font-medium forced-colors:border`}
          >
            <Show when={place().note}>
              <HiddenSectionIcon />
            </Show>
            <span class="truncate">{place().label}</span>
          </span>
          <span
            class={`${GLASS_FILL} text-text-muted group-hover:text-gold-ink transition-ui-colors flex size-(--strip-h) shrink-0 items-center justify-center rounded-full duration-(--dur-fast) ease-(--ease-out) forced-colors:border`}
          >
            <ChevronDown aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          variant="accent"
          class="max-h-[min(28rem,70vh)] min-w-[min(14rem,100vw-1rem)] overflow-y-auto"
        >
          <DropdownMenuRadioGroup
            value={props.view}
            onChange={(view) => props.onView?.(view as InviteView)}
          >
            <DropdownMenuLabel class="sr-only">Views</DropdownMenuLabel>
            <For each={INVITE_VIEWS}>
              {(view) => (
                <DropdownMenuRadioItem value={view} closeOnSelect>
                  {VIEW_LABEL[view]}
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup
            value={props.view === "content" ? activeSection() : ""}
            onChange={(id) => showSection(id as ContentSectionId)}
          >
            <DropdownMenuLabel tone="eyebrow">Sections</DropdownMenuLabel>
            <For each={CONTENT_SECTIONS}>
              {(section) => (
                <DropdownMenuRadioItem value={section.id} closeOnSelect>
                  <span class="flex items-center gap-2">
                    <Show when={hiddenNote(section.id)}>
                      <HiddenSectionIcon />
                    </Show>
                    {section.label}
                    <Show when={hiddenNote(section.id)}>
                      {(note) => <span class="sr-only">{note()}</span>}
                    </Show>
                  </span>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <section
      ref={(el) => {
        builderEl = el;
        preview.setBuilder(el);
      }}
      inert={preview.away()}
      class={BUILDER_CLASS}
    >
      <Show when={props.view !== "codes"}>
        <header class="flex flex-col gap-1">
          <h2 class="font-display text-text text-ui-lg font-light">Customise your invite</h2>
          <p class="font-body text-text-muted text-ui-sm">
            Choose a template and its style, then write each part of the page in the order guests
            see it — images, copy and colours together. Events and guests still come from your
            spreadsheet import.
          </p>
        </header>
      </Show>

      <Show when={loadFailed()}>
        <Notice tone="danger" alert>
          Could not load the invite. Is the API running?
        </Notice>
      </Show>
      <Show
        when={data()}
        fallback={
          <Show when={!loadFailed()}>
            <PanelLoading says="Loading invite…" />
          </Show>
        }
      >
        {(d) => {
          const heroSlot = createMemo(() => heroPreviewProps(d));
          const storySlot = createMemo(() => storyPreviewProps());
          const welcomeSlot = createMemo(() => welcomePreviewProps());
          const eventsSlot = createMemo(() => eventsPreviewProps());
          const faqSlot = createMemo(() => faqPreviewProps());
          const closingSlot = createMemo(() => closingPreviewProps(d));
          const saveBar = saveBarHeight((bar) => bar.closest("form")!);

          const formColumn = (
            <div
              class={`flex min-w-0 flex-1 flex-col gap-8 ${CLEAR_OF_STUCK_STACK} ${CLEAR_OF_SAVE_BAR}`}
            >
              <SectionCard id="invite-frame" legend="Frame" hidden={props.view !== "template"}>
                <FramePicker
                  entitlements={props.entitlements}
                  currentId={currentFrame()}
                  saving={savingFrame()}
                  onSelect={(id) => void selectFrame(id)}
                  previewHref={framePreviewHref}
                />
                <Show when={envelopesOffered()}>
                  <EnvelopePicker
                    entitled={envelopeEntitled()}
                    currentId={currentEnvelope()}
                    saving={savingEnvelope()}
                    heroState={heroSectionState()}
                    onSelect={(id) => void selectEnvelope(id)}
                  />
                </Show>
              </SectionCard>

              <SectionCard
                id="invite-look"
                legend="Look"
                hidden={props.view !== "style"}
                onReset={resetLook}
                description="Two fonts and five colours set the whole invite. Each section below picks how light or dark it sits — not its own colours."
              >
                <div class="auto-grid [--auto-grid-min:15rem]">
                  <ChoiceField
                    label="Heading font"
                    options={FONT_OPTIONS}
                    value={draft.headingFont}
                    onChange={(v) =>
                      setDraft((state) => {
                        state.headingFont = v;
                      })
                    }
                  />
                  <ChoiceField
                    label="Body font"
                    options={FONT_OPTIONS}
                    value={draft.bodyFont}
                    onChange={(v) =>
                      setDraft((state) => {
                        state.bodyFont = v;
                      })
                    }
                  />
                </div>
                <PaletteField
                  value={draft.palette}
                  onChange={(next) =>
                    setDraft((state) => {
                      state.palette = next;
                    })
                  }
                  tokens={previewTokens()}
                  adjustments={seedAdjustments()}
                />
                <Disclosure
                  nested
                  summary={
                    <>
                      Fine-tune typography
                      <span class="text-text-muted/70 ml-2 italic">size, weight and italics</span>
                    </>
                  }
                >
                  <div class="auto-grid [--auto-grid-min:15rem]">
                    <ChoiceField
                      label="Heading size"
                      options={HEADING_SIZE_OPTIONS}
                      value={draft.headingSize}
                      onChange={(v) =>
                        setDraft((state) => {
                          state.headingSize = v;
                        })
                      }
                    />
                    <ChoiceField
                      label="Heading weight"
                      options={FONT_WEIGHT_OPTIONS}
                      value={draft.headingWeight}
                      onChange={(v) =>
                        setDraft((state) => {
                          state.headingWeight = v;
                        })
                      }
                    />
                    <ChoiceField
                      label="Heading style"
                      options={FONT_STYLE_OPTIONS}
                      value={draft.headingStyle}
                      onChange={(v) =>
                        setDraft((state) => {
                          state.headingStyle = v;
                        })
                      }
                    />
                    <ChoiceField
                      label="Body weight"
                      options={FONT_WEIGHT_OPTIONS}
                      value={draft.bodyWeight}
                      onChange={(v) =>
                        setDraft((state) => {
                          state.bodyWeight = v;
                        })
                      }
                    />
                    <ChoiceField
                      label="Body style"
                      options={FONT_STYLE_OPTIONS}
                      value={draft.bodyStyle}
                      onChange={(v) =>
                        setDraft((state) => {
                          state.bodyStyle = v;
                        })
                      }
                    />
                  </div>
                </Disclosure>
              </SectionCard>

              <SectionCard
                id="invite-hero"
                tabPanel={!phone()}
                legend="Hero"
                visibility={{
                  state: heroSectionState(),
                  visible: draft.visibility.hero,
                  onChange: (v) =>
                    setDraft((state) => {
                      state.visibility.hero = v;
                    }),
                  emptyHint: "a title, a subtitle or an image",
                  offNote:
                    "Switched off. Guests won't see the hero section; everything in it is kept for when you switch it back on. Your couple title still names the invite in the browser tab and the page footer, and the photo still heads your gift list.",
                }}
                onReset={resetHero}
                hidden={props.view !== "content" || activeSection() !== "invite-hero"}
              >
                <Show when={showInlinePreviews() && shownSection() === "invite-hero"}>
                  <HeroPreview
                    imageUrl={d().hero.imageUrl}
                    crop={d().hero.imageCrop}
                    cropMobile={d().hero.imageCropMobile ?? null}
                    title={draft.heroTitle}
                    heroBlur={draft.heroBlur}
                    backdropOpacity={draft.titleBackdropOpacity}
                    backdropBlur={draft.titleBackdropBlur}
                    tokens={previewTokens()}
                    surface={toneSurface("hero")}
                    frame={currentFrame()}
                  />
                </Show>
                <ImageField
                  label="Hero background image"
                  slot="hero"
                  url={d().hero.imageUrl}
                  crop={d().hero.imageCrop}
                  cropMobile={d().hero.imageCropMobile ?? null}
                  error={slotErrors.hero}
                  busy={uploading.hero}
                  onSelect={(f) => void uploadImage("hero", f)}
                  onRemove={() => void removeImage("hero")}
                  onSaveCrop={(url, c) => saveCrop("hero", url, c)}
                  onSaveCropMobile={(url, c) => saveCrop("hero", url, c, "mobile")}
                />
                <TextField
                  label="Couple title"
                  placeholder={DEFAULTS.heroTitle}
                  value={draft.heroTitle}
                  maxLength={COPY_CAPS.heroTitle}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.heroTitle = v;
                    })
                  }
                />
                <TextField
                  label="Subtitle"
                  placeholder={DEFAULTS.heroSubtitle}
                  value={draft.heroSubtitle}
                  maxLength={COPY_CAPS.heroSubtitle}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.heroSubtitle = v;
                    })
                  }
                />
                <ToneField
                  value={draft.tones.hero}
                  tokens={previewTokens()}
                  hint="Used behind the title panel and wherever the photo doesn't reach."
                  onChange={(v) =>
                    setDraft((state) => {
                      state.tones.hero = v;
                    })
                  }
                />
                <Disclosure
                  nested
                  summary={
                    <>
                      Hero display
                      <span class="text-text-muted/70 ml-2 italic">
                        photo blur and the title panel
                      </span>
                    </>
                  }
                >
                  <div class="flex flex-col gap-4">
                    <SliderField
                      label="Hero image blur"
                      hint="0 is a sharp photo; higher is a softer, dreamier backdrop."
                      min={HERO_BLUR_MIN}
                      max={HERO_BLUR_MAX}
                      value={draft.heroBlur}
                      valueText={(v) => (v === 0 ? "0 — sharp photo" : `${v} — softer backdrop`)}
                      onInput={(v) =>
                        setDraft((state) => {
                          state.heroBlur = v;
                        })
                      }
                    />
                    <SliderField
                      label="Title backdrop opacity"
                      hint="A panel behind the title so it reads over a busy photo. 0 is no panel."
                      min={BACKDROP_OPACITY_MIN}
                      max={BACKDROP_OPACITY_MAX}
                      value={draft.titleBackdropOpacity}
                      valueText={(v) => (v === 0 ? "0 — no panel" : `${v} percent opaque`)}
                      onInput={(v) =>
                        setDraft((state) => {
                          state.titleBackdropOpacity = v;
                        })
                      }
                    />
                    <SliderField
                      label="Title backdrop blur"
                      hint="Frosts the photo behind the title panel (px)."
                      min={BACKDROP_BLUR_MIN}
                      max={BACKDROP_BLUR_MAX}
                      value={draft.titleBackdropBlur}
                      valueText={(v) => (v === 0 ? "0 — no frosting" : `${v} pixels of frost`)}
                      onInput={(v) =>
                        setDraft((state) => {
                          state.titleBackdropBlur = v;
                        })
                      }
                    />
                  </div>
                </Disclosure>
              </SectionCard>

              <SectionCard
                id="invite-story"
                tabPanel={!phone()}
                legend="Our Story"
                visibility={{
                  state: storySectionState(),
                  visible: draft.visibility.story,
                  onChange: (v) =>
                    setDraft((state) => {
                      state.visibility.story = v;
                    }),
                  emptyHint: "a heading, the story or a photo",
                }}
                onReset={resetStory}
                hidden={props.view !== "content" || activeSection() !== "invite-story"}
              >
                <ImageField
                  label="Story photo"
                  slot="story"
                  url={d().story.imageUrl}
                  crop={d().story.imageCrop}
                  error={slotErrors.story}
                  busy={uploading.story}
                  onSelect={(f) => void uploadImage("story", f)}
                  onRemove={() => void removeImage("story")}
                  onSaveCrop={(url, c) => saveCrop("story", url, c)}
                />
                <TextField
                  label="Eyebrow"
                  placeholder={DEFAULTS.storyEyebrow}
                  value={draft.storyEyebrow}
                  maxLength={COPY_CAPS.storyEyebrow}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.storyEyebrow = v;
                    })
                  }
                />
                <TextField
                  label="Heading"
                  placeholder={DEFAULTS.storyHeading}
                  value={draft.storyHeading}
                  maxLength={COPY_CAPS.storyHeading}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.storyHeading = v;
                    })
                  }
                />
                <TextAreaField
                  label="Story"
                  rows={6}
                  placeholder={DEFAULTS.storyBody}
                  value={draft.storyBody}
                  maxLength={COPY_CAPS.storyBody}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.storyBody = v;
                    })
                  }
                />
                <ToneField
                  value={draft.tones.story}
                  tokens={previewTokens()}
                  onChange={(v) =>
                    setDraft((state) => {
                      state.tones.story = v;
                    })
                  }
                />
                <Show when={showInlinePreviews() && shownSection() === "invite-story"}>
                  <SectionPreview
                    label="Our Story"
                    tokens={previewTokens()}
                    surface={toneSurface("story")}
                    frame={currentFrame()}
                    eyebrow={sampleCopy(draft.storyEyebrow, DEFAULTS.storyEyebrow, 40)}
                    heading={sampleCopy(draft.storyHeading, DEFAULTS.storyHeading, 60)}
                    body={sampleCopy(draft.storyBody, DEFAULTS.storyBody)}
                  />
                </Show>
              </SectionCard>

              <SectionCard
                id="invite-welcome"
                tabPanel={!phone()}
                legend="Code Entry & Welcome"
                onReset={resetWelcome}
                hidden={props.view !== "content" || activeSection() !== "invite-welcome"}
                description="The invite-code entry form, and the greeting a guest sees under their name after entering their code. Leave the greeting blank to use the default. Like the rest of the invite copy, the greeting is part of the public invite page — don't put anything private in it."
              >
                <TextField
                  label="Welcome greeting"
                  placeholder={DEFAULTS.welcomeMessage}
                  value={draft.welcomeMessage}
                  maxLength={COPY_CAPS.welcomeMessage}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.welcomeMessage = v;
                    })
                  }
                />
                <ToneField
                  value={draft.tones.welcome}
                  tokens={previewTokens()}
                  onChange={(v) =>
                    setDraft((state) => {
                      state.tones.welcome = v;
                    })
                  }
                />
                <Show when={showInlinePreviews() && shownSection() === "invite-welcome"}>
                  <SectionPreview
                    label="Code Entry & Welcome"
                    tokens={previewTokens()}
                    surface={toneSurface("welcome")}
                    frame={currentFrame()}
                    panel={frameLayout(currentFrame()).welcome !== "band"}
                    eyebrow="Your Invitation"
                    heading="Enter your code"
                    body={sampleCopy(draft.welcomeMessage, DEFAULTS.welcomeMessage)}
                  />
                </Show>
              </SectionCard>

              <SectionCard
                id="invite-events"
                tabPanel={!phone()}
                legend="Events Section"
                onReset={resetEvents}
                hidden={props.view !== "content" || activeSection() !== "invite-events"}
                description="The header above the guest's event list. The colours also style the event cards, their buttons and the event pop-ups. The events themselves come from your spreadsheet import."
              >
                <TextField
                  label="Events eyebrow"
                  placeholder={DEFAULTS.detailsEyebrow}
                  value={draft.detailsEyebrow}
                  maxLength={COPY_CAPS.detailsEyebrow}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.detailsEyebrow = v;
                    })
                  }
                />
                <TextField
                  label="Events heading"
                  placeholder={DEFAULTS.detailsHeading}
                  value={draft.detailsHeading}
                  maxLength={COPY_CAPS.detailsHeading}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.detailsHeading = v;
                    })
                  }
                />
                <ToneField
                  value={draft.tones.details}
                  tokens={previewTokens()}
                  onChange={(v) =>
                    setDraft((state) => {
                      state.tones.details = v;
                    })
                  }
                />
                <Show when={showInlinePreviews() && shownSection() === "invite-events"}>
                  <SectionPreview
                    label="Events Section"
                    tokens={previewTokens()}
                    surface={toneSurface("details")}
                    frame={currentFrame()}
                    rule={frameLayout(currentFrame()).eventsRule}
                    eyebrow={sampleCopy(draft.detailsEyebrow, DEFAULTS.detailsEyebrow, 40)}
                    heading={sampleCopy(draft.detailsHeading, DEFAULTS.detailsHeading, 60)}
                    body="Event names, dates and the Respond buttons follow these colours."
                  />
                </Show>
              </SectionCard>

              <SectionCard
                id="invite-faq"
                tabPanel={!phone()}
                legend="FAQ"
                visibility={{
                  state: faqSectionState(),
                  visible: draft.visibility.faq,
                  onChange: (v) =>
                    setDraft((state) => {
                      state.visibility.faq = v;
                    }),
                  emptyHint: "a question and its answer",
                  offNote:
                    "Switched off. Guests won't see your questions; they are all kept for when you switch it back on.",
                }}
                hidden={props.view !== "content" || activeSection() !== "invite-faq"}
                description="Answer what guests ask anyway — parking, the dress code, children, timing. The questions sit under your events once a guest enters their code, each answer opening from its question. Every household sees every question, unlike the events, which each household sees only when invited — so don't mention an event only some guests are invited to. Questions save as soon as you add, change, reorder or delete them; the switch saves with the rest of the invite."
              >
                <FaqEditor
                  weddingId={props.weddingId}
                  entries={faqs()}
                  onEntriesChange={(next) => {
                    setFaqs(next);
                    patchInviteFaqs(props.weddingId, next);
                  }}
                  onPendingChange={setFaqPending}
                />
                <Show when={showInlinePreviews() && shownSection() === "invite-faq"}>
                  <SectionPreview
                    label="FAQ"
                    tokens={previewTokens()}
                    surface={toneSurface("details")}
                    frame={currentFrame()}
                    eyebrow={DEFAULTS.faqEyebrow}
                    heading={DEFAULTS.faqHeading}
                    body={faqSampleBody((faqs() ?? []).map((e) => e.question))}
                  />
                </Show>
              </SectionCard>

              <SectionCard
                id="invite-closing"
                tabPanel={!phone()}
                legend="Closing Section"
                visibility={{
                  state: footerSectionState(),
                  visible: draft.visibility.footer,
                  onChange: (v) =>
                    setDraft((state) => {
                      state.visibility.footer = v;
                    }),
                  emptyHint: "a closing image or a closing note",
                }}
                hidden={props.view !== "content" || activeSection() !== "invite-closing"}
                description={
                  'The last section of the invite — your own sign-off, below the events and above the page footer. A closing image that spans the page edge to edge, like the hero at the top, and a closing line like "Looking forward to celebrating with you" or "No boxed gifts please". Add either, both, or neither: leave them empty and the whole section is skipped, so the invite ends on your events exactly as it does now. Guests see this only after they enter their code. The image is decorative — anything that needs to be read (including by a screen reader) should go in the note.'
                }
              >
                <ImageField
                  label="Closing image"
                  slot="footer"
                  url={d().footer?.imageUrl ?? null}
                  crop={d().footer?.imageCrop ?? null}
                  error={slotErrors.footer}
                  busy={uploading.footer}
                  onSelect={(f) => void uploadImage("footer", f)}
                  onRemove={() => void removeImage("footer")}
                  onSaveCrop={(url, c) => saveCrop("footer", url, c)}
                />
                <TextAreaField
                  label="Closing note (optional)"
                  rows={3}
                  placeholder="Looking forward to celebrating with you"
                  value={draft.footerMessage}
                  maxLength={COPY_CAPS.footerMessage}
                  onInput={(v) =>
                    setDraft((state) => {
                      state.footerMessage = v;
                    })
                  }
                />
                <Show when={showInlinePreviews() && shownSection() === "invite-closing"}>
                  <SectionPreview
                    label="Closing Section"
                    tokens={previewTokens()}
                    surface={toneSurface("welcome")}
                    frame={currentFrame()}
                    imageUrl={d().footer?.imageUrl ?? null}
                    imageCrop={d().footer?.imageCrop ?? null}
                    body={
                      draft.footerMessage.trim().length > 0
                        ? sampleCopy(draft.footerMessage, "")
                        : "Your closing note appears here."
                    }
                  />
                </Show>
                <p class="font-body text-text-muted text-ui-sm italic">
                  Uses the colours you picked for Code Entry &amp; Welcome — the closing note is you
                  speaking to your guests, same as the greeting.
                </p>
              </SectionCard>

              <SectionCard
                id="invite-message"
                legend="Invite message"
                hidden={props.view !== "codes"}
                description="Not part of the invite page — this is the first line of the message each household is sent. Leave it blank to use the default."
              >
                <TextAreaField
                  label="Invite message (optional)"
                  rows={4}
                  placeholder="You're invited to our wedding! View your invitation and RSVP below."
                  value={draft.inviteMessage}
                  maxLength={COPY_CAPS.inviteMessage}
                  hint="The wedding link and the household's invitation code are appended automatically — don't include them here."
                  onInput={(v) =>
                    setDraft((state) => {
                      state.inviteMessage = v;
                    })
                  }
                />
                <Show when={messageOpened()}>
                  <InviteMessageCopy
                    weddingId={props.weddingId}
                    weddingName={props.weddingName}
                    weddingSlug={props.weddingSlug}
                    canEdit={props.canEdit}
                    savedLine={d().inviteMessage ?? null}
                    draftLine={draft.inviteMessage}
                    codesRevision={props.codesRevision}
                  />
                </Show>
                {props.inviteMessageLinks}
              </SectionCard>
            </div>
          );

          return (
            <form onSubmit={(e) => void saveInvite(e)} class="flex flex-col gap-6">
              <Show
                when={phone()}
                fallback={
                  <>
                    <Show when={stacked() && props.view === "content"}>
                      <ViewBar slot="row2">{sectionStrip()}</ViewBar>
                    </Show>
                    <Show when={!stacked()}>
                      <ViewBar slot="end">
                        <div
                          data-section-track
                          hidden={props.view !== "content"}
                          class="section-track mr-auto flex max-w-full min-w-0 items-center gap-2"
                        >
                          <span
                            data-bar-divider
                            aria-hidden="true"
                            class="bg-border h-5 w-px shrink-0"
                          />
                          {sectionStrip()}
                        </div>
                      </ViewBar>
                    </Show>
                  </>
                }
              >
                <ViewBar slot="end">
                  <PhonePlace />
                </ViewBar>
              </Show>
              <Show when={previewable()}>
                <ViewBar slot="end">
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    ref={preview.setButton}
                    onClick={() => preview.toggle()}
                    onPointerEnter={() => preview.warm()}
                    onFocus={() => preview.warm()}
                    onKeyDown={(e) => preview.onKeyDown(e)}
                    class="shrink-0"
                  >
                    {preview.labelBack() ? "Back to editing" : "Preview"}
                  </Button>
                </ViewBar>
              </Show>

              <div class="flex flex-col gap-8 @4xl/builder:flex-row @4xl/builder:items-start @6xl/builder:gap-10">
                <Show when={preview.kind === "distortion"} fallback={formColumn}>
                  <Show
                    when={previewable() ? preview.distortion() : null}
                    fallback={<div class="contents">{formColumn}</div>}
                  >
                    {(mod) => {
                      const Wave = mod().DistortionWave;
                      return (
                        <Wave
                          type="center"
                          revealed={preview.revealed()}
                          source={{
                            get current() {
                              return preview.button() ?? null;
                            },
                          }}
                          onFinish={preview.onDistortionFinish}
                          handle={preview.setDistortion}
                          class="min-w-0 flex-1"
                          revealedContent={
                            <div onKeyDown={(e) => preview.onKeyDown(e)}>
                              <section
                                ref={preview.setRegion}
                                aria-label={PREVIEW_REGION}
                                tabindex={-1}
                                class={PREVIEW_REGION_FOCUS}
                              >
                                <PreviewView
                                  tokens={previewTokens()}
                                  toneSurface={toneSurface}
                                  frame={currentFrame()}
                                  hero={heroSlot()}
                                  story={storySlot()}
                                  welcome={welcomeSlot()}
                                  events={eventsSlot()}
                                  faq={faqSlot()}
                                  closing={closingSlot()}
                                />
                              </section>
                            </div>
                          }
                        >
                          {formColumn}
                        </Wave>
                      );
                    }}
                  </Show>
                </Show>

                <Show when={showPreviewPane() && props.view !== "codes"}>
                  <aside class="hidden w-80 shrink-0 @4xl/builder:block @6xl/builder:w-96">
                    <div class="sticky top-[calc(var(--chrome-h)+var(--bar-h,0px)+1.5rem)] max-h-[calc(100svh-var(--chrome-h)-var(--bar-h,0px)-1.5rem)] overflow-y-auto">
                      <PreviewPane
                        tokens={previewTokens()}
                        toneSurface={toneSurface}
                        frame={currentFrame()}
                        hero={heroSlot()}
                        story={storySlot()}
                        welcome={welcomeSlot()}
                        events={eventsSlot()}
                        faq={faqSlot()}
                        closing={closingSlot()}
                      />
                    </div>
                  </aside>
                </Show>
              </div>

              <Show when={preview.mounted()}>
                <PreviewFrame preview={preview}>
                  <PreviewView
                    tokens={previewTokens()}
                    toneSurface={toneSurface}
                    frame={currentFrame()}
                    hero={heroSlot()}
                    story={storySlot()}
                    welcome={welcomeSlot()}
                    events={eventsSlot()}
                    faq={faqSlot()}
                    closing={closingSlot()}
                  />
                </PreviewFrame>
              </Show>

              <div
                ref={saveBar}
                class="border-border bg-bg/90 rounded-b-ui-lg sticky bottom-(--foot-h) z-10 -mx-6 -mb-6 flex flex-col gap-3 border-t px-6 py-4 backdrop-blur @max-[20rem]/frame:static @max-[20rem]/frame:-mx-4 @max-[20rem]/frame:-mb-4 @max-[20rem]/frame:px-4"
              >
                <Show when={saveBarError()}>
                  <Notice tone="danger" alert>
                    {saveBarError()}
                  </Notice>
                </Show>
                <div class="flex flex-wrap items-center gap-4">
                  <Button
                    type="submit"
                    variant="primary"
                    onClick={(e) => {
                      e.preventDefault();
                      void saveInvite();
                    }}
                    disabled={saving() || !isDirty()}
                  >
                    {saving() ? "Saving…" : "Save invite"}
                  </Button>
                  <Show
                    when={isDirty()}
                    fallback={
                      <span class="font-body text-text-muted text-ui-sm">All changes saved</span>
                    }
                  >
                    {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
                    <span role="status" class="font-body text-gold-ink text-ui-sm">
                      Unsaved changes
                    </span>
                  </Show>
                  <span class="font-body text-text-muted text-ui-sm">
                    Copy, colours, fonts, hero display and which sections show save together.
                    Images, crops and the design apply as soon as you change them.
                  </span>
                </div>
              </div>
            </form>
          );
        }}
      </Show>
    </section>
  );
}

const CLEAR_OF_STUCK_STACK =
  "[&_:is(button,input,select,textarea,a,[tabindex])]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";

const TONE_LABELS = {
  ground: "Page",
  card: "Card",
  raised: "Raised",
} satisfies Record<SectionTone, string>;

function ToneField(props: {
  value: SectionTone | null;
  hint?: string;
  tokens: Record<string, string>;
  onChange: (v: SectionTone | null) => void;
}) {
  const current = () => props.value ?? "ground";
  const surfaceFor = {
    ground: "var(--color-bg)",
    card: "var(--color-surface)",
    raised: "var(--color-surface-raised)",
  } satisfies Record<SectionTone, string>;
  return (
    <div class="flex flex-col gap-1.5">
      <span class="font-body text-text-muted text-ui-sm">Section background</span>
      <div
        class="flex flex-wrap gap-2"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: its border and padding would change the layout; this only names the buttons as a set
        role="group"
        aria-label="Section background"
        style={props.tokens}
      >
        <For each={SECTION_TONES}>
          {(tone) => (
            <Button
              variant="choice"
              type="button"
              aria-pressed={current() === tone ? "true" : "false"}
              onClick={() => props.onChange(tone === "ground" ? null : tone)}
              style={{ "background-color": surfaceFor[tone], color: "var(--color-text)" }}
            >
              {TONE_LABELS[tone]}
            </Button>
          )}
        </For>
      </div>
      <Show when={props.hint}>
        <span class="font-body text-text-muted text-ui-xs italic">{props.hint}</span>
      </Show>
    </div>
  );
}
