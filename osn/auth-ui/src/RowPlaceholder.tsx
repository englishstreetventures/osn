import { Skeleton } from "@shared/ui/ui/skeleton";

// DEFER: two blocks, one per width, until englishstreetventures/osn#2261 lands.
/**
 * One `SettingsRow`'s place while a settings panel's first read is out: as
 * tall as the row that replaces it, at every width, so nothing below the list
 * moves when it lands. A row is its name and two meta lines, 16px inside its
 * card; from `md` its actions sit beside the words, and below `md` under them,
 * 40px tall, so the row, and this block, are taller below `md`. A `tagged` row
 * ends in a tag instead of buttons (`SessionsView`'s "This device"), 22px tall
 * below `md`. `Skeleton` takes its height inline, so each width gets its own
 * block. A row whose words wrap is taller still, and one given a single
 * meta line (`SettingsRow`) shorter. The heights assume Musubi's
 * type mapping (18px lines); a host with other leading draws rows of another
 * height. Internal to this package.
 */
export function RowPlaceholder(props: { tagged?: boolean }) {
  return (
    <>
      <div class="md:hidden">
        <Skeleton
          standsFor="row"
          height={props.tagged ? TAGGED_ROW_HEIGHT_BELOW_MD : ROW_HEIGHT_BELOW_MD}
        />
      </div>
      <div class="max-md:hidden">
        <Skeleton standsFor="row" height={ROW_HEIGHT} />
      </div>
    </>
  );
}

const ROW_HEIGHT = 23;
const ROW_HEIGHT_BELOW_MD = 36;
const TAGGED_ROW_HEIGHT_BELOW_MD = 31.5;
