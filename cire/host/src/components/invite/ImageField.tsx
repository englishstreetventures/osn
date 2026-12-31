import Button from "@cire/ui/button";
import FileInput from "@cire/ui/file-input";
import { lazyDialog } from "@cire/ui/lazy-part";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createSignal, Show } from "solid-js";

import {
  CROP_ASPECT,
  cropAspectRatio,
  cropBackgroundStyle,
  type CropSlot,
  type ImageCrop,
} from "../../lib/image-crop";
import { inviteImageSrc } from "../../lib/invite-image";
import { InstantBadge } from "./fields";

const ImageCropModal = lazyDialog(() => import("../ImageCropModal"), {
  what: "The crop tool",
  isOpen: () => true,
  close: (props) => props.onClose(),
});

export default function ImageField(props: {
  label: string;
  slot: CropSlot;
  url: string | null;
  crop: ImageCrop | null;
  /** The hero's phone rectangle (0046). Pass it (with `onSaveCropMobile`) to
   *  offer a second, phone-targeted crop of the same image. */
  cropMobile?: ImageCrop | null;
  /** The last upload/remove failure for THIS slot, shown inline. */
  error?: string | null;
  /** An upload for THIS slot is running: the picker, Crop and Remove wait. */
  busy?: boolean;
  onSelect: (file: File) => void;
  onRemove: () => void;
  onSaveCrop: (crop: ImageCrop | null) => Promise<void>;
  onSaveCropMobile?: (crop: ImageCrop | null) => Promise<void>;
}) {
  const [cropping, setCropping] = createSignal<"desktop" | "mobile" | null>(null);
  const hasMobileCrop = () => props.onSaveCropMobile !== undefined;
  const absoluteUrl = (): string | null => (props.url ? inviteImageSrc(props.url) : null);
  const cropStyle = () => {
    const url = absoluteUrl();
    return url ? cropBackgroundStyle(url, props.crop) : null;
  };
  const cropMobileStyle = () => {
    const url = absoluteUrl();
    return url ? cropBackgroundStyle(url, props.cropMobile ?? null) : null;
  };

  let picker: HTMLInputElement | undefined;
  let pickerHadFocus = false;
  createEffect(
    () => props.busy === true,
    (busy) => {
      if (busy || !pickerHadFocus) return;
      pickerHadFocus = false;
      const at = document.activeElement;
      if (at === null || at === document.body || at === picker) {
        picker?.focus({ preventScroll: true });
      }
    },
  );

  return (
    <div class="flex flex-col gap-2">
      <span class="flex items-center gap-2 @max-[20rem]/frame:flex-wrap">
        <span class="font-body text-text-muted text-ui-sm">{props.label}</span>
        <InstantBadge />
      </span>
      <div class="flex flex-wrap items-end gap-3">
        <Show when={absoluteUrl()}>
          {(url) => (
            <Show
              when={cropStyle()}
              fallback={
                <img
                  src={url()}
                  alt=""
                  class="border-border rounded-ui-field h-32 w-full max-w-xs border object-cover"
                />
              }
            >
              {(style) => (
                <div
                  role="img"
                  aria-label={`${props.label} (cropped)`}
                  class="border-border rounded-ui-field w-full max-w-xs overflow-hidden border"
                  style={{
                    ...style(),
                    "aspect-ratio": String(cropAspectRatio(props.crop, CROP_ASPECT[props.slot])),
                  }}
                />
              )}
            </Show>
          )}
        </Show>
        <Show when={cropMobileStyle()}>
          {(style) => (
            <div
              role="img"
              aria-label={`${props.label} (phone crop)`}
              class="border-border rounded-ui-field h-32 overflow-hidden border"
              style={{
                ...style(),
                "aspect-ratio": String(
                  cropAspectRatio(props.cropMobile ?? null, CROP_ASPECT["hero-mobile"]),
                ),
              }}
            />
          )}
        </Show>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <FileInput
          ref={(el) => {
            picker = el;
          }}
          class="max-w-full"
          disabled={props.busy}
          accept="image/jpeg,image/png,image/webp"
          aria-label={`${props.label}: choose a picture`}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) {
              pickerHadFocus = document.activeElement === e.currentTarget;
              props.onSelect(file);
            }
            e.currentTarget.value = "";
          }}
        />
        <Show when={props.url}>
          <Button
            variant="outline"
            size="form"
            disabled={props.busy}
            onClick={() => setCropping("desktop")}
          >
            Crop
          </Button>
          <Show when={hasMobileCrop()}>
            <Button
              variant="outline"
              size="form"
              disabled={props.busy}
              onClick={() => setCropping("mobile")}
            >
              Phone crop
            </Button>
          </Show>
          <Button
            variant="danger"
            size="form"
            disabled={props.busy}
            onClick={() => props.onRemove()}
          >
            Remove
          </Button>
        </Show>
      </div>
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
      <p class="text-text-muted text-ui-sm empty:sr-only" role="status">
        {props.busy ? "Saving that picture…" : ""}
      </p>
      <Show when={props.error}>
        <Notice tone="danger" alert>
          {props.error}
        </Notice>
      </Show>
      <Show when={hasMobileCrop()}>
        <p class="font-body text-text-muted text-ui-xs">
          Phones show a tall slice of this photo — use “Phone crop” to choose which part, so the
          people in it stay in view on small screens.
        </p>
      </Show>
      <Show when={cropping() === "desktop" && absoluteUrl()}>
        {(url) => (
          <ImageCropModal
            imageUrl={url()}
            slot={props.slot}
            initialCrop={props.crop}
            onSave={props.onSaveCrop}
            onReset={() => props.onSaveCrop(null)}
            onClose={() => setCropping(null)}
          />
        )}
      </Show>
      <Show when={cropping() === "mobile" && absoluteUrl()}>
        {(url) => (
          <ImageCropModal
            imageUrl={url()}
            slot="hero-mobile"
            initialCrop={props.cropMobile ?? null}
            onSave={(c) => props.onSaveCropMobile!(c)}
            onReset={() => props.onSaveCropMobile!(null)}
            onClose={() => setCropping(null)}
          />
        )}
      </Show>
    </div>
  );
}
