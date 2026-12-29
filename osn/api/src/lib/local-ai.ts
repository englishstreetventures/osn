import type { AiAccountBinding } from "../services/ai-account";
import { loopbackOrigin } from "./loopback-origin";

/** The binding over the local Musubi AI Worker `AI_HTTP_URL` names; `null` when it is unset or blank. */
export function localAiBinding(env: {
  readonly AI_HTTP_URL?: string | undefined;
}): AiAccountBinding | null {
  const origin = loopbackOrigin("AI_HTTP_URL", env.AI_HTTP_URL, "a local Musubi AI Worker");
  if (origin === null) return null;

  const call = async <Answer>(
    method: keyof AiAccountBinding,
    ...args: readonly object[]
  ): Promise<Answer> => {
    const response = await fetch(`${origin}/account/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      throw new Error(`local Musubi AI Worker: ${method} answered ${response.status}`);
    }
    return (await response.json()) as Answer;
  };

  return {
    openWallet: (input) => call("openWallet", input),
    approve: (input) => call("approve", input),
    forget: (input) => call("forget", input),
    exportRows: (input) => call("exportRows", input),
    tidy: () => call("tidy"),
    health: () => call("health"),
  };
}
