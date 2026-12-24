import type { AiBinding } from "./ai-worker";
import { loopbackOrigin } from "./loopback-origin";

/** The binding over the local Musubi AI Worker `AI_HTTP_URL` names; `null` when it is unset or blank. */
export function localAiBinding(env: {
  readonly AI_HTTP_URL?: string | undefined;
}): AiBinding | null {
  const origin = loopbackOrigin("AI_HTTP_URL", env.AI_HTTP_URL, "a local Musubi AI Worker", {
    portlessHosts: true,
  });
  if (origin === undefined) return null;

  const call = async <Answer>(
    method: keyof AiBinding,
    input: Parameters<AiBinding[keyof AiBinding]>[0],
  ): Promise<Answer> => {
    const response = await fetch(`${origin}/cire/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([input]),
    });
    if (!response.ok) {
      throw new Error(`local Musubi AI Worker: ${method} answered ${response.status}`);
    }
    return (await response.json()) as Answer;
  };

  return {
    run: (input) => call("run", input),
    whoPays: (input) => call("whoPays", input),
    endLoans: (input) => call("endLoans", input),
    forgetGroup: (input) => call("forgetGroup", input),
  };
}
