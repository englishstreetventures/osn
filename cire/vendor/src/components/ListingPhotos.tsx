import Button from "@cire/ui/button";
import Card from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import FileInput from "@cire/ui/file-input";
import InstantBadge from "@cire/ui/instant-badge";
import LateIn from "@cire/ui/late-in";
import PhotoBox, { StillPhotoBox } from "@cire/ui/photo-box";
import ReorderControls, { reorderRowClass, StillGrip } from "@cire/ui/reorder-controls";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import {
  closestSlot,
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
  onCleanup,
  Show,
  untrack,
} from "solid-js";

import { type ListingPhotos, MAX_PHOTO_ALT, MAX_PHOTOS, PHOTOS_FULL } from "../lib/listing-photos";
import { shortName } from "../lib/short-name";
import { haptic } from "../lib/touch-feedback";
import { type ListingPhoto, photoUrl } from "../lib/vendor-store";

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
      <div class="flex min-w-0 flex-1 items-center gap-3 @max-[20rem]/frame:order-last @max-[20rem]/frame:basis-full @max-[20rem]/frame:flex-wrap @2xl/frame:w-52 @2xl/frame:flex-none">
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
      <div class="ml-auto flex">{props.remove}</div>
    </div>
  );
}

const THUMB = "w-24 max-w-full shrink-0 @2xl/frame:w-32";

function StillRow() {
  return (
    <div class={`${reorderRowClass({ lifted: false, dragging: false })} p-3`}>
      <RowBody
        controls={<StillGrip />}
        picture={<StillPhotoBox class={THUMB} />}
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
 * the end of the list, so a photo that arrives moves nothing. A description
 * still in its field as the editor goes is saved, as one is on leaving the field.
 */
export default function ListingPhotosEditor(props: { photos: ListingPhotos; business: string }) {
  const store = untrack(() => props.photos);
  const headingId = createUniqueId();
  const count = () => store.photos().length;
  const ids = () => store.photos().map(({ id }) => id);
  const placeOf = (id: string | number) => ids().indexOf(String(id)) + 1;
  const full = () => count() + store.waiting() >= MAX_PHOTOS;

  const buzz = (how: "commit" | "reject") => {
    if (!store.deletedHere()) haptic(how);
  };

  const [said, setSaid] = createSignal("");
  const say = (words: string) => {
    setSaid("");
    flush();
    setSaid(words);
  };
  const adding = () => {
    const waiting = store.waiting();
    return waiting > 0 ? `Adding ${waiting} ${waiting === 1 ? "photo" : "photos"}…` : "";
  };

  let list: HTMLDivElement | undefined;
  let picker: HTMLInputElement | undefined;
  let line: HTMLSpanElement | undefined;

  const reorder = createSortableList({
    ids,
    labelFor: (id) => `photo ${placeOf(id)}`,
    movedName: (id, from) =>
      shortName(store.photos()[placeOf(id) - 1]?.altText ?? "", `Photo ${from + 1}`),
    noun: "photo",
    onMove: (from, to) => {
      void store.move(from, to).then((saved) => {
        if (saved) return;
        buzz("reject");
        reorder.clearAnnouncement();
      });
    },
    onPhase: (phase) => haptic(phase),
  });

  onCleanup(() => {
    const left = untrack(store.photos);
    queueMicrotask(() => {
      for (const photo of left) void store.describe(photo);
    });
  });

  createEffect(full, (now) => {
    if (now && picker !== undefined && document.activeElement === picker) line?.focus();
  });

  const choose = async (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = "";
    setSaid("");
    const added = await store.add(files);
    buzz(added === files.length ? "commit" : "reject");
    if (added === 0) return;
    const what = added === 1 ? "Photo added" : `${added} photos added`;
    say(`${what}. ${count()} of ${MAX_PHOTOS}.`);
  };

  const remove = async (id: string) => {
    const place = placeOf(id);
    const row = list?.querySelector(`[data-photo="${CSS.escape(id)}"]`);
    setSaid("");
    const removed = await store.remove(id);
    buzz(removed ? "commit" : "reject");
    flush();
    if (removed) say(`Photo ${place} removed. ${count() === 0 ? "None" : count()} left.`);
    if (placeOf(id) > 0) return;
    const held = document.activeElement;
    if (held !== null && held !== document.body && !row?.contains(held)) return;
    const rows = list?.querySelectorAll<HTMLElement>("[data-photo]") ?? [];
    (rows[Math.min(place, rows.length) - 1]?.querySelector("button") ?? picker)?.focus();
  };

  const describe = async (photo: ListingPhoto) => {
    const saved = await store.describe(photo);
    if (!saved) buzz("reject");
    flush();
    const now = store.photos().find(({ id }) => id === photo.id);
    if (!saved || now === undefined || now.altText === photo.altText) return;
    say(`Description of photo ${placeOf(photo.id)} saved.`);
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
        class={`${reorderRowClass({ lifted: sortable.isActiveDraggable(), dragging: dnd.dragging() })} p-3`}
      >
        <div role="group" aria-label={`Photo ${index() + 1} of ${count()}`}>
          <RowBody
            controls={<ReorderControls sortable={sortable} item={item} />}
            picture={
              <PhotoBox
                src={photoUrl(id)}
                altText={photo().altText}
                business={props.business}
                class={THUMB}
              />
            }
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
                    onBlur={() => void describe(photo())}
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
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Eyebrow as="h3" tone="muted" id={headingId}>
          Photos
        </Eyebrow>
        <InstantBadge />
      </div>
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

      <Show when={store.problems().length > 0}>
        <Notice tone="danger" size="sm" alert>
          <span class="flex flex-col gap-1 wrap-anywhere">
            <For each={store.problems()}>{(words) => <span>{words}</span>}</For>
          </span>
        </Notice>
      </Show>
      <Show when={store.news()}>
        {(words) => (
          <Notice tone="warn" size="sm" alert>
            {words()}
          </Notice>
        )}
      </Show>

      <output class="sr-only">{[said(), adding()].filter(Boolean).join(" ")}</output>

      <div ref={list} class="flex flex-col gap-2 empty:hidden">
        <Show when={count() > 0}>
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestSlot}>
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
