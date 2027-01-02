import { loopbackOrigin } from "./loopback-origin";
import type { SupportBinding } from "./support-worker";

/** The binding over the local Musubi support Worker `SUPPORT_HTTP_URL` names; `null` when it is unset or blank. */
export function localSupportBinding(env: {
  readonly SUPPORT_HTTP_URL?: string | undefined;
}): SupportBinding | null {
  const origin = loopbackOrigin(
    "SUPPORT_HTTP_URL",
    env.SUPPORT_HTTP_URL,
    "a local Musubi support Worker",
    { portlessHosts: true },
  );
  if (origin === undefined) return null;

  const call = async <Answer>(
    method: keyof SupportBinding,
    ...input: Parameters<SupportBinding[keyof SupportBinding]>
  ): Promise<Answer> => {
    const response = await fetch(`${origin}/cire/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (!response.ok) {
      throw new Error(`local Musubi support Worker: ${method} answered ${response.status}`);
    }
    return (await response.json()) as Answer;
  };

  return {
    open: (input) => call("open", input),
    openSignedOut: (input) => call("openSignedOut", input),
    status: () => call("status"),
    list: (input) => call("list", input),
    read: (input) => call("read", input),
    writeAgain: (input) => call("writeAgain", input),
    close: (input) => call("close", input),
    unread: (input) => call("unread", input),
    forgetPeople: (input) => call("forgetPeople", input),
    forgetSubjects: (input) => call("forgetSubjects", input),
  };
}
