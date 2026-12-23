import type { FrameId } from "@cire/invite-frames";

import atelier from "./atelier/page.css?url";
import classic from "./classic/page.css?url";
import gala from "./gala/page.css?url";

/**
 * Frame id → the stylesheet its invite links. For a page that is not a frame's
 * own but belongs to a wedding, as the gift list does: a guest who came from
 * the invite has this file already. Each frame's sheet holds everything the
 * shared one does. Server code only: in an island it would name every frame.
 */
export const frameSheets = { classic, gala, atelier } satisfies Record<FrameId, string>;
