import { startBridge } from "./bridge";
import { readConfig } from "./config";
import { type LocalSupport, startLocalSupport } from "./runner";

const say = (line: string) => {
  process.stderr.write(`local-support: ${line}\n`);
};

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const config = (() => {
  try {
    return readConfig(process.env);
  } catch (error) {
    say(`refused to start: ${reasonOf(error)}`);
    process.exit(1);
  }
})();

const { applied, inbox } = await (async () => {
  const started = Promise.withResolvers<LocalSupport>();
  const variables = config.variablesOn(startBridge(started.promise, config.port).port);
  const support = await startLocalSupport(variables, {
    stateDir: config.stateDir,
    onOutput: (text) => {
      process.stderr.write(text);
    },
  });
  started.resolve(support);
  return { applied: support.applied, inbox: variables.SUPPORT_INBOX_ORIGIN };
})().catch((error: unknown) => {
  say(`failed to start: ${reasonOf(error)}`);
  say(`if its database is at fault, start again without it: remove ${config.stateDir}`);
  process.exit(1);
});

say(`the local Musubi support Worker, open to you as its owner, on ${inbox}`);
say(`migrations applied this start: ${applied.length === 0 ? "none" : applied.join(", ")}`);
say(`its database is kept in ${config.stateDir}`);
