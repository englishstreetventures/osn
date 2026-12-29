import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import FileInput from "@cire/ui/file-input";
import LateIn from "@cire/ui/late-in";
import ReorderControls, { StillGrip } from "@cire/ui/reorder-controls";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  type SortableItem,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { Chip } from "@shared/ui/ui/chip";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  For,
  Show,
  untrack,
} from "solid-js";

import { type ListingPhotos, MAX_PHOTO_ALT, MAX_PHOTOS, PHOTOS_FULL } from "../lib/listing-photos";
import { haptic } from "../lib/touch-feedback";
import { type ListingPhoto, photoUrl } from "../lib/vendor-store";

const PICTURE = "bg-surface-sunk block aspect-4/3 overflow-hidden rounded-sm";
const ROW = "relative rounded-sm border p-3";
const ROW_AT_REST = "border-border bg-surface/10";
const ROW_LIFTED = "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)";
/** One photo in a box that holds its room: plain until the photo is in, and plain if it never is. */
export function PhotoBox(props: { photo: ListingPhoto; business: string; class?: string }) {
  const [failed, setFailed] = createSignal(false);
  return (
    <span class={`${PICTURE} ${props.class ?? ""}`}>
      <Show when={!failed()}>
        <img
          src={photoUrl(props.photo.id)}
          alt={props.photo.altText || `Photo from ${props.business}`}
          class="size-full object-cover"
          loading="lazy"
          decoding="async"
          draggable="false"
          onError={() => setFailed(true)}
        />
      </Show>
    </span>
  );
}

function RowBody(props: {
  controls: JSX.Element;
  picture: JSX.Element;
  place: number;
  remove: JSX.Element;
  describe: JSX.Element;
}) {
  return (
    <div class="flex flex-wrap items-center gap-x-2 gap-y-3 @2xl/frame:flex-nowrap @2xl/frame:gap-x-4">
      {props.controls}
      <div class="flex min-w-0 flex-1 items-center gap-3 @2xl/frame:w-52 @2xl/frame:flex-none">
        {props.picture}
        <div class="flex min-w-0 flex-col items-start gap-1">
          <span class="text-text text-ui-sm leading-ui-normal">Photo {props.place}</span>
          <Show when={props.place === 1}>
            <Chip tone="accent">Cover</Chip>
          </Show>
        </div>
      </div>
      <div class="order-last min-w-0 basis-full @2xl/frame:order-none @2xl/frame:flex-1 @2xl/frame:basis-0">
        {props.describe}
      </div>
      {props.remove}
    </div>
  );
}

const THUMB = "w-24 shrink-0 @2xl/frame:w-32";

function StillRow() {
  return (
    <div class={`${ROW} ${ROW_AT_REST}`}>
      <RowBody
        controls={<StillGrip />}
        picture={<span data-skeleton="block" class={`${PICTURE} ${THUMB}`} />}
        place={2}
        remove={
          <Button variant="bareDanger" size="icon" aria-label="Remove">
            ✕
          </Button>
        }
        describe={
          <Field label="Describe this photo" hint="For people who can't see it.">
            {(field) => <Input size="form" {...field} />}
          </Field>
        }
      />
    </div>
  );
}

/**
 * A listing's photos for an admin: add, order, describe and remove them, each
 * saved as it is made. A file on its way holds the row its photo will take at
 * the end of the list, so a photo that arrives moves nothing.
 */
export default function ListingPhotosEditor(props: { photos: ListingPhotos; business: string }) {
  const store = untrack(() => props.photos);
  const headingId = createUniqueId();
  const count = () => store.photos().length;
  const ids = () => store.photos().map(({ id }) => id);
  const placeOf = (id: string | number) => ids().indexOf(String(id)) + 1;
  const full = () => count() + store.waiting() >= MAX_PHOTOS;

  let list: HTMLDivElement | undefined;
  let picker: HTMLInputElement | undefined;
  let line: HTMLSpanElement | undefined;

  const reorder = createSortableList({
    ids,
    labelFor: (id) => `photo ${placeOf(id)}`,
    noun: "photo",
    onMove: (from, to) => {
      void store.move(from, to).then((saved) => {
        if (!saved) {
          haptic("reject");
          reorder.clearAnnouncement();
        }
      });
    },
    onPhase: (phase) => {
      if (phase === "commit") haptic("commit");
    },
  });

  createEffect(full, (now) => {
    if (now && picker !== undefined && document.activeElement === picker) line?.focus();
  });

  const choose = async (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = "";
    await store.add(files);
    haptic(store.notice() === null ? "commit" : "reject");
  };

  const remove = async (id: string) => {
    const place = placeOf(id);
    const row = list?.querySelector(`[data-photo="${CSS.escape(id)}"]`);
    if (!(await store.remove(id))) return haptic("reject");
    haptic("commit");
    const held = document.activeElement;
    if (held !== null && held !== document.body && !row?.contains(held)) return;
    flush();
    const rows = list?.querySelectorAll<HTMLElement>("[data-photo]") ?? [];
    (rows[Math.min(place, rows.length) - 1]?.querySelector("button") ?? picker)?.focus();
  };

  const row = (photo: Accessor<ListingPhoto>, index: Accessor<number>) => {
    const id = untrack(() => photo().id);
    const sortable = createSortable(id);
    const [dnd] = useDragDropContext()!;
    const item: SortableItem = reorder.item(id, index, count);
    return (
      <li
        ref={sortable.ref}
        data-photo={id}
        style={maybeTransformStyle(sortable.transform())}
        aria-busy={store.removing() === id ? "true" : undefined}
        class={[
          ROW,
          sortable.isActiveDraggable() ? ROW_LIFTED : ROW_AT_REST,
          {
            "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
              dnd.dragging() && !sortable.isActiveDraggable(),
          },
        ]}
      >
        <div role="group" aria-label={`Photo ${index() + 1} of ${count()}`}>
          <RowBody
            controls={<ReorderControls sortable={sortable} item={item} />}
            picture={<PhotoBox photo={photo()} business={props.business} class={THUMB} />}
            place={index() + 1}
            remove={
              <Button
                type="button"
                variant="bareDanger"
                size="icon"
                aria-label={`Remove photo ${index() + 1}`}
                aria-disabled={store.removing() === null ? undefined : "true"}
                onClick={() => {
                  if (store.removing() === null) void remove(id);
                }}
              >
                ✕
              </Button>
            }
            describe={
              <Field label="Describe this photo" hint="For people who can't see it.">
                {(field) => (
                  <Input
                    size="form"
                    {...field}
                    value={store.words(photo())}
                    onInput={(e) => store.type(id, e.currentTarget.value)}
                    onBlur={() =>
                      void store.describe(photo()).then((saved) => {
                        if (!saved) haptic("reject");
                      })
                    }
                    maxlength={MAX_PHOTO_ALT}
                    autocomplete="off"
                  />
                )}
              </Field>
            }
          />
        </div>
      </li>
    );
  };

  return (
    <Card>
      <Eyebrow as="h3" tone="muted" id={headingId}>
        Photos
      </Eyebrow>
      <Field
        label="Add photos"
        labelHidden
        hint={
          <span class="grid">
            <span class={["col-start-1 row-start-1", { invisible: full() }]}>
              JPEG, PNG or WebP, up to 5 MB each. The first photo is your cover.
            </span>
            <span
              ref={line}
              tabindex="-1"
              class={["col-start-1 row-start-1", { invisible: !full() }]}
            >
              {PHOTOS_FULL}
            </span>
          </span>
        }
      >
        {(field) => (
          <FileInput
            {...field}
            ref={picker}
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={full()}
            onChange={(e) => void choose(e.currentTarget)}
          />
        )}
      </Field>

      <Show when={store.notice()}>
        {(notice) => (
          <Notice tone={notice().tone} size="sm" alert>
            <span class="flex flex-col gap-1 wrap-anywhere">
              <For each={notice().lines}>{(words) => <span>{words}</span>}</For>
            </span>
          </Notice>
        )}
      </Show>

      <output class="sr-only">
        {store.waiting() > 0
          ? `Adding ${store.waiting()} ${store.waiting() === 1 ? "photo" : "photos"}…`
          : ""}
      </output>

      <div ref={list} class="flex flex-col gap-2 empty:hidden">
        <Show when={count() > 0}>
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
            <DragDropSensors />
            <ol class="m-0 flex list-none flex-col gap-2 p-0" aria-labelledby={headingId}>
              <SortableProvider ids={ids()}>
                <For each={store.photos()} keyed={({ id }) => id}>
                  {row}
                </For>
              </SortableProvider>
            </ol>
            <p {...reorder.hintProps()}>{reorder.hintText}</p>
            <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
          </DragDropProvider>
        </Show>
        <Show when={store.waiting() > 0}>
          <div aria-busy="true">
            <LateIn>
              <div class="flex flex-col gap-2">
                <For each={Array.from({ length: store.waiting() }, (_, at) => at)}>
                  {() => (
                    <SkeletonOutline>
                      <StillRow />
                    </SkeletonOutline>
                  )}
                </For>
              </div>
            </LateIn>
          </div>
        </Show>
      </div>
    </Card>
  );
}
