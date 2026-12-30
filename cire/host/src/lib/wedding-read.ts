import { apiUrl, type AuthFetch, isAuthExpired, redirectToLogin, weddingPath } from "./api";

/** A wedding read the API answered with a status other than OK. */
export class ReadFailed extends Error {
  readonly status: number;
  constructor(path: string, status: number) {
    super(`${path} ${status}`);
    this.name = "ReadFailed";
    this.status = status;
  }
}

/** Whether a failed read means the organiser must sign in again: an expired
 *  session, or a read answered 401 (which {@link readWeddingJson} has already
 *  sent to the sign-in page). */
export function needsSignIn(err: unknown): boolean {
  return isAuthExpired(err) || (err instanceof ReadFailed && err.status === 401);
}

/** Whether a failed read says this seat can no longer see the wedding's data:
 *  401, 403 or 404. A cache keeps its value through any other failure. */
export function lostAccess(err: unknown): boolean {
  return err instanceof ReadFailed && [401, 403, 404].includes(err.status);
}

/**
 * `GET` one of a wedding's organiser reads. A 401 sends the organiser to sign
 * in and throws; any other status that is not OK throws. Both throw
 * {@link ReadFailed} with the status.
 */
export async function readWedding(
  authFetch: AuthFetch,
  weddingId: string,
  path: string,
): Promise<Response> {
  const res = await authFetch(apiUrl(weddingPath(weddingId, path)));
  if (res.status === 401) redirectToLogin();
  if (!res.ok) throw new ReadFailed(path, res.status);
  return res;
}

/** {@link readWedding}, and its answer as JSON. */
export async function readWeddingJson<T>(
  authFetch: AuthFetch,
  weddingId: string,
  path: string,
): Promise<T> {
  return (await (await readWedding(authFetch, weddingId, path)).json()) as T;
}
