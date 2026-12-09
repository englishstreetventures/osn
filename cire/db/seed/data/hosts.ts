import { DEV_OWNER_PROFILE_ID, DEV_OWNER_SEAT_ID } from "./wedding";

export type SeedHost = {
  readonly id: string;
  readonly osnProfileId: string;
  readonly role: "owner" | "editor" | "viewer";
};

export const hosts = [
  {
    id: DEV_OWNER_SEAT_ID,
    osnProfileId: DEV_OWNER_PROFILE_ID,
    role: "owner",
  },
  {
    id: "whost_d1f0c4a2-0000-4000-8000-000000000001",
    osnProfileId: "usr_dev_cohost_partner",
    role: "editor",
  },
  {
    id: "whost_d1f0c4a2-0000-4000-8000-000000000002",
    osnProfileId: "usr_dev_cohost_planner",
    role: "editor",
  },
  {
    id: "whost_d1f0c4a2-0000-4000-8000-000000000003",
    osnProfileId: "usr_dev_cohost_viewer",
    role: "viewer",
  },
] as const satisfies readonly SeedHost[];
