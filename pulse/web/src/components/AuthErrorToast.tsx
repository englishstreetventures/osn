import { clearAuthError, readAuthError } from "@shared/rp-auth";
import { toast } from "@shared/toast";
import { onMount } from "solid-js";

interface ErrorCopyTable {
  readonly [code: string]: string;
}

const ERROR_COPY: ErrorCopyTable = {
  sign_in_declined: "Sign-in was cancelled. Nothing was shared with Pulse.",
  sign_in_failed: "Sign-in did not go through. Try again.",
  sign_in_unavailable: "Sign-in is temporarily unavailable. Please try again shortly.",
};

export function AuthErrorToast() {
  onMount(() => {
    const marker = readAuthError();
    if (!marker) return;
    toast.error(ERROR_COPY[marker] ?? ERROR_COPY.sign_in_failed!);
    clearAuthError();
  });

  return null;
}
