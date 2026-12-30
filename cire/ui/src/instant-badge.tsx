import { Chip } from "@shared/ui/ui/chip";

const INSTANT = "Applies immediately";

/**
 * The mark beside a control whose change is saved as it is made, on a page
 * whose other changes wait for a save: a photo added, moved or removed, a crop,
 * the invite's questions. In a frame under 20rem its words may wrap; under
 * 12rem its small caps are wider than the card, so it is set as a tag there.
 */
export default function InstantBadge() {
  return (
    <>
      <Chip
        variant="outline"
        class="@max-[20rem]/frame:max-w-full @max-[20rem]/frame:whitespace-normal @max-[12rem]/frame:hidden"
      >
        {INSTANT}
      </Chip>
      <Chip
        variant="outline"
        treatment="tag"
        class="hidden max-w-full @max-[12rem]/frame:inline-flex"
      >
        {INSTANT}
      </Chip>
    </>
  );
}
