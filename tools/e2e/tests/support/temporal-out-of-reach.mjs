const { Now } = globalThis.Temporal;
const methods = (
  process.env["TEMPORAL_NOW_OUT_OF_REACH"] ??
  "instant,timeZoneId,zonedDateTimeISO,plainDateTimeISO,plainDateISO,plainTimeISO"
).split(",");
for (const name of methods) {
  const original = Now[name].bind(Now);
  Object.defineProperty(Now, name, { get: () => original, set: () => {}, configurable: true });
}
