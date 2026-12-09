/**
 * Ring classes applied to an avatar (img or initials span) to mark the
 * author as a close friend of the current viewer. Used by `RsvpAvatar`
 * — when it renders a row whose `isCloseFriend` flag is true, it appends
 * these classes with `clsx()`.
 *
 * Change the colour here and every close-friend affordance in the app
 * updates automatically.
 */
export const CLOSE_FRIEND_RING_CLASS = "ring-2 ring-success ring-offset-2 ring-offset-card";
