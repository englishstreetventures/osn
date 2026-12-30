/** The gold star after a label, and the word a screen reader hears for it. */
export default function Required() {
  return (
    <>
      <span aria-hidden="true" class="text-gold-ink">
        {" *"}
      </span>
      <span class="sr-only"> (required)</span>
    </>
  );
}
