import { startBridge } from "./bridge";
import { readConfig } from "./config";
import { startLocalAi } from "./runner";

const say = (line: string) => {
  process.stderr.write(`local-ai: ${line}\n`);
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

const { applied, url } = await (async () => {
  const worker = await startLocalAi(
    {},
    {
      stateDir: config.stateDir,
      answersProbes: true,
      onOutput: (text) => {
        process.stderr.write(text);
      },
    },
  );
  try {
    return { applied: worker.applied, url: startBridge(worker, config.port).url };
  } catch (error) {
    await worker.stop();
    throw error;
  }
})().catch((error: unknown) => {
  say(`failed to start: ${reasonOf(error)}`);
  say(`if its database is at fault, start again without it: remove ${config.stateDir}`);
  process.exit(1);
});

say(`the local Musubi AI Worker, with a stand-in for the model, on ${url}`);
say(`migrations applied this start: ${applied.length === 0 ? "none" : applied.join(", ")}`);
say(`its database is kept in ${config.stateDir}`);
