const t0 = Number(process.env["E2E_CLOCK_T0"]);
const r0 = Number(process.env["E2E_CLOCK_R0"]);

if (Number.isFinite(t0) && Number.isFinite(r0)) {
  const NativeDate = globalThis.Date;
  const nativeNow = NativeDate.now.bind(NativeDate);
  const now = () => t0 + (nativeNow() - r0);

  globalThis.Date = new Proxy(NativeDate, {
    construct(target, args, newTarget) {
      const resolved = args.length === 0 ? [now()] : args;
      return Reflect.construct(target, resolved, newTarget);
    },
    apply() {
      return new NativeDate(now()).toString();
    },
    get(target, prop) {
      return prop === "now" ? now : target[prop];
    },
  });

  const NativeTemporal = globalThis.Temporal;
  if (NativeTemporal !== undefined) {
    const { Instant, Now } = NativeTemporal;
    const zoned = (timeZone) =>
      Instant.fromEpochMilliseconds(now()).toZonedDateTimeISO(timeZone ?? Now.timeZoneId());
    Now.instant = () => Instant.fromEpochMilliseconds(now());
    Now.zonedDateTimeISO = zoned;
    Now.plainDateTimeISO = (timeZone) => zoned(timeZone).toPlainDateTime();
    Now.plainDateISO = (timeZone) => zoned(timeZone).toPlainDate();
    Now.plainTimeISO = (timeZone) => zoned(timeZone).toPlainTime();
  }
}
