const { Now } = globalThis.Temporal;
const methods = [
  "instant",
  "timeZoneId",
  "zonedDateTimeISO",
  "plainDateTimeISO",
  "plainDateISO",
  "plainTimeISO",
];
const originals = Object.fromEntries(methods.map((name) => [name, Now[name].bind(Now)]));
Object.defineProperty(globalThis.Temporal, "Now", {
  get: () => ({ ...originals }),
  configurable: true,
});
