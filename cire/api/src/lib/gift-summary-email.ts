import { EmailService, type SendEmailInput } from "@shared/email";
import type { RegistryGiftSummaryData } from "@shared/email/templates";
import { Effect } from "effect";

import { metricGiftSummaryUnmailed } from "../metrics";
import type { OrganiserEmailAnswer, OsnOrganiserEmailLookup } from "../services/osn-bridge";
import type { GiftSummaryNotice } from "../services/retention";
import { formatMinor } from "./money";

const reportUnanswered = (unmailed: number, weddings: number): Effect.Effect<void> =>
  Effect.logWarning("[gift-summary-email] osn-api did not answer for every owner").pipe(
    Effect.annotateLogs({ unmailed, weddings }),
    Effect.andThen(
      Effect.sync(() => {
        if (unmailed > 0) metricGiftSummaryUnmailed("lookup_failed", unmailed);
      }),
    ),
  );

function summaryEmailData(notice: GiftSummaryNotice): RegistryGiftSummaryData {
  const couple = notice.currency.toUpperCase();
  const { count, totals, gifts } = notice.summary.contributions;
  const ours = (currency: string) => currency.toUpperCase() === couple;
  return {
    weddingName: notice.weddingName,
    retainedFrom: notice.retainedFrom,
    sweptOn: notice.summary.sweptOn,
    giftCount: count,
    giftCurrency: couple,
    giftTotals: [
      ...totals.filter((t) => ours(t.currency)),
      ...totals.filter((t) => !ours(t.currency)),
    ].map((t) => ({
      currency: t.currency,
      total: formatMinor(t.amountMinor, t.currency),
      count: t.count ?? null,
    })),
    gifts: gifts.map((g) => ({
      on: g.on,
      amount: formatMinor(g.amountMinor, g.currency),
      otherCurrency: ours(g.currency) ? null : g.currency,
    })),
    giftsUnlisted: Math.max(0, count - gifts.length),
    listPurchased: notice.summary.claims.purchased,
    listReserved: notice.summary.claims.reserved,
  };
}

export function sendGiftSummaryEmails(
  notices: readonly GiftSummaryNotice[],
  lookup: OsnOrganiserEmailLookup,
): Effect.Effect<void, never, EmailService> {
  return Effect.gen(function* () {
    if (notices.length === 0) return;
    const emailSvc = yield* EmailService;

    const answer: OrganiserEmailAnswer = yield* Effect.tryPromise(() =>
      lookup([...new Set(notices.flatMap((n) => n.ownerOsnProfileIds))]),
    ).pipe(
      Effect.orElseSucceed(() => ({ answered: false, emails: new Map<string, string>() })),
      Effect.onInterrupt(() => reportUnanswered(notices.length, notices.length)),
    );

    const plans = notices.map((notice) => ({
      notice,
      recipients: new Set(
        notice.ownerOsnProfileIds.flatMap((id) => {
          const to = answer.emails.get(id);
          return to ? [to] : [];
        }),
      ),
    }));
    const unmailed = plans.filter((p) => p.recipients.size === 0).length;
    if (!answer.answered) {
      yield* reportUnanswered(unmailed, notices.length);
    } else if (unmailed > 0) {
      yield* Effect.sync(() => metricGiftSummaryUnmailed("no_address", unmailed));
    }
    const sends = plans.flatMap(({ notice, recipients }) => {
      if (recipients.size === 0) return [];
      const data = summaryEmailData(notice);
      return [...recipients].map((to) => ({
        weddingId: notice.weddingId,
        input: { template: "registry-gift-summary", to, data } satisfies SendEmailInput,
      }));
    });
    yield* Effect.annotateCurrentSpan({ recipients: sends.length, unmailed });
    if (sends.length === 0) return;

    if (emailSvc.sendBatch) {
      yield* emailSvc
        .sendBatch(sends.map((s) => s.input))
        .pipe(
          Effect.catchCause(() =>
            Effect.logWarning("[gift-summary-email] batch send failed — continuing").pipe(
              Effect.annotateLogs({ template: "registry-gift-summary", recipients: sends.length }),
            ),
          ),
        );
      return;
    }

    yield* Effect.forEach(
      sends,
      ({ weddingId, input }) =>
        emailSvc
          .send(input)
          .pipe(
            Effect.catchCause(() =>
              Effect.logWarning("[gift-summary-email] send failed — continuing").pipe(
                Effect.annotateLogs({ template: "registry-gift-summary", weddingId }),
              ),
            ),
          ),
      { concurrency: 4, discard: true },
    );
  }).pipe(
    Effect.catchCause(() =>
      Effect.logWarning("[gift-summary-email] summary delivery failed — sweep unaffected").pipe(
        Effect.annotateLogs({ reason: "defect" }),
      ),
    ),
    Effect.withSpan("cire.retention.sendGiftSummaryEmails"),
  );
}
