import { crc32 } from "node:zlib";

import { Zip, type ZipInputFile } from "fflate";

/** Gathers what fflate emits during one call, so each call hands back its own bytes. */
export class StoredZip {
  private readonly zip: Zip;
  private chunks: Uint8Array[] = [];
  private failure: Error | null = null;

  constructor() {
    this.zip = new Zip((err, chunk) => {
      if (err) this.failure = err;
      else this.chunks.push(chunk);
    });
  }

  /** Adds `bytes` as the entry `name`, last modified at `mtime` (epoch ms); answers the bytes the archive gained. */
  add(name: string, bytes: Uint8Array, mtime: number): Uint8Array[] {
    const data =
      bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : new Uint8Array(bytes);
    const entry: ZipInputFile = {
      filename: name,
      size: data.byteLength,
      crc: crc32(data) >>> 0,
      compression: 0,
      mtime,
    };
    this.zip.add(entry);
    entry.ondata?.(null, data, true);
    return this.take();
  }

  /** Writes the central directory; answers the archive's last bytes. */
  end(): Uint8Array[] {
    this.zip.end();
    return this.take();
  }

  private take(): Uint8Array[] {
    if (this.failure) throw this.failure;
    const out = this.chunks;
    this.chunks = [];
    return out;
  }
}
