import { fireEvent, screen } from "@tools/solid-testing";

import ChecklistStarter, {
  createStarter,
  StarterLink,
} from "../../src/components/ChecklistStarter";

/** The starter list's accessible name, on its link and on its dialog. */
export const STARTER = "Start from a list";

/** The link and the dialog it opens, with no checklist round them. */
export function StarterList(props: { weddingId: string; canManage?: boolean }) {
  const starter = createStarter(props);
  return (
    <>
      <StarterLink starter={starter} />
      <ChecklistStarter starter={starter} />
    </>
  );
}

/** Press the link on the checklist, opening the Add task form first if it is closed. */
export async function pressStarter(): Promise<void> {
  if (screen.queryByRole("button", { name: STARTER }) === null) {
    fireEvent.click(await screen.findByRole("button", { name: "Add task", expanded: false }));
  }
  fireEvent.click(await screen.findByRole("button", { name: STARTER }));
}
