import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import FileInput from "@cire/ui/file-input";
import { useAuth } from "@shared/rp-auth/solid";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { isHttpsUrl, type LinkPage, type LinkPreviews } from "../lib/link-preview";
import { haptic } from "../lib/touch-feedback";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const ACCEPT = "image/jpeg,image/png,image/webp";

interface SavedImage {
  imageKey: string;
  imageUrl: string;
}

function candidateLabel(preview: LinkPage | null, index: number, total: number): string {
  const from = preview?.title ?? preview?.siteName;
  return from
    ? `Picture ${index + 1} of ${total} from ${from}`
    : `Picture ${index + 1} of ${total} from that page`;
}

export default function RegistryImageField(props: {
  weddingId: string;
  /** The saved R2 key, or null for an item with no picture. */
  imageKey: string | null;
  /** A new key (or null on remove). The caller owns the item row; this field
   *  only ever hands back what the server stored. */
  onChange: (imageKey: string | null) => void;
  /** Ids of the controls are namespaced with this, so the add form and an open
   *  inline editor can both be on screen without colliding. */
  idPrefix: string;
  /** The gift list's record of links read, so one the name asked for is not read again. */
  previews: LinkPreviews;
  /** Whether a link is typed here, or a picture on its way, that is not on the gift yet. */
  onBegun?: (begun: boolean) => void;
  disabled?: boolean;
}) {
  const { authFetch } = useAuth();

  const [mode, setMode] = createSignal<"upload" | "link" | null>(null);
  const [busy, setBusy] = createSignal<null | "preview" | "save">(null);
  const [error, setError] = createSignal<string | null>(null);
  const [noImages, setNoImages] = createSignal(false);
  const [url, setUrl] = createSignal("");
  const [preview, setPreview] = createSignal<LinkPage | null>(null);
  const [chosen, setChosen] = createSignal<string | null>(null);
  const [thumb, setThumb] = createSignal<string | null>(null, { ownedWrite: true });
  const [candidateThumbs, setCandidateThumbs] = createSignal<ReadonlyMap<string, string | null>>(
    new Map(),
    { ownedWrite: true },
  );
  let thumbGeneration = 0;
  let thumbAbort: AbortController | null = null;

  const base = () => weddingPath(props.weddingId, "/registry");

  createEffect(
    () => url().trim() !== "" || busy() !== null,
    (begun) => {
      props.onBegun?.(begun);
    },
  );

  const candidates = () => (preview()?.images ?? []).filter(isHttpsUrl);

  createEffect(
    () => props.imageKey,
    (key) => {
      let live = true;
      const stop = () => {
        live = false;
      };
      if (!key || typeof URL.createObjectURL !== "function") {
        swapThumb(null);
        return stop;
      }
      const name = key.slice(key.lastIndexOf("/") + 1);
      void (async () => {
        try {
          const res = await authFetch(
            apiUrl(`${base()}/image/${encodeURIComponent(name)}?variant=thumb`),
          );
          if (!res.ok) throw new Error(`image ${res.status}`);
          const blob = await res.blob();
          if (!live) return;
          swapThumb(URL.createObjectURL(blob));
        } catch {
          if (live) swapThumb(null);
        }
      })();
      return stop;
    },
  );

  function swapThumb(next: string | null) {
    setThumb((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return next;
    });
  }
  onCleanup(() => swapThumb(null));

  function clearCandidateThumbs() {
    thumbGeneration += 1;
    thumbAbort?.abort();
    thumbAbort = null;
    for (const objectUrl of candidateThumbs().values())
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    setCandidateThumbs(new Map());
  }
  onCleanup(clearCandidateThumbs);

  function loadCandidateThumbs(list: readonly string[]) {
    if (typeof URL.createObjectURL !== "function") return;
    const generation = thumbGeneration;
    thumbAbort = new AbortController();
    const { signal } = thumbAbort;
    for (const candidate of list) {
      void (async () => {
        let objectUrl: string | null = null;
        try {
          const res = await authFetch(apiUrl(`${base()}/link-preview/image`), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "image/avif,image/webp,image/*",
            },
            body: JSON.stringify({ url: candidate }),
            signal,
          });
          if (res.ok) objectUrl = URL.createObjectURL(await res.blob());
        } catch {}
        if (generation !== thumbGeneration) {
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        setCandidateThumbs((prev) => new Map(prev).set(candidate, objectUrl));
      })();
    }
  }

  const explain = (status: number, code: string, leg: "preview" | "upload" | "from-url") => {
    if (status === 401) {
      redirectToLogin();
      return null;
    }
    switch (status) {
      case 400:
        return code === "blocked_url"
          ? "That link can't be opened from here. Check the address, or upload a photo instead."
          : "A link must be a full https:// address.";
      case 402:
        return "The gift registry comes with Gold, and this wedding isn't on it yet.";
      case 403:
        return "You have read-only access to this wedding.";
      case 413:
        return "That picture is over 5 MB. Try a smaller one.";
      case 415:
        return leg === "preview"
          ? "That link isn't a web page we can read."
          : "That file isn't a JPEG, PNG or WebP.";
      case 429:
        return "That's a lot of links at once. Wait a minute, then try again.";
      case 502:
        return leg === "preview"
          ? "We couldn't reach that page. Check the link, or upload a photo instead."
          : "We couldn't download that picture. Try another one, or upload a photo.";
      default:
        return leg === "preview" ? "Couldn't read that page." : "Couldn't save that picture.";
    }
  };

  const explainResponse = async (res: Response, leg: "upload" | "from-url") => {
    const code = await res
      .json()
      .then((body: unknown) => (body as { error?: string }).error ?? "")
      .catch(() => "");
    return explain(res.status, code, leg);
  };

  const saved = (image: SavedImage) => {
    props.onChange(image.imageKey);
    haptic("commit");
    setMode(null);
    setPreview(null);
    clearCandidateThumbs();
    setChosen(null);
    setUrl("");
    setNoImages(false);
  };

  const failed = (message: string | null) => {
    if (message === null) return;
    haptic("reject");
    setError(message);
  };

  const upload = async (file: File) => {
    setError(null);
    setNoImages(false);
    if (file.size > MAX_IMAGE_BYTES) {
      failed("That picture is over 5 MB. Try a smaller one.");
      return;
    }
    setBusy("save");
    try {
      const res = await authFetch(apiUrl(`${base()}/image`), {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!res.ok) return failed(await explainResponse(res, "upload"));
      saved((await res.json()) as SavedImage);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      failed("Couldn't save that picture.");
    } finally {
      setBusy(null);
    }
  };

  const findImages = async () => {
    const link = url().trim();
    if (!link) return;
    setError(null);
    setNoImages(false);
    setPreview(null);
    clearCandidateThumbs();
    setChosen(null);
    setBusy("preview");
    try {
      const answer = await props.previews.read(link);
      if (!answer.ok) {
        if (answer.status === 422) setNoImages(true);
        else failed(explain(answer.status, answer.code, "preview"));
        return;
      }
      setPreview(answer.page);
      const usable = answer.page.images.filter(isHttpsUrl);
      if (usable.length === 0) setNoImages(true);
      else loadCandidateThumbs(usable);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      failed("Couldn't read that page.");
    } finally {
      setBusy(null);
    }
  };

  const useChosen = async () => {
    const pick = chosen();
    if (!pick || !isHttpsUrl(pick)) return;
    setError(null);
    setBusy("save");
    try {
      const res = await authFetch(apiUrl(`${base()}/image/from-url`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: pick }),
      });
      if (!res.ok) return failed(await explainResponse(res, "from-url"));
      saved((await res.json()) as SavedImage);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      failed("Couldn't save that picture.");
    } finally {
      setBusy(null);
    }
  };

  let refs: HTMLButtonElement[] = [];
  createEffect(candidates, () => {
    refs = [];
  });
  const onKey = (e: KeyboardEvent, index: number) => {
    const list = candidates();
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    let next = -1;
    if (step !== 0) next = (index + step + list.length) % list.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = list.length - 1;
    else if (e.key === " " || e.key === "Enter") next = index;
    else return;
    e.preventDefault();
    setChosen(list[next] ?? null);
    refs[next]?.focus();
  };

  return (
    <div class="flex flex-col gap-2">
      <Eyebrow as="span" tone="muted">
        Picture
      </Eyebrow>

      <Show when={props.imageKey}>
        <div class="flex flex-wrap items-center gap-3">
          <Show
            when={thumb()}
            fallback={<span class="text-text-muted text-ui-sm italic">Picture saved.</span>}
          >
            {(src) => (
              <img
                src={src()}
                alt=""
                class="border-border rounded-ui-field h-20 w-20 border object-cover"
              />
            )}
          </Show>
          <Button
            variant="danger"
            size="sm"
            disabled={props.disabled || busy() !== null}
            onClick={() => {
              props.onChange(null);
              setMode(null);
            }}
          >
            Remove picture
          </Button>
        </div>
      </Show>

      <div class="flex flex-wrap items-center gap-2">
        <Button
          variant={mode() === "upload" ? "primary" : "outline"}
          size="sm"
          aria-pressed={mode() === "upload" ? "true" : "false"}
          disabled={props.disabled}
          onClick={() => {
            setError(null);
            setNoImages(false);
            setMode(mode() === "upload" ? null : "upload");
          }}
        >
          Upload a photo
        </Button>
        <Button
          variant={mode() === "link" ? "primary" : "outline"}
          size="sm"
          aria-pressed={mode() === "link" ? "true" : "false"}
          disabled={props.disabled}
          onClick={() => {
            setError(null);
            setMode(mode() === "link" ? null : "link");
          }}
        >
          Use a shop link
        </Button>
      </div>

      <Show when={mode() === "upload"}>
        <FileInput
          class="max-w-full"
          accept={ACCEPT}
          aria-label="Photo to upload"
          disabled={props.disabled || busy() !== null}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) void upload(file);
            e.currentTarget.value = "";
          }}
        />
      </Show>

      <Show when={mode() === "link"}>
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-end gap-2">
            <Field label="Shop link" class="min-w-60 flex-1 max-[20rem]:min-w-[min(100%,15rem)]">
              {(field) => (
                <Input
                  {...field}
                  size="form-compact"
                  type="url"
                  placeholder="https://…"
                  value={url()}
                  disabled={props.disabled || busy() !== null}
                  onInput={(e) => setUrl(e.currentTarget.value)}
                />
              )}
            </Field>
            <Button
              size="form"
              variant="outline"
              disabled={props.disabled || busy() !== null || url().trim() === ""}
              onClick={() => void findImages()}
            >
              Find pictures
            </Button>
          </div>

          {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
          <p class="text-text-muted text-ui-sm empty:sr-only" role="status">
            {busy() === "preview" ? "Looking for pictures on that page…" : ""}
          </p>

          <Show when={noImages()}>
            <Notice tone="info">
              We couldn't find a picture on that page. Some shops load their photos after the page
              opens. Upload one instead, or paste a different link.
            </Notice>
          </Show>

          <Show when={candidates().length > 0}>
            <div class="flex flex-col gap-2">
              <p class="text-text-muted text-ui-sm" id={`${props.idPrefix}-candidates-label`}>
                Choose the picture for this gift.
              </p>
              <div
                role="radiogroup"
                aria-labelledby={`${props.idPrefix}-candidates-label`}
                class="flex flex-wrap gap-2"
              >
                <For each={candidates()}>
                  {(candidate, i) => (
                    <Button
                      variant="choice"
                      size="swatch"
                      ref={(el) => {
                        refs[i()] = el;
                      }}
                      type="button"
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a card that shows its choice; a native radio cannot hold it
                      role="radio"
                      aria-checked={chosen() === candidate ? "true" : "false"}
                      aria-label={candidateLabel(preview(), i(), candidates().length)}
                      tabindex={chosen() === candidate || (chosen() === null && i() === 0) ? 0 : -1}
                      disabled={props.disabled || busy() !== null}
                      onClick={() => setChosen(candidate)}
                      onKeyDown={(e) => onKey(e, i())}
                    >
                      <Show
                        when={candidateThumbs().get(candidate)}
                        fallback={
                          <span
                            aria-hidden="true"
                            class="text-text-muted text-ui-xs flex h-20 w-20 items-center justify-center"
                          >
                            {candidateThumbs().has(candidate) ? `Picture ${i() + 1}` : ""}
                          </span>
                        }
                      >
                        {(src) => (
                          <img
                            src={src()}
                            alt=""
                            decoding="async"
                            width={80}
                            height={80}
                            class="h-20 w-20 rounded-md object-cover"
                          />
                        )}
                      </Show>
                    </Button>
                  )}
                </For>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={props.disabled || busy() !== null || chosen() === null}
                  onClick={() => void useChosen()}
                >
                  {busy() === "save" ? "Saving…" : "Use this picture"}
                </Button>
                <span class="text-text-muted text-ui-xs">
                  We keep our own copy, so it stays on your list even if the shop changes the page.
                </span>
              </div>
            </div>
          </Show>
        </div>
      </Show>

      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
      <p class="text-text-muted text-ui-sm empty:sr-only" role="status">
        {busy() === "save" && mode() !== "link" ? "Saving that picture…" : ""}
      </p>

      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>
    </div>
  );
}
