import "../implementation/workerd";

/**
 * The default module's clock read, which in a Worker reads workerd's own
 * `Temporal.Now` on every call. Workers take this module: like
 * `@shared/temporal` there, loading it throws in a Worker without the
 * `temporal` compatibility flag, so Cloudflare refuses the upload.
 */
export { epochMilliseconds } from "./default";
