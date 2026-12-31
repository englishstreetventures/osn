import { type Accessor, createContext, useContext } from "solid-js";

/**
 * Goes up by one each time the open wedding's socket says its seats may have
 * changed: a `members-changed` signal, or a reconnect, after which a change
 * may have landed unseen. In a helper's seat, where the run sheet is the one
 * reader, it also goes up once the wedding list has been read because the
 * socket first opened, was stopped or gave up. A view that shows the seats
 * reads it and asks again on each change. With no provider, as in a view
 * rendered on its own, it stays at zero and nothing asks again.
 */
export const MembersChangedContext = createContext<Accessor<number>>(() => 0);

export const useMembersChanged = (): Accessor<number> => useContext(MembersChangedContext);
