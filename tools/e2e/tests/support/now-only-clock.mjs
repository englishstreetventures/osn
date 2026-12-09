const t0 = Number(process.env["E2E_CLOCK_T0"]);
const r0 = Number(process.env["E2E_CLOCK_R0"]);
const nativeNow = Date.now.bind(Date);
Date.now = () => t0 + (nativeNow() - r0);
