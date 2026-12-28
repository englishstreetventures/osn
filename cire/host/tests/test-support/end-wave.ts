import { holdGilded, releaseGilded } from "@cire/waves/gilded";

/** Ends the wave that is running where it was going, at once, for a test that is
 *  about what it leaves behind. */
export function endWave(): void {
  void holdGilded(1);
  releaseGilded();
}
