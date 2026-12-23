import { DEFAULT_FRAME_ID } from "@cire/invite-frames";
import Loading from "@cire/ui/loading";
import { Notice } from "@shared/ui/ui/notice";
import { onSettled, Show, untrack } from "solid-js";

import type { ShownFrame } from "./frames/load";
import { frameName } from "./model";

/** Why a preview draws another frame than the one the wedding uses. */
export interface FrameTrouble {
  /** The wedding's own frame, by name. */
  readonly name: string;
  /** What is drawn since its file failed. Without it, the file is only late. */
  readonly failed?: ShownFrame;
  /** Whether a reload would lose changes. */
  readonly unsaved: boolean;
}

const announced = new WeakSet<ShownFrame>();

/** Says, beside a preview, that the wedding's own frame is late or failed. */
export function FrameNote(props: { trouble: FrameTrouble | undefined }) {
  return (
    <Show when={props.trouble}>
      {(trouble) => (
        <Show
          when={trouble().failed}
          fallback={<Loading label={`Loading the ${trouble().name} preview…`} />}
        >
          {(failed) => (
            <FailedNote failed={failed()} name={trouble().name} unsaved={trouble().unsaved} />
          )}
        </Show>
      )}
    </Show>
  );
}

function FailedNote(props: { failed: ShownFrame; name: string; unsaved: boolean }) {
  const failure = untrack(() => props.failed);
  const first = !announced.has(failure);
  onSettled(() => {
    announced.add(failure);
  });
  return (
    <Notice tone="danger" size="sm" alert={first}>
      Could not load the {props.name} preview, so {frameName(DEFAULT_FRAME_ID)} is shown instead.{" "}
      {props.unsaved ? "Save your changes, then reload" : "Reload"} the page to try again. Guests
      still see {props.name}.
    </Notice>
  );
}
