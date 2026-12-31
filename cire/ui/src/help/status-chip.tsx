import { Chip, type ChipTone } from "@shared/ui/ui/chip";

/** Where a request stands, as the support routes name it. */
export type HelpStatus = "new" | "answered" | "closed";

const STATUS = {
  new: { word: "Sent", tone: "pending" },
  answered: { word: "Answered", tone: "success" },
  closed: { word: "Closed", tone: "neutral" },
} as const satisfies Readonly<Record<HelpStatus, { word: string; tone: ChipTone }>>;

/** A request's status, in the one word and tone each has. */
export default function StatusChip(props: { status: HelpStatus; id?: string }) {
  return (
    <Chip id={props.id} data-skeleton="block" tone={STATUS[props.status].tone}>
      {STATUS[props.status].word}
    </Chip>
  );
}
