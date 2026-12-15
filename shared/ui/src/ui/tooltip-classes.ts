/**
 * The classes of `Tooltip`'s label: an `inline-block` button that inherits the
 * text it sits in, with the house focus ring drawn inside its child's own edge,
 * or on the button when the child is bare text. A component that draws the
 * same label for another panel, as cire's `TipNote` does, takes these, so the
 * two cannot drift apart. They live in a file of their own so that such a
 * component imports no tooltip with them.
 */
export const tooltipLabelClass =
  "base:inline-block base:[cursor:inherit] base:[text-align:inherit] base:[text-indent:inherit] base:[text-shadow:inherit] base:[text-transform:inherit] base:[word-spacing:inherit] base:[-webkit-tap-highlight-color:transparent] base:outline-none " +
  "base:focus-visible:*:outline-2 base:focus-visible:*:outline-solid base:focus-visible:*:-outline-offset-2 base:focus-visible:*:outline-ui-focus " +
  "base:focus-visible:not-has-[>:not([hidden])]:outline-2 base:focus-visible:not-has-[>:not([hidden])]:outline-solid base:focus-visible:not-has-[>:not([hidden])]:-outline-offset-2 base:focus-visible:not-has-[>:not([hidden])]:outline-ui-focus";
