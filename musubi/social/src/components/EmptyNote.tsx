import { clsx } from "@shared/ui/lib/utils";
import type { JSX } from "@solidjs/web";
import { children } from "solid-js";

/**
 * Musubi's empty state: a dashed block of muted text at the card corner
 * (DESIGN.md §Empty states and failed loads). `page` stands in for a page's
 * whole content, `section` for one list inside a page.
 *
 * The words sit in an `<output>`, the element whose role is `status`: a polite
 * live region, so a state that replaces a loading skeleton is read out. A live
 * region holds words only: an open `Dialog` leaves it readable and operable,
 * so a link inside it would stay pressable behind the dialog. An `action` sits
 * under the words as the output's sibling, outside the live region, so what is
 * read out is the message and not a button's name too. `after` goes on the
 * words' own line, after them and outside the `<output>`: the rest of a
 * sentence that holds a link ("No connections yet. <a>Discover</a> people to
 * connect with."), read in place but not announced.
 *
 * `action` and `after` are resolved once, through `children()`: a JSX prop is
 * a getter, and each read of it would build the element again.
 *
 * Not `@shared/ui`'s `EmptyState`, whose light display title and small corner
 * fall outside this surface's scale, nor its `Notice`, a tinted box.
 */
export function EmptyNote(props: {
  children: JSX.Element;
  size?: "page" | "section";
  action?: JSX.Element;
  after?: JSX.Element;
}) {
  const action = children(() => props.action);
  const after = children(() => props.after);
  return (
    <div
      class={clsx(
        "border-border rounded-card flex flex-col items-center gap-4 border border-dashed px-4",
        props.size === "section" ? "py-12" : "py-16",
      )}
    >
      <div class="text-muted-foreground text-body w-full text-center">
        <output>{props.children}</output>
        {after() ? <> {after()}</> : null}
      </div>
      {action()}
    </div>
  );
}
