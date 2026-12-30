import Button from "@cire/ui/button";
import FileInput from "@cire/ui/file-input";
import { Fieldset } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import { createUniqueId, lazy, Loading, Show } from "solid-js";

import {
  createCropSession,
  type CropOutcome,
  PHOTO_CHANGED,
  showPhotoChanged,
} from "../lib/crop-save";
import {
  CROP_ASPECT,
  cropAspectRatio,
  cropBackgroundStyle,
  type ImageCrop,
} from "../lib/image-crop";
import { STOPS_CLEAR_OF_SAVE_BAR } from "../lib/save-bar";

const ImageCropModal = lazy(() => import("./ImageCropModal"));

/** The photo as the form shows it: the chosen one, or the stored one. */
export interface ShownPhoto {
  src: string;
  /** How the stored photo is cropped. A chosen one is not cropped until it is stored. */
  crop: ImageCrop | null;
  /** On the event already, so its crop can be changed. */
  stored: boolean;
  /** The chosen file's name, while it waits for Save. */
  waits?: string;
}

/**
 * The photo in the event form. Choosing one or taking it off waits for Save,
 * as every other field does, and a chosen one says so by its name. A crop is
 * stored from its own dialog, at once, and so is offered only for a photo the
 * event has. A crop of a photo someone changed meanwhile is not stored, and the
 * field says so.
 */
export default function EventPhotoField(props: {
  photo: ShownPhoto | null;
  onChoose: (file: File) => void;
  onRemove: () => void;
  /** `src` is the photo the crop was drawn on. */
  onSaveCrop: (src: string, crop: ImageCrop | null) => Promise<CropOutcome>;
}) {
  const cropping = createCropSession<ShownPhoto>();
  const waitsId = createUniqueId();
  let picker: HTMLInputElement | undefined;
  let words: HTMLElement | undefined;
  const cropped = () =>
    props.photo ? cropBackgroundStyle(props.photo.src, props.photo.crop) : null;
  return (
    <div data-pick-field="photo">
      <Fieldset legend="Photo">
        <Show when={props.photo}>
          {(photo) => (
            <Show
              when={cropped()}
              fallback={
                <img
                  src={photo().src}
                  alt=""
                  class="border-border rounded-ui-field h-36 w-full max-w-sm border object-cover"
                />
              }
            >
              {(style) => (
                <div
                  class="border-border rounded-ui-field w-full max-w-sm overflow-hidden border"
                  style={{
                    ...style(),
                    "aspect-ratio": String(cropAspectRatio(photo().crop, CROP_ASPECT.event)),
                  }}
                />
              )}
            </Show>
          )}
        </Show>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <FileInput
            accept="image/jpeg,image/png,image/webp"
            ref={(el: HTMLInputElement) => (picker = el)}
            aria-label="Event photo"
            aria-describedby={props.photo?.waits === undefined ? undefined : waitsId}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              if (!file) return;
              cropping.clearChanged();
              props.onChoose(file);
            }}
          />
          <Show when={props.photo?.stored}>
            <Button
              variant="link"
              type="button"
              class="min-h-6"
              onClick={() => {
                if (props.photo) cropping.start(props.photo);
              }}
            >
              Crop photo
            </Button>
          </Show>
          <Show when={props.photo}>
            <Button
              variant="subtle"
              type="button"
              class="min-h-6"
              onClick={() => {
                if (picker) picker.value = "";
                cropping.clearChanged();
                props.onRemove();
              }}
            >
              Remove photo
            </Button>
          </Show>
        </div>
        <Show when={props.photo?.waits}>
          {(name) => (
            <p
              id={waitsId}
              class="font-body text-text-muted text-ui-xs leading-ui-snug wrap-anywhere"
            >
              <bdi>{name()}</bdi> is saved with the event when you press Save.
            </p>
          )}
        </Show>
        <Show when={cropping.changed()}>
          <div ref={(el) => (words = el)} class={STOPS_CLEAR_OF_SAVE_BAR}>
            <Notice tone="warn" size="sm" alert>
              {PHOTO_CHANGED}
            </Notice>
          </div>
        </Show>
        <Show when={cropping.open()} keyed>
          {(photo) => (
            <Loading>
              <ImageCropModal
                imageUrl={photo.src}
                slot="event"
                initialCrop={photo.crop}
                onSave={(crop) => cropping.watch(props.onSaveCrop(photo.src, crop))}
                onReset={() => cropping.watch(props.onSaveCrop(photo.src, null))}
                onClose={() => {
                  if (!cropping.close()) return;
                  showPhotoChanged({
                    picker,
                    words: () => words,
                    hasPhoto: () => props.photo !== null,
                  });
                }}
              />
            </Loading>
          )}
        </Show>
      </Fieldset>
    </div>
  );
}
