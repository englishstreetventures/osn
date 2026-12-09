import { hosts } from "./hosts";
import { tasks } from "./tasks";

export type SeedTaskAssignee = {
  readonly taskId: string;
  /** The seat (`wedding_hosts.id`) holding the task. */
  readonly hostId: string;
};

function taskTitled(title: string): string {
  const found = tasks.find((t) => t.title === title);
  if (!found) throw new Error(`No seed task is titled "${title}".`);
  return found.id;
}

const [owner, partner, planner, viewer] = hosts;

export const taskAssignees = [
  { taskId: taskTitled("Book the photographer"), hostId: partner.id },
  { taskId: taskTitled("Send the run sheet to every supplier"), hostId: planner.id },
  { taskId: taskTitled("Send the run sheet to every supplier"), hostId: owner.id },
  { taskId: taskTitled("Send the run sheet to every supplier"), hostId: partner.id },
  { taskId: taskTitled("Send the run sheet to every supplier"), hostId: viewer.id },
  { taskId: taskTitled("Hand the rings to the best man"), hostId: partner.id },
  { taskId: taskTitled("Hand the rings to the best man"), hostId: planner.id },
  { taskId: taskTitled("Pack the emergency kit"), hostId: planner.id },
] as const satisfies readonly SeedTaskAssignee[];
