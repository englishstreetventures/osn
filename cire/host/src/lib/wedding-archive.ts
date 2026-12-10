import type { AuthFetch } from "@shared/rp-auth";
import { type Accessor, type Setter } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "./api";
import { downloadBlob } from "./download";
import { createSharedSignal } from "./shared-signal";

/** Why a download saved nothing. */
export type ArchiveFailure = "forbidden" | "notFound" | "limit" | "server" | "network" | "cut";

/** Where one wedding's download is. */
export type ArchiveState =
  | { phase: "idle" }
  | { phase: "preparing"; received: number }
  | { phase: "ready"; fileName: string; size: number }
  | { phase: "failed"; reason: ArchiveFailure };

const archiveFileName = (slug: string): string => `cire-wedding-${slug}.zip`;

const END_RECORD_SIZE = 22;
const END_RECORD_SIGNATURE = [0x50, 0x4b, 0x05, 0x06] as const;

async function endsLikeAZip(blob: Blob): Promise<boolean> {
  if (blob.size < END_RECORD_SIZE) return false;
  const tail = new Uint8Array(await blob.slice(blob.size - END_RECORD_SIZE).arrayBuffer());
  return END_RECORD_SIGNATURE.every((byte, i) => tail[i] === byte);
}

function failureFor(status: number): ArchiveFailure {
  switch (status) {
    case 403:
      return "forbidden";
    case 404:
      return "notFound";
    case 429:
      return "limit";
    default:
      return "server";
  }
}

const PART_BYTES = 8 * 1024 * 1024;

async function readArchive(res: Response, onProgress: (received: number) => void): Promise<Blob> {
  const parts: Blob[] = [];
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  let pending = 0;
  if (res.body) {
    const reader = res.body.getReader();
    let received = 0;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- a stream is read one chunk at a time
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      pending += value.byteLength;
      received += value.byteLength;
      if (pending >= PART_BYTES) {
        parts.push(new Blob(chunks));
        chunks = [];
        pending = 0;
      }
      onProgress(received);
    }
  }
  parts.push(new Blob(chunks));
  return new Blob(parts, { type: "application/zip" });
}

type Outcome =
  | { ok: true; fileName: string; size: number }
  | { ok: false; reason: ArchiveFailure | "expired" };

async function download(
  authFetch: AuthFetch,
  weddingId: string,
  slug: string,
  onProgress: (received: number) => void,
): Promise<Outcome> {
  let res: Response;
  try {
    res = await authFetch(apiUrl(weddingPath(weddingId, "/archive")), { method: "POST" });
  } catch (err) {
    return { ok: false, reason: isAuthExpired(err) ? "expired" : "network" };
  }
  if (!res.ok) return { ok: false, reason: failureFor(res.status) };

  let archive: Blob;
  try {
    archive = await readArchive(res, onProgress);
  } catch {
    return { ok: false, reason: "cut" };
  }
  if (!(await endsLikeAZip(archive))) return { ok: false, reason: "cut" };

  const fileName = archiveFileName(slug);
  downloadBlob(fileName, archive);
  return { ok: true, fileName, size: archive.size };
}

interface Entry {
  state: Accessor<ArchiveState>;
  setState: Setter<ArchiveState>;
}

const entries = new Map<string, Entry>();

function entryFor(weddingId: string): Entry {
  let entry = entries.get(weddingId);
  if (!entry) {
    const [state, setState] = createSharedSignal<ArchiveState>({ phase: "idle" });
    entry = { state, setState };
    entries.set(weddingId, entry);
  }
  return entry;
}

/** The subscribing read of one wedding's download. */
export function weddingArchiveState(weddingId: string): Accessor<ArchiveState> {
  return entryFor(weddingId).state;
}

/**
 * Download the wedding and save it, unless a download of it is already
 * running. A signed-out owner goes to sign in. Nothing is retried: a refusal,
 * the limit's included, waits for the owner to press again.
 */
export async function startWeddingArchive(
  authFetch: AuthFetch,
  weddingId: string,
  slug: string,
): Promise<void> {
  const { state, setState } = entryFor(weddingId);
  if (state().phase === "preparing") return;
  setState({ phase: "preparing", received: 0 });
  const outcome = await download(authFetch, weddingId, slug, (received) =>
    setState({ phase: "preparing", received }),
  );
  if (outcome.ok) {
    setState({ phase: "ready", fileName: outcome.fileName, size: outcome.size });
  } else if (outcome.reason === "expired") {
    setState({ phase: "idle" });
    redirectToLogin();
  } else {
    setState({ phase: "failed", reason: outcome.reason });
  }
}

const KB = 1000;
const MB = 1000 * KB;

const NO_BREAK = "\u00a0";

/**
 * A size as a file manager shows it, in decimal units: whole kilobytes under a
 * megabyte, never "0 KB", and megabytes to one place from where the kilobytes
 * would round to 1000.
 */
export function formatBytes(bytes: number): string {
  if (bytes < MB - KB / 2) return `${Math.max(1, Math.round(bytes / KB))}${NO_BREAK}KB`;
  return `${(bytes / MB).toFixed(1)}${NO_BREAK}MB`;
}
