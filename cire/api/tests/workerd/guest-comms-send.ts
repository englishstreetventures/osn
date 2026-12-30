import { emailSuppressions, families, guests, weddings } from "@cire/db";
import type { D1Database } from "@cloudflare/workers-types";
import { insertManyViaJsonEach } from "@shared/db-utils";
import { Temporal } from "@shared/temporal";

import { createD1Db } from "../../src/db";
import { DDL } from "../../src/db/setup";
import { hashGuestEmail, mailboxKey } from "../../src/services/email-suppression";
import { ddlStatements } from "../test-helpers/ddl-statements";
import {
  Miniflare,
  type Request as MiniflareRequest,
  Response as MiniflareResponse,
} from "../test-helpers/miniflare";
import type { SendReport } from "./fixtures/guest-comms-send.worker";

/** The secret the fixture seals its links with. */
export const LINK_SECRET = "guest-link-secret-for-workerd-0123456789";

/** One email as the stubbed Resend received it. */
export interface PostedEmail {
  readonly to: readonly string[];
  readonly text: string;
}

const PACKAGE = `${import.meta.dirname}/../..`;

async function bundle(): Promise<{ script: string; date: string; flags: string[] }> {
  const { compatibility_date: date, compatibility_flags: flags } = Bun.TOML.parse(
    await Bun.file(`${PACKAGE}/wrangler.toml`).text(),
  ) as { compatibility_date: string; compatibility_flags: string[] };
  const outdir = `${PACKAGE}/.wrangler/guest-comms-send`;
  const config = `${outdir}/wrangler.json`;
  await Bun.write(
    config,
    JSON.stringify({
      name: "guest-comms-send",
      main: `${import.meta.dirname}/fixtures/guest-comms-send.worker.ts`,
      compatibility_date: date,
      compatibility_flags: flags,
    }),
  );
  const build = Bun.spawnSync(
    [
      "bunx",
      "wrangler",
      "deploy",
      "--dry-run",
      "--minify",
      "--config",
      config,
      "--outdir",
      `${outdir}/dist`,
    ],
    { cwd: PACKAGE, stdout: "pipe", stderr: "pipe" },
  );
  if (build.exitCode !== 0) throw new Error(`wrangler build failed: ${build.stderr.toString()}`);
  return { script: `${outdir}/dist/guest-comms-send.worker.js`, date, flags };
}

/**
 * `guestCommsService.send` on workerd, under cire-api's compatibility date and
 * flags, over Miniflare's D1 and the real Resend transport. Its requests to
 * Resend are answered here, each address accepted, and kept in `posted`. `seed`
 * makes a wedding of `seats` guests, two to a household, each with an address
 * no other wedding has, unsubscribed unless `mailed`, and `send` mails all of it. With `inspect`, the Worker takes a
 * debugger.
 */
export async function bootGuestCommsSend(options: { readonly inspect?: boolean } = {}) {
  const posted: PostedEmail[][] = [];
  const { script, date, flags } = await bundle();
  const mf = new Miniflare({
    modules: true,
    scriptPath: script,
    compatibilityDate: date,
    compatibilityFlags: flags,
    d1Databases: { DB: "guest-comms-send" },
    bindings: { LINK_SECRET },
    ...(options.inspect === true && { inspectorPort: 0 }),
    outboundService: async (request: MiniflareRequest) => {
      posted.push((await request.json()) as PostedEmail[]);
      return MiniflareResponse.json({ data: [] });
    },
  });
  const d1 = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const statement of ddlStatements(DDL)) await d1.prepare(statement).run();
  const db = createD1Db(d1);

  async function seed(weddingId: string, seats: number, mailed: boolean): Promise<void> {
    const now = Temporal.Now.instant();
    const stamps = { createdAt: now, updatedAt: now };
    await db
      .insert(weddings)
      .values({ id: weddingId, slug: weddingId, displayName: "Ama & Jonah", ...stamps });
    await db.run(
      insertManyViaJsonEach(
        families,
        Array.from({ length: Math.ceil(seats / 2) }, (_, i) => ({
          id: `fam_${weddingId}_${i}`,
          weddingId,
          publicId: `${weddingId}-${i}`,
          familyName: `Family ${i}`,
          ...stamps,
        })),
      ),
    );
    const rows = await Promise.all(
      Array.from({ length: seats }, async (_, i) => {
        const email = `guest${i}.${weddingId}@example.test`;
        return {
          id: `${weddingId}-${crypto.randomUUID()}`,
          familyId: `fam_${weddingId}_${Math.floor(i / 2)}`,
          firstName: `Guest ${i}`,
          email,
          emailHash: await hashGuestEmail(weddingId, email),
          emailSource: "organiser_attested" as const,
          emailConsentAt: now,
          ...stamps,
        };
      }),
    );
    for (let i = 0; i < rows.length; i += 250) {
      const some = rows.slice(i, i + 250);
      await db.run(insertManyViaJsonEach(guests, some));
      if (mailed) continue;
      await db.run(
        insertManyViaJsonEach(
          emailSuppressions,
          some.map((row) => ({
            id: `sup_${row.id}`,
            weddingId,
            emailHash: mailboxKey(row.emailHash),
            reason: "unsubscribed" as const,
            createdAt: now.subtract({ minutes: 1 }),
          })),
        ),
      );
    }
  }

  async function send(weddingId: string): Promise<SendReport> {
    const res = await mf.dispatchFetch(`https://send.example.test/?wedding=${weddingId}`);
    if (res.status !== 200) throw new Error(`the send answered ${res.status}: ${await res.text()}`);
    return (await res.json()) as SendReport;
  }

  return { mf, posted, seed, send };
}
