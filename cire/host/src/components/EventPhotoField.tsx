import Button from "@cire/ui/button";
import FileInput from "@cire/ui/file-input";
import { createSignal, lazy, Loading, Show } from "solid-js";

import {
  CROP_ASPECT,
  cropAspectRatio,
  cropBackgroundStyle,
  type ImageCrop,
} from "../lib/image-crop";

const ImageCropModal = lazy(() => import("./ImageCropModal"));

/** The photo as the form shows it: the chosen one, or the stored one. */
export interface ShownPhoto {
  src: string;
  /** How the stored photo is cropped. A chosen one is not cropped until it is stored. */
  crop: ImageCrop | null;
  /** On the event already, so its crop can be changed. */
  stored: boolean;
}

/**
 * The photo in the event form. Choosing one or taking it off waits for Save,
 * as every other field does. A crop is stored from its own dialog, at once, and
 * so is offered only for a photo the event has.
 */
export default function EventPhotoField(props: {
  photo: ShownPhoto | null;
  onChoose: (file: File) => void;
  onRemove: () => void;
  onSaveCrop: (crop: ImageCrop | null) => Promise<void>;
}) {
  const [cropping, setCropping] = createSignal(false);
  const cropped = () =>
    props.photo ? cropBackgroundStyle(props.photo.src, props.photo.crop) : null;
  return (
    <div data-pick-field="photo" class="flex flex-col gap-2">
      <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">Photo</span>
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
          aria-label="Event photo"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) props.onChoose(file);
            e.currentTarget.value = "";
          }}
        />
        <Show when={props.photo?.stored}>
          <Button variant="link" type="button" class="min-h-6" onClick={() => setCropping(true)}>
            Crop photo
          </Button>
        </Show>
        <Show when={props.photo}>
          <Button variant="subtle" type="button" class="min-h-6" onClick={() => props.onRemove()}>
            Remove photo
          </Button>
        </Show>
      </div>
      <Show when={cropping() && props.photo}>
        {(photo) => (
          <Loading>
            <ImageCropModal
              imageUrl={photo().src}
              slot="event"
              initialCrop={photo().crop}
              onSave={props.onSaveCrop}
              onReset={() => props.onSaveCrop(null)}
              onClose={() => setCropping(false)}
            />
          </Loading>
        )}
      </Show>
    </div>
  );
}
