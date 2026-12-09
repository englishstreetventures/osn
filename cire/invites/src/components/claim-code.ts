import { createSignal, onSettled, type Accessor } from "solid-js";

import { turnstileEnabled } from "./TurnstileWidget";
import type { ClaimResult } from "./types";
import { isValidClaimResponse } from "./utils";

interface ClaimCodeOptions {
  apiUrl: string;
  /** Current claim result — non-null once claimed (suppresses ?code= auto-claim re-fire). */
  result: Accessor<ClaimResult | null>;
  onClaimed: (result: ClaimResult) => void;
}

interface ClaimCode {
  code: Accessor<string>;
  setCode: (value: string) => void;
  loading: Accessor<boolean>;
  error: Accessor<string | null>;
  /**
   * True while `error` says the code itself was refused — not the challenge,
   * the server or the network — so the code field can be marked wrong and
   * named by the line.
   */
  codeRefused: Accessor<boolean>;
  turnstileToken: Accessor<string | null>;
  setTurnstileToken: (token: string | null) => void;
  handleSubmit: (e: Event) => void;
  /**
   * Return the form to a pristine, SUBMITTABLE state — for the case where a
   * guest steps back to the code entry after a claim has already succeeded
   * ("Use a different claim code"). Clears the code, any error, the stuck
   * loading flag and the spent Turnstile token; see the notes in the
   * implementation for why each one would otherwise strand the form.
   */
  reset: () => void;
}

const CODE_REFUSED = "That code doesn't look right. Check your invitation and try again.";

/**
 * Headless claim-code submission primitive — the code entry field, the
 * Turnstile-gated POST to `/api/claim`, and the `?code=` deep-link auto-claim
 * (with its URL strip), factored out of LoginSection so every design
 * pack (classic, gala, …) can reuse the identical behaviour behind whatever
 * markup it wants.
 */
export function createClaimCode(options: ClaimCodeOptions): ClaimCode {
  const [code, setCode] = createSignal("");
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const codeRefused = () => error() === CODE_REFUSED;
  const [turnstileToken, setTurnstileToken] = createSignal<string | null>(null);

  async function submitCode(rawCode: string) {
    const publicId = rawCode.trim().toUpperCase();
    if (!publicId) return;
    const token = turnstileToken();
    if (turnstileEnabled() && !token) {
      setError("Please complete the verification challenge below.");
      return;
    }
    setError(null);
    setLoading(true);

    try {
      const res = await fetch(`${options.apiUrl}/api/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(token ? { publicId, turnstileToken: token } : { publicId }),
      });

      if (res.status === 401) {
        setError(CODE_REFUSED);
        setLoading(false);
        return;
      }

      if (!res.ok) {
        setError("Something went wrong. Please try again.");
        setLoading(false);
        return;
      }

      const data: unknown = await res.json();
      if (!isValidClaimResponse(data)) {
        setError("Something went wrong. Please try again.");
        setLoading(false);
        return;
      }
      options.onClaimed(data);
    } catch {
      setError("Could not connect. Please check your connection.");
      setLoading(false);
    }
  }

  function handleSubmit(e: Event) {
    e.preventDefault();
    void submitCode(code());
  }

  function reset() {
    setCode("");
    setError(null);
    setLoading(false);
    setTurnstileToken(null);
  }

  onSettled(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const prefill = url.searchParams.get("code");
    if (prefill && !options.result()) {
      setCode(prefill.trim().toUpperCase());
      url.searchParams.delete("code");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      void submitCode(prefill);
    }
  });

  return {
    code,
    setCode,
    loading,
    error,
    codeRefused,
    turnstileToken,
    setTurnstileToken,
    handleSubmit,
    reset,
  };
}
