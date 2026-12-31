import type { SupportBinding } from "../services/support-account";
import { loopbackOrigin } from "./loopback-origin";

/** The binding over the local Musubi support Worker `SUPPORT_HTTP_URL` names; `null` when it is unset or blank. */
export function localSupportBinding(env: {
  readonly SUPPORT_HTTP_URL?: string | undefined;
}): SupportBinding | null {
  const origin = loopbackOrigin(
    "SUPPORT_HTTP_URL",
    env.SUPPORT_HTTP_URL,
    "a local Musubi support Worker",
  );
  if (origin === null) return null;

  const call = async <Answer>(
    method: keyof SupportBinding,
    ...args: readonly object[]
  ): Promise<Answer> => {
    const response = await fetch(`${origin}/musubi/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      throw new Error(`local Musubi support Worker: ${method} answered ${response.status}`);
    }
    return (await response.json()) as Answer;
  };

  return {
    forget: (input) => call("forget", input),
    exportRows: (input) => call("exportRows", input),
    tidy: () => call("tidy"),
    health: () => call("health"),
  };
}
