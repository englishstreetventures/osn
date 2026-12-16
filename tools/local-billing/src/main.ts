import { ConfigRefused, readConfig } from "./config";

const say = (line: string) => {
  process.stderr.write(`local-billing: ${line}\n`);
};

const config = (() => {
  try {
    return readConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigRefused) {
      say(`refused to start: ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
})();

const { startLocalBilling } = await import("./runner");
const billing = await startLocalBilling(config).catch((error: unknown) => {
  say(`failed to start: ${error instanceof Error ? error.message : String(error)}`);
  say(`to start again from an empty database, remove ${config.stateDir}`);
  process.exit(1);
});
say(`the local billing Worker on ${billing.url}`);
say(
  `migrations applied this boot: ${billing.applied.length === 0 ? "none" : billing.applied.join(", ")}`,
);
say(`state in ${config.stateDir}; cron ${config.cron ? "every 15 minutes" : "off"}`);
say(
  `purchase changes ${config.eventsUrl === null ? "kept in /__local/events alone" : `posted to ${config.eventsUrl}`}`,
);

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void billing.stop().then(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
