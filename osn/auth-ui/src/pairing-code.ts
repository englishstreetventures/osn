const PAIRING_CODE = /^\d{1,6}$/;

export function isPairingCode(value: string | undefined): value is string {
  return value !== undefined && PAIRING_CODE.test(value);
}
