import { lazy } from "solid-js";

/**
 * `@osn/auth-ui`'s create-account form, in a chunk of its own: it counts
 * calendar days with Temporal, whose polyfill someone only signing in need not
 * download. Drawn by `components/SignUp.tsx`, once the chunk is in.
 */
export const Register = lazy(() =>
  import("@osn/auth-ui/Register").then((m) => ({ default: m.Register })),
);

let loaded = false;

/** Whether the form's chunk is in, so the form can be drawn at once. */
export const signUpLoaded = (): boolean => loaded;

/** Fetches the form's chunk. Called again after a failure, tries again. */
export async function loadSignUp(): Promise<void> {
  await Register.preload();
  loaded = true;
}

/**
 * Fetches the form's chunk ahead of a press: call it when Create account is
 * pointed at or focused. A failure is silent; the form's own load reports it.
 */
export function warmSignUp(): void {
  loadSignUp().catch(() => {});
}
