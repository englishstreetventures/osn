import SegmentedTabs, { type SegmentedItem } from "@cire/ui/segmented-tabs";

interface EventStripProps {
  /** The wedding's events, each by its id. */
  items: readonly SegmentedItem[];
  /** The event the page shows. */
  value: string;
  onChange: (eventId: string) => void;
  tabId: (eventId: string) => string;
  /** The panel every tab controls: the page draws one event at a time. */
  panelId: string;
}

/**
 * The events of a page that shows one at a time, as the RSVPs, Questions and
 * Answers pages lend them to the module's view bar: a divider after the
 * module's own tabs, then a tab for each event in a strip that scrolls
 * sideways.
 */
export default function EventStrip(props: EventStripProps) {
  return (
    <>
      <span
        data-bar-divider
        aria-hidden="true"
        class="bg-border h-5 w-px shrink-0 @max-[20rem]/frame:hidden"
      />
      <SegmentedTabs
        items={props.items}
        value={props.value}
        onChange={props.onChange}
        label="Events"
        semantics="tabs"
        tabId={props.tabId}
        panelId={() => props.panelId}
        scroll
        class="mr-auto max-w-full min-w-0"
      />
    </>
  );
}
