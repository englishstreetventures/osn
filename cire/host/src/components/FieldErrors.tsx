import { For, Show } from "solid-js";

/**
 * What is wrong with a control that `Field` cannot wrap, drawn as `Field` draws
 * its own errors: under the control, in red, announced as it arrives. Nothing
 * is drawn while there is nothing to say. The control names `id` in its
 * `aria-describedby`, so the reason is read whenever the control is reached.
 */
export default function FieldErrors(props: { id: string; words: readonly string[] | undefined }) {
  return (
    <Show when={(props.words?.length ?? 0) > 0}>
      <div id={props.id} role="alert" class="flex flex-col gap-0.5">
        <For each={props.words}>
          {(words) => <p class="font-body text-error text-ui-sm">{words}</p>}
        </For>
      </div>
    </Show>
  );
}
