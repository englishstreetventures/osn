import { resolve } from "node:path";

/** Repository root, from `tools/e2e/src/`. */
export const REPO_ROOT = resolve(import.meta.dirname, "../../..");

/** Everything a run writes. Wiped at the start of every run. */
export const ARTIFACT_DIR = resolve(REPO_ROOT, "e2e-artifacts");
export const RESULTS_FILE = resolve(ARTIFACT_DIR, "results.json");
/** One line for each flow that failed; `scripts/e2e-with-retry.sh` reads it. */
export const FAILED_FLOWS_FILE = resolve(ARTIFACT_DIR, "failed-flows.txt");
export const SCREENSHOT_DIR = resolve(ARTIFACT_DIR, "screenshots");
export const TRACE_DIR = resolve(ARTIFACT_DIR, "traces");
export const LOG_DIR = resolve(ARTIFACT_DIR, "logs");
export const STATE_DIR = resolve(ARTIFACT_DIR, "state");

function clockStart(value: string | undefined): number {
  if (value === undefined) return Date.parse("2026-10-01T00:00:00.000Z");
  if (!/^[0-9]+$/.test(value)) {
    throw new Error("E2E_REAL_CLOCK_T0 must be a whole number of epoch milliseconds");
  }
  return Number(value);
}
export const CLOCK_T0 = clockStart(process.env["E2E_REAL_CLOCK_T0"]);
export const CLOCK_T0_ISO = new Date(CLOCK_T0).toISOString();

/**
 * The sample wedding's RSVP deadline on the E2E stack (`CIRE_E2E_RSVP_DEADLINE`,
 * read by `cire/api/src/local.ts`). The in-memory seed sets none, and the
 * deadline the D1 seed carries never reaches this stack. Far past the suite
 * clock, so cire-api takes replies on every run; a flow that needs the invite
 * closed moves only the browser's clock, to `CIRE_RSVP_CLOSED_ISO`.
 */
export const CIRE_RSVP_DEADLINE = "2099-01-01";
/** A browser instant past `CIRE_RSVP_DEADLINE` (the end of that day in UTC). */
export const CIRE_RSVP_CLOSED_ISO = "2099-01-02T00:00:00.000Z";

/**
 * The gift-list wedding cire-api adds when the stack sets `CIRE_E2E_REGISTRY=1`
 * (`seedE2eGiftList` in `cire/api/src/db/setup.ts`, which these values copy):
 * on Gold, with a published list, one household of one, and the wedding's host
 * preview household. The locked flow checks that none of `gifts`, `headline`,
 * `message` or `intro` reaches a visitor without a claim; the claimed flow
 * checks that each of them reaches the household, so a value that drifts from
 * the seed fails that flow. `intro` is the gift section's own text in the
 * invite's copy, which a guest reads in place of `message`: the claimed flow
 * finds `message` in the signed-in answers and `intro` on the page.
 * `previewCode` is the host household's code, which "Preview invite" opens the
 * invitation with.
 *
 * `fund` is a cash fund on the same list, and the couple's settings take
 * money. The locked flow checks the fund absent without a claim. The claimed
 * and preview flows run against the stack's second cire-api, which holds a
 * Stripe key and no Connect webhook secret, so it could never record a gift
 * and offers no guest the fund or the money form; the claimed flow checks it
 * absent with a claim, and reads the fund's row from that server's database,
 * so a drifted value fails there.
 */
export const CIRE_GIFT_LIST = {
  slug: "gift-wedding",
  code: "TESTGFT-FIG-EE55",
  previewCode: "HOST-E2E00000000000000000000000000001",
  guestName: "Gil",
  gifts: ["Copper saucepan", "Stoneware mixing bowls", "A walk on the beach together"],
  /** The first gift's id, for a write a flow sends by hand. */
  firstGiftId: "reg_e2e_gift_0001",
  headline: "Our gift list",
  message: "Your being there is the gift. This list is here if you would like it.",
  intro: "We are saving for a trip to Japan.",
  fund: {
    id: "reg_e2e_gift_fund",
    title: "Honeymoon in Kyoto",
    description: "Trains, temples and a very good dinner.",
  },
} as const;

/**
 * The client address a flow's organiser claims from (TEST-NET-1, never routed).
 * The organiser previews from their own network, not the guests', so their
 * claim spends its own per-address window of cire-api's claim limit. The
 * stack's cire-api keeps a `cf-connecting-ip` the request sends
 * (`CIRE_E2E_CLIENT_ADDRESS`, `localClientAddress` in cire/api); any other
 * local cire-api replaces it with the socket peer.
 */
export const ORGANISER_ADDRESS = "192.0.2.10";

/**
 * The client address `musubi-account-deletion` reaches osn-api from
 * (TEST-NET-1, never routed). Every osn-api limiter that keys on the client
 * address — `/profiles/list` takes ten a minute — is shared by the whole run
 * from the suite's own address, and the Musubi flows run inside one minute:
 * this flow's sign-ins, step-ups and profile lists spend their own windows.
 * The stack's osn-api keeps a `cf-connecting-ip` the request sends
 * (`OSN_E2E_CLIENT_ADDRESS`, `keepSentClientAddress` in osn/api).
 */
export const ACCOUNT_DELETION_ADDRESS = "192.0.2.11";

/**
 * The client address `cire-remove-my-data` reaches osn-api from (TEST-NET-1,
 * never routed), for the same reason as {@link ACCOUNT_DELETION_ADDRESS}: its
 * token grants, profile lists and step-ups spend their own windows.
 */
export const CIRE_REMOVAL_ADDRESS = "192.0.2.12";

/**
 * The client address `musubi-step-up-email`'s phone, and its Musubi tab once
 * it loads the app, reach osn-api from (TEST-NET-1, never routed), for the same
 * reason as {@link ACCOUNT_DELETION_ADDRESS}: the phone's confirms and the
 * app's profile lists, token grants, step-ups and email change spend their own
 * windows.
 */
export const EMAIL_CHANGE_ADDRESS = "192.0.2.13";

/**
 * The client address `cire-guest-remove-data` reaches osn-api from (TEST-NET-1,
 * never routed), for the same reason as {@link ACCOUNT_DELETION_ADDRESS}: its
 * token grants and step-up spend their own windows, apart from
 * `cire-remove-my-data`'s.
 */
export const CIRE_GUEST_REMOVAL_ADDRESS = "192.0.2.14";

/**
 * The client address `cire-helper-scope`'s declined sign-in, and the two
 * sign-ins after it, reach cire-api's OIDC legs and osn-api from (TEST-NET-1, never
 * routed). The other six organiser sign-ins spend twelve of cire-api's
 * fifteen redirect legs a minute from the suite's own address, so the
 * decline's two legs, its `/authorize` and `/authorize/decline`, and the two
 * sign-ins after it spend their own windows.
 */
export const CIRE_DECLINE_ADDRESS = "192.0.2.15";

/**
 * The fixed ports `PORTLESS=0` uses. Written out rather than imported because
 * Playwright loads this file under Node, which cannot run a workspace package's
 * TypeScript; `tests/config.test.ts` holds them equal to `DEV_APPS` in
 * `@shared/dev-urls`.
 */
export const PORTS = {
  osnApi: 4000,
  pulseApi: 3001,
  cireApi: 8787,
  musubi: 1422,
  pulseWeb: 1420,
  cireInvites: 4321,
  cireHost: 4322,
  cireLanding: 4323,
  cireVendor: 4326,
  /** The Resend stand-in osn-api sends OTP mail to. Not a dev app. */
  mail: 4590,
  /** The Stripe stand-in every cire-api Stripe call goes to. Not a dev app. */
  stripe: 4591,
  /**
   * The mail provider stand-in for the browser Email Verification API: its
   * DNS-over-HTTPS answers, metadata and keys (`src/issuer.ts`). Not a dev app.
   */
  issuer: 4592,
  /**
   * A second osn-api with the Email Verification API flag on, its own
   * database and its own limiter windows. Musubi reaches it only in the flows
   * that call `throughEmailVerificationApi`. Not a dev app.
   */
  osnApiEvt: 4593,
  /**
   * A second cire-api with a Stripe key and no Connect webhook secret, its own
   * database and its own limiter windows: a deployment that must offer guests
   * no money gift. The browser reaches it only in the flows that call
   * `throughKeyOnlyCireApi`. Not a dev app.
   */
  cireApiKeyOnly: 4594,
  /** Cire's billing Worker, run locally (`tools/local-billing`): cire-api's and osn-api's `BILLING` calls go to it. */
  billing: 8790,
  /** Musubi's support Worker, run locally (`tools/local-support`): the owner's inbox, and the calls `src/support.ts` makes. */
  support: 8792,
  /** The zap-api stand-in cire-api's vendor chat calls go to (`src/zap.ts`). Not a dev app. */
  zap: 4596,
} as const;

export type AppName = keyof typeof PORTS;

export const ORIGINS: Record<AppName, string> = Object.fromEntries(
  Object.entries(PORTS).map(([name, port]) => [name, `http://localhost:${port}`]),
) as Record<AppName, string>;

/**
 * Cloudflare's Turnstile test sitekey that always passes and shows a visible
 * widget. The stack's Musubi build carries it, so its forms render Turnstile;
 * the fixtures answer for Turnstile's script and frame, and osn-api, holding no
 * secret, checks no token.
 */
export const TURNSTILE_TEST_SITEKEY = "1x00000000000000000000AA";

/** Turnstile's script and frame host, where the fixtures' stand-in answers. */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** The Resend key the stack's osn-api and cire-api send to the mail stand-in with; never real. */
export const E2E_RESEND_KEY = "re_e2e_local";

/**
 * The Connect webhook's secret: cire-api checks a gift event's signature with
 * it, and the Stripe stand-in signs a connected account's events with it.
 * Local only.
 */
export const STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_e2e_connect_not_a_real_secret";

/** Names the request log uses for each API origin. Only these are recorded. */
export const API_LABELS = {
  [ORIGINS.osnApi]: "osn-api",
  [ORIGINS.osnApiEvt]: "osn-api-evt",
  [ORIGINS.pulseApi]: "pulse-api",
  [ORIGINS.cireApi]: "cire-api",
  [ORIGINS.cireApiKeyOnly]: "cire-api-key-only",
} satisfies Record<string, string>;

/**
 * The keepalive a realtime socket sends and the hub answers, and how often the
 * socket sends it (`PING`, `PONG` and `PING_INTERVAL_MS` in `@shared/realtime`),
 * which the `flow` fixture's hub stand-in speaks. Written out for Node, as
 * `PORTS` is. `cire-checklist-starter` fails if the ping word differs from the
 * protocol's or the protocol's interval grows past this one: the stand-in then
 * sees no ping in the interval that flow runs its page clock through.
 * The pong word mirrors `TopicHub`; the client takes any frame as an answer.
 */
export const REALTIME_KEEPALIVE = { ping: "ping", pong: "pong", intervalMs: 25_000 } as const;

export const DB_FILES = {
  osn: resolve(STATE_DIR, "osn.db"),
  osnEvt: resolve(STATE_DIR, "osn-evt.db"),
  pulse: resolve(STATE_DIR, "pulse.db"),
  cire: resolve(STATE_DIR, "cire.db"),
  cireKeyOnly: resolve(STATE_DIR, "cire-key-only.db"),
} as const;

/** Shared by osn-api and pulse-api so pulse can register its ARC key. Local only. */
export const INTERNAL_SERVICE_SECRET = "e2e-internal-service-secret-not-a-real-secret";

/**
 * Shared by osn-api, pulse-api and cire-api: the MAC on osn-api's ARC key ids
 * held for that alone, so the deletion and export flows run with every app
 * checking it. Local only.
 */
export const OSN_ARC_KID_SECRET = "e2e-osn-arc-kid-secret-not-a-real-secret";

/**
 * osn-api's operator bearer, for the change notice (`musubi-change-notice`)
 * and the display-name run (`musubi-display-name-sweep`): at least 32
 * characters, as osn-api requires. Local only.
 */
export const CHANGE_NOTICE_SECRET = "e2e-change-notice-secret-not-a-real-secret";

/**
 * The registry the stack's osn-api sends change notices from, in place of the
 * one it ships, which holds only notices the owner approved
 * (`OSN_CHANGE_NOTICES_FILE`, read by osn-api's local entry alone).
 */
export const CHANGE_NOTICES_FILE = resolve(import.meta.dirname, "change-notices.json");

/**
 * Shared by osn-api and cire-api: what osn-api presents to end an account's
 * cire organiser sessions (`cire-registry-money`). Local only.
 */
export const CIRE_INTERNAL_REVOKE_SECRET = "e2e-cire-internal-revoke-secret-not-a-real-secret";

/** The Pulse relying party the seed registers with osn-api. */
export const PULSE_OIDC = {
  rowId: "oc_pulse_e2e",
  clientId: "cid_pulse_e2e",
  secret: "e2e-pulse-client-secret-not-a-real-secret",
  redirectUri: `${ORIGINS.pulseApi}/api/auth/oidc/callback`,
} as const;

/**
 * cire registered with osn-api as a first-party OIDC client, so an organiser
 * with an OSN session signs in to the portal with no consent screen. cire-api
 * reads the id and secret as `CIRE_OIDC_CLIENT_ID` / `CIRE_OIDC_CLIENT_SECRET`.
 */
export const CIRE_OIDC = {
  rowId: "oc_cire_e2e",
  clientId: "cid_cire_e2e",
  secret: "e2e-cire-client-secret-not-a-real-secret",
  redirectUri: `${ORIGINS.cireApi}/api/auth/oidc/callback`,
  /**
   * Where Musubi's Connected apps links to remove one's cire data: the
   * organiser portal's removal screen, as the musubi stack's dev seed builds
   * it (`cireManageDataUrl`, musubi/infra/src/manage-data-links.ts). osn-api answers it
   * because the stack gives its osn-api `CIRE_ORGANISER_ORIGIN`, the portal.
   */
  manageDataUrl: `${ORIGINS.cireHost}/#/remove-data`,
} as const;

/**
 * A third-party relying party the seed registers and no flow signs in to.
 * `musubi-passkey` opens its consent screen to read the "Third-party app" mark,
 * then leaves without deciding, so its redirect URI, on a host reserved for
 * examples, is never loaded. A public client: PKCE alone, no secret.
 */
export const THIRD_PARTY_OIDC = {
  rowId: "oc_third_party_e2e",
  clientId: "cid_third_party_e2e",
  name: "Elsewhere",
  redirectUri: "https://third-party.example/callback",
} as const;

/**
 * osn-api's dev sign-in (`GET /dev/login`, the form, local and dev tiers only, mounted
 * when this is set). It signs in as the fixed dev principal, whose profile id
 * owns cire's sample wedding (`DEV_OWNER_PROFILE_ID`) and the `CIRE_ORGANISER`
 * weddings below. Local only.
 */
export const DEV_LOGIN_SECRET = "e2e-dev-login-secret-not-a-real-secret";

/**
 * The organiser weddings cire-api adds when the stack sets
 * `CIRE_E2E_ORGANISER=1` (`seedE2eOrganiser` in `cire/api/src/db/setup.ts`,
 * which these values copy). Each is on Gold but `enquiries`, the three
 * `vendorBilling` weddings and the two `availability` ones, on Crimson, and the
 * two `upgrade` weddings and `seatingLocked`, on Ivory, and `envelope`'s three have no seat; `profileId`,
 * the profile osn-api's `/dev/login` signs in as, owns every other one and is
 * a helper on `runSheetHelper`. The co-hosts are bare profile ids but for the
 * dev profile and those in the removal and leaving weddings, who are real OSN
 * profiles: the portal shows a real one by name and any other by its id, and a
 * flow finds each person that way.
 */
export const CIRE_ORGANISER = {
  profileId: "usr_dev_bootstrap_owner",
  /** `profileId`'s handle and name (`DEV_PRINCIPAL` in
   *  osn/api/src/routes/auth/dev-login.ts). */
  handle: "dev_bootstrap",
  name: "Dev Bootstrap",
  /** The address osn-api's `/dev/login` gives `profileId`'s account, where
   *  cire-api's owner notices to it land (`DEV_PRINCIPAL` in
   *  osn/api/src/routes/auth/dev-login.ts). */
  email: "dev@seed.osn.dev",
  /**
   * Two Ivory weddings the dev profile owns alone, for buying Gold through the
   * Stripe stand-in: `bought` keeps its purchase and is granted Gold; `refunded`
   * is deleted while its checkout is open, so its payment is refunded.
   */
  upgrade: {
    bought: { weddingId: "wed_e2e_upgrade", name: "Upgrade Wedding" },
    refunded: { weddingId: "wed_e2e_upgrade_refund", name: "Refund Wedding" },
  },
  /** A wedding month, no events and an empty checklist, for the starter
   *  checklist. */
  checklist: {
    weddingId: "wed_e2e_checklist",
    weddingMonth: "2099-06",
    /** The starter's first item, due a year before the wedding month's 1st. */
    firstItem: {
      key: "agree-budget",
      title: "Agree on an overall budget",
      timeframeBucket: "12m",
      dueAt: "2098-06-01",
    },
  },
  /** One open task nobody holds, an editor and a viewer, and a comped
   *  `premium_templates` row, so its invite builder offers the Wax seal. */
  holders: {
    weddingId: "wed_e2e_holders",
    taskId: "tsk_e2e_holders_venue",
    taskTitle: "Book the venue",
    editor: { hostId: "whost_e2e_bea", profileId: "usr_e2e_bea" },
    viewer: { hostId: "whost_e2e_cal", profileId: "usr_e2e_cal" },
  },
  /** A helper who sees their own tasks on the run sheet. */
  scope: {
    weddingId: "wed_e2e_scope",
    helper: { hostId: "whost_e2e_dee", profileId: "usr_e2e_dee" },
  },
  /**
   * The day of 2026-10-01 in Sydney (+10:00 that day, so the suite's clock
   * starts at 10:00 there). Greet the celebrant is linked 40 minutes before the
   * Ceremony, so at 10:05 it is coming up; the Reception's run of show is
   * stored out of clock order, one item after midnight.
   */
  runSheet: {
    weddingId: "wed_e2e_runsheet",
    events: {
      ceremony: { id: "evt_e2e_rs_ceremony", name: "Ceremony", movedStart: "11:30" },
      reception: { id: "evt_e2e_rs_reception", name: "Reception" },
      brunch: { id: "evt_e2e_rs_brunch", name: "Brunch" },
    },
    tasks: {
      greet: { id: "tsk_e2e_rs_greet", title: "Greet the celebrant" },
      cake: { id: "tsk_e2e_rs_cake", title: "Set up the cake table" },
      hamper: { id: "tsk_e2e_rs_hamper", title: "Pack the hamper" },
      rings: { id: "tsk_e2e_rs_rings", title: "Bring the rings" },
      cards: { id: "tsk_e2e_rs_cards", title: "Order thank-you cards" },
    },
    ownerSeatId: "whost_e2e_runsheet_owner",
    /** A helper OSN has no profile for, so no name is ever known for them. */
    nameless: { hostId: "whost_e2e_fay", profileId: "usr_e2e_fay" },
    /** The Reception's run of show as the run sheet reads it. */
    receptionRunOfShow: [
      "6:30 pm Entrée",
      "12:15 am Last dance (after midnight)",
      "5:30 pm Doors close (after midnight)",
    ],
    /** The cake table's time once the Reception is removed and it is kept. */
    cakeFrozenAt: "2026-10-01T17:00:00+10:00",
  },
  /** The same day, where the dev profile is a helper seeing its own tasks. */
  runSheetHelper: {
    weddingId: "wed_e2e_rs_helper",
    seatId: "whost_e2e_rs_helper_me",
    /** An editor who holds nothing, mentioned in the notes of `programmes`. */
    mentioned: {
      hostId: "whost_e2e_rsh_keeper",
      profileId: "usr_e2e_keeper",
      handle: "e2e_keeper",
      name: "Keeper E2E",
    },
    owner: { hostId: "whost_e2e_gus", profileId: "usr_e2e_gus" },
    arrival: { id: "evt_e2e_rsh_arrival", name: "Guest arrival", runOfShow: "Welcome drinks" },
    speeches: { id: "evt_e2e_rsh_speeches", name: "Speeches", runOfShow: "Best man" },
    programmes: { id: "tsk_e2e_rsh_programmes", title: "Hand out programmes" },
    cue: { id: "tsk_e2e_rsh_cue", title: "Cue the speeches" },
  },
  /**
   * Money gifts on and a Stripe account that can charge, one cash fund and
   * two group gifts and nothing to reserve, unpublished. Its other owner,
   * Kit, connected the account, so the dev profile may read its status and
   * not open its onboarding links.
   */
  money: {
    weddingId: "wed_e2e_money",
    fundTitle: "Honeymoon fund",
    /** Past its $1,200 target: $1,400 from two households, one refund aside. */
    groupGift: { id: "reg_e2e_money_group", title: "Espresso machine" },
    accountId: "acct_e2e_money",
    connector: { hostId: "whost_e2e_kit", profileId: "usr_e2e_kit" },
  },
  /**
   * Two weddings the dev profile owns alone. On `from` it connected a Stripe
   * account that can charge, in AUD; `to` has no account, so its Money gifts
   * panel offers the dev profile that one — and not Money Wedding's, which Kit
   * connected.
   */
  shared: {
    from: { weddingId: "wed_e2e_shared_from", name: "Ceremony Wedding" },
    to: { weddingId: "wed_e2e_shared_to", name: "Party Wedding" },
    accountId: "acct_e2e_shared",
  },
  /**
   * A Gold wedding the dev profile owns alone, whose registry is open (a
   * settings row) and has no Stripe account: for connecting a Stripe account
   * the owner already has, through the Stripe stand-in.
   */
  oauth: { weddingId: "wed_e2e_oauth", name: "Garden Wedding" },
  /**
   * A Gold wedding with a published gift list and nothing on it, money gifts
   * on and an Express account that can charge and pays out in AUD, which Kit,
   * its second owner, connected: so the dev profile's other weddings are not
   * offered it. One household, Parkes, of one guest, Pia. The owner adds a cash
   * fund through the portal's form and Pia gives to it through the Stripe
   * stand-in (`tests/support/cire-fund-gift.ts`).
   */
  fund: {
    weddingId: "wed_e2e_fund",
    slug: "fund-wedding",
    accountId: "acct_e2e_fund",
    connector: { hostId: "whost_e2e_fund_kit", profileId: "usr_e2e_kit" },
    household: { familyId: "fam_e2e_fund", code: "PARKES-E2E-FD01", guestName: "Pia" },
  },
  /**
   * A Gold wedding whose Stripe account, which can charge and pays out in AUD,
   * the dev profile connected; it owns the wedding with Kit. The hosts panel
   * refuses its step-down and leave until it hands money gifts to Kit
   * (`tests/support/cire-payout-account.ts`).
   */
  handover: {
    weddingId: "wed_e2e_handover",
    accountId: "acct_e2e_handover",
    kit: { hostId: "whost_wed_e2e_handover_kit", profileId: "usr_e2e_kit" },
  },
  /**
   * A Gold wedding whose Stripe account Kit connected while an owner; Kit is
   * an editor now, so money gifts are closed and the dev profile, its one
   * owner, replaces the account with a new one through the Stripe stand-in.
   * Money gifts off.
   */
  absent: {
    weddingId: "wed_e2e_absent",
    accountId: "acct_e2e_absent",
    kit: { hostId: "whost_wed_e2e_absent_kit", profileId: "usr_e2e_kit" },
  },
  /**
   * A Gold wedding in June 2099, for counting what the portal reads as the
   * owner moves between views (`seedE2eCache` in cire/api/src/db/setup.ts): the
   * Ceremony and the Reception; household Alpha, Ada and Bo invited to both;
   * Ada attending the Ceremony, a change the owner has not seen; no tasks.
   */
  cache: {
    weddingId: "wed_e2e_cache",
    household: "Alpha",
    /** Alpha's claim code, which the guest list prints. */
    code: "TESTCACHE-ALP-0001",
    ada: "Ada",
    bo: "Bo",
    ceremony: "Ceremony",
    reception: "Reception",
    /** What the flow renames the Reception to on the Events page. */
    renamed: "Evening reception",
  },
  seating: {
    weddingId: "wed_e2e_seating",
    slug: "seating-wedding",
    eventId: "evt_e2e_seating_rec",
    planId: "spl_e2e_seating_1",
    planName: "Plan 1",
    /** The reception's two tables, and the name a flow gives a table it adds. */
    tables: { one: "Table 1", two: "Table 2", three: "Table 3" },
    party: { id: "evt_e2e_seating_party", name: "After party", table: "Front row" },
    /**
     * The reception's second plan, not in use: a real 12 × 8 m room with a
     * long table, a round one 60 cm behind it, a top table, a 4 × 3 m dance
     * floor level with the round table, and doors on the far wall, every one
     * at a stored place, so the floor shows one spacing problem.
     */
    hall: {
      plan: "Hall",
      room: "12 m × 8 m room",
      long: "Long table",
      round: "Table 3",
      top: "Top table",
      dance: "Dance floor",
      doors: "Doors",
      problem: "Under 1 m to walk between Long table and Table 3",
      /** A one-chair table the flow writes into Hall, too small for a party of two. */
      nook: "Nook",
    },
    ada: { guestId: "gst_e2e_seating_ada", name: "Ada Alpha" },
    bo: { guestId: "gst_e2e_seating_bo", name: "Bo Alpha" },
    cy: { guestId: "gst_e2e_seating_cy", name: "Cy Charlie" },
    /** Cy's household's second guest, invited to the Reception: the flow
     *  writes her in to seat the household in Hall, and deletes her after. */
    di: { guestId: "gst_e2e_seating_di", name: "Di Charlie", household: "fam_e2e_seating_charlie" },
    /**
     * What the flow asks about the Reception, and the plus-one Ada's household
     * names to answer. The words and versions are `@cire/dietary`'s: the box
     * the guest ticks, and what a reply with answers records. A reworded box
     * fails the flow here.
     */
    questions: {
      householdCode: "TESTSEAT-ALP-0001",
      meal: {
        prompt: "What would you like to eat?",
        options: ["Slow-roast lamb", "Barramundi", "Pumpkin pie"],
      },
      bus: { prompt: "Will your household take the bus home?" },
      plusOne: { firstName: "Pat", lastName: "Okafor" },
      consentWords:
        "I agree to any dietary requirements, meal choices and answers above — for Ada and Bo — being stored for this wedding and shared with the couple, their caterers and the venue. I confirm that Pat agreed to this too. See our privacy notice (opens in a new tab).",
      guestConsent: "2026-12-15",
      plusOneConsent: "inviter-2026-12-15",
      /** What the flow asks once the first two are retired, for a host to
       *  record Cy's answer to over the phone. */
      later: {
        prompt: "What would you like for lunch?",
        options: ["Roast chicken", "Garden risotto"],
      },
      cyDietary: "No shellfish",
      hostConsent: "organiser-2026-12-15",
    },
  },
  /**
   * One household: Gus with no address, and Hana with one she gave herself
   * on the invite. The organiser adds Gus's (`added`) in the guest editor.
   */
  emails: {
    weddingId: "wed_e2e_emails",
    household: "Tanaka",
    noAddress: "Gus",
    guestsOwn: { firstName: "Hana", address: "hana.own@e2e.test" },
    added: "gus.tanaka@e2e.test",
    /** Gus's address in the two sheets the flow previews; the second applies. */
    sheetAddresses: { first: "gus.first@e2e.test", second: "gus.second@e2e.test" },
    /** The household a later sheet adds and Change history's Revert takes away. */
    reverted: { household: "Ito", firstName: "Kai" },
    /**
     * The wedding has no events until the flow writes this one, last. `kept` is
     * added in the editor with nothing ticked; the sheet's household leaves
     * every event cell blank.
     */
    noEvent: {
      event: {
        id: "evt_e2e_emails_dinner",
        slug: "dinner",
        name: "Dinner",
        startAt: "2099-06-20T18:00:00+10:00",
      },
      kept: "Noa",
      sheet: { household: "Lind", guests: ["Ada", "Bo", "Cy", "Di", "Ed", "Flo"] },
    },
  },
  /**
   * On Gold, with one editor beside its owner, so one person counts. Two
   * households, Nguyen (whose code has been sent) and Patel, and two live
   * unlock codes of one use each: `gold`, which the wedding already holds, and
   * `crimson`, which raises it. `wrong` names no code. For reading the plan and
   * what is used of it, redeeming a code, re-minting the family codes and
   * deleting and restoring the wedding.
   */
  settings: {
    weddingId: "wed_e2e_settings",
    slug: "settings-wedding",
    name: "Settings Wedding",
    families: [
      { id: "fam_e2e_settings_nguyen", code: "NGUYEN-E2E-ST01" },
      { id: "fam_e2e_settings_patel", code: "PATEL-E2E-ST02" },
    ],
    codes: {
      gold: { id: "ulc_e2e_settings_gold", code: "e2e0-901d-0000-0001" },
      crimson: { id: "ulc_e2e_settings_crimson", code: "e2e0-c41f-0000-0002" },
      wrong: "0000-0000-0000-0000",
    },
  },
  /**
   * On Crimson, with three live directory listings. `open`, not in the wedding,
   * is owned by the organisation that made it in the vendor portal, with no
   * vendor profile on it; that organisation holds `vendor_pro` from the start
   * (`BILLING_ACTIVE_AT_BOOT`), so an enquiry to it opens a chat, and mints no
   * claim link. Nobody owns `waiting`, so an enquiry to it waits on the listing
   * and its address gets a claim link. `quoted` is claimed, and has answered
   * this wedding's enquiry with a $4,800 quote: its thread holds the vendor's
   * one message (`SEEDED_CHAT` in `src/zap.ts`).
   */
  enquiries: {
    weddingId: "wed_e2e_enquiries",
    name: "Enquiries Wedding",
    open: {
      listingId: "dir_e2e_enq_florals",
      orgId: "org_e2e_willow_fern",
      name: "Willow & Fern Florals",
      category: "florals",
    },
    waiting: {
      listingId: "dir_e2e_enq_cakes",
      name: "Marigold Cakes",
      category: "cake",
      email: "marigold@e2e.test",
    },
    quoted: {
      listingId: "dir_e2e_enq_strings",
      enquiryId: "enq_e2e_strings",
      name: "Harbour Strings",
      category: "music_entertainment",
      quotedMinor: 480_000,
    },
  },
  /**
   * Three Crimson weddings the dev profile owns alone, seated by another
   * profile, and one live listing, Lumen Photography, claimed by its vendor
   * and owned by its organisation, which holds `vendor_pro` when the run starts
   * (`BILLING_ACTIVE_AT_BOOT`).
   * From `email` the owner opens the composer while the vendor subscribes;
   * the subscription ends before Send, so the enquiry goes to the listing's
   * address as an email. From `told`, still unsubscribed, the composer says
   * so as it opens and the first Send goes by email. From `thread`, once the
   * vendor subscribes again, it opens a thread in the vendor chat stand-in.
   */
  vendorBilling: {
    email: { weddingId: "wed_e2e_vendor_billing", name: "Email Enquiry Wedding" },
    told: { weddingId: "wed_e2e_vendor_billing_told", name: "Told Enquiry Wedding" },
    thread: { weddingId: "wed_e2e_vendor_billing_after", name: "Thread Enquiry Wedding" },
    listing: {
      id: "dir_e2e_billing_lumen",
      name: "Lumen Photography",
      category: "photography",
      orgId: "org_e2e_lumen_photo",
      email: "lumen@e2e.test",
    },
  },
  /**
   * Two Crimson weddings the dev profile owns alone, one with two events in
   * different months and one with none, and a live listing owned by the
   * organisation `/dev/login` makes the dev profile an admin of. The calendar
   * starts with no day marked. The ceremony starts at 8am in Sydney, which is
   * still the day before in UTC. `undated` keeps its money in yen and has an
   * open enquiry to the listing, whose chat the Zap stand-in starts with
   * (`YEN_CHAT` in `src/zap.ts`).
   */
  availability: {
    dated: { weddingId: "wed_e2e_availability", name: "Two Day Wedding" },
    undated: {
      weddingId: "wed_e2e_availability_undated",
      name: "No Events Yet Wedding",
      enquiryId: "enq_e2e_bower",
    },
    /** Held somewhere, which no enquiry may tell a vendor. */
    ceremony: {
      name: "Garden Ceremony",
      day: "2027-03-06",
      venue: "Centennial House",
      street: "8 Kangaloon Road",
      map: "maps.example",
    },
    lunch: { name: "Long Lunch", day: "2027-04-10" },
    listing: {
      id: "dir_e2e_bower_marquees",
      name: "Bower Marquees",
      orgId: "org_dev_bootstrap",
      email: "bower@e2e.test",
    },
  },
  /**
   * On Crimson with the Wax seal envelope over a hero with a title, a subtitle
   * and a cropped image, for `cire-invite-envelope`; `cire-invite-first-paint`
   * opens `noneSlug` too. No seat and no household: the flows only open them as
   * a guest.
   */
  envelope: {
    weddingId: "wed_e2e_envelope",
    slug: "envelope-wedding",
    envelopeId: "wax-seal",
    heroTitle: "Envelope Wedding",
    /** The same envelope over a hero with a title and no image. */
    plainSlug: "plain-envelope-wedding",
    /** A shown hero and no envelope. */
    noneSlug: "no-envelope-wedding",
  },
  /** A wedding on Ivory that kept two seating plans: "Plan 1", in use, with
   *  Ada Alpha at Table 1, and "Garden", with Ada and Bo Alpha at Lawn. */
  seatingLocked: {
    weddingId: "wed_e2e_seating_locked",
    slug: "seating-locked",
    /** The locked Seating card's file, as the API names it. */
    fileName: "cire-seating-plans-seating-locked.csv",
    lines: [
      "Event,Plan,In Use,Table,Seat,Capacity,Guest,Household,RSVP",
      "Reception,Plan 1,Yes,Table 1,1,4,Ada Alpha,Alpha,Attending",
      "Reception,Garden,No,Lawn,1,6,Ada Alpha,Alpha,Attending",
      "Reception,Garden,No,Lawn,2,6,Bo Alpha,Alpha,Attending",
    ],
  },
} as const;

/**
 * An organisation `cire-registry-money` writes to osn-api's database once the
 * dev profile exists, with that profile as its admin, and takes away again when
 * its steps end. It holds `vendor_pro` from the start
 * (`BILLING_ACTIVE_AT_BOOT`), and `listing` is what the flow types into the
 * vendor portal as the organisation's first listing.
 */
export const VENDOR_ORG = {
  id: "org_e2e_long_table",
  handle: "e2e_long_table",
  name: "Long Table Org",
  membershipId: "orgm_e2e_long_table",
  listing: {
    name: "Long Table Catering",
    category: "catering",
    categoryLabel: "Catering",
    email: "longtable@e2e.test",
  },
} as const;

/**
 * The customer reference the billing Worker knows an organisation by, as
 * cire-api and osn-api build it: the OSN issuer's origin, a colon, the
 * organisation id (`cire/api/src/services/billing.ts`,
 * `osn/api/src/services/organisation-billing.ts`). The stack's cire-api trusts
 * the stack's osn-api, whose issuer is its own origin.
 */
export const billingRef = (orgId: string): string => `${ORIGINS.osnApi}:${orgId}`;

/**
 * The organisations the launcher subscribes to `vendor_pro` at the billing
 * Worker before any flow runs (`src/billing.ts`); every other organisation does not, so while the stack
 * enforces the vendor gate (`VENDOR_BILLING_ENFORCED`), an enquiry to a
 * listing it owns goes by email. Willow & Fern and `VENDOR_ORG` hold it, so an
 * enquiry the registry-money flow sends either of them opens a chat; so does
 * Lumen, until the flow ends its subscription.
 */
export const BILLING_ACTIVE_AT_BOOT: readonly string[] = [
  billingRef(CIRE_ORGANISER.enquiries.open.orgId),
  billingRef(CIRE_ORGANISER.vendorBilling.listing.orgId),
  billingRef(VENDOR_ORG.id),
];

/**
 * The wedding whose event was saved before the editor checked an event's name,
 * times and zone (`seedE2eLegacyEvent` in cire/api/src/db/setup.ts), and the
 * edits `cire-event-details.flow.ts` makes to it.
 */
export const CIRE_LEGACY_EVENT = {
  weddingId: "wed_e2e_legacy_event",
  legacyId: "evt_e2e_legacy",
  /** The values the seed stores on the legacy event. */
  stored: {
    name: "",
    start_at: "2026-11-14T15:00",
    end_at: "2026-11-14T17:00",
    timezone: "AEST",
  },
  otherId: "evt_e2e_legacy_reception",
  otherName: "Reception",
  /** The edit to the other event that saves around the legacy one. */
  address: "1 Garden Lane, Exampleville NSW 2001",
  /** The fix: a name, a zone that resolves, and the Start re-entered. */
  fixedName: "Welcome drinks",
  fixedZone: "Australia/Sydney",
  fixedStartTime: "16:00",
  /** The legacy event as the fix stores it: both times stamped from the zone. */
  fixed: {
    name: "Welcome drinks",
    start_at: "2026-11-14T16:00:00+11:00",
    end_at: "2026-11-14T17:00:00+11:00",
    timezone: "Australia/Sydney",
  },
} as const;

/**
 * The two weddings close to the guest-data sweep's three years from creation
 * (`seedE2eCreationBound` in cire/api/src/db/setup.ts), and what
 * `cire-event-details.flow.ts` reads and writes on them.
 */
export const CIRE_BOUND = {
  /** Created 2023-11-30 at noon UTC; its Ceremony's Start is a date alone. */
  weddingId: "wed_e2e_bound",
  displayName: "Undated Wedding",
  ceremonyId: "evt_e2e_bound_ceremony",
  ceremony: "Ceremony",
  /** The day its three years run out, as the portal prints it. */
  from: "30 November 2026",
  /** A creation time three years and a quarter before the suite's clock,
   *  epoch seconds (2023-07-01T12:00:00Z): past its bound. */
  pastCreatedAt: 1_688_212_800,
  /** The Start time the flow types into the Ceremony, and the Start it saves. */
  startTime: "15:00",
  fixedStartAt: "2027-02-06T15:00:00+11:00",
  /** No events, created 2023-12-10 at noon UTC. */
  emptyWeddingId: "wed_e2e_bound_empty",
  emptyDisplayName: "Eventless Wedding",
  emptyFrom: "10 December 2026",
} as const;

/**
 * The organiser's edits in `cire-event-details`: the sample wedding's Kitchen
 * Tea (`cire/db/seed/data/events.ts`) gains a venue name and a description, and
 * an event is added and deleted again. No other flow reads Kitchen Tea, and the
 * added event is gone before the flow ends, so the edits reach none of them.
 * `cire-soft-shapes` reads the first of `seeded`, the Catholic Ceremony, for
 * the event it records a reply on.
 */
export const CIRE_EVENT_EDIT = {
  weddingId: "wed_bootstrap",
  slug: "cire-wedding",
  event: "Kitchen Tea",
  address: "124 Sample Avenue, Exampleville NSW 2001",
  venueName: "The Glasshouse",
  /** Its city, in no address, venue or zone the flow uses, so the guest's page
   *  can be read for its name. */
  city: {
    typed: "broome",
    option: "Broome, Western Australia, Australia",
    shown: "Broome, Australia",
    name: "Broome",
    country: "AU",
  },
  /** The city of an event the flow adds and discards, the zone it brings, and a
   *  month that zone keeps summer time in, away from the suite's own day. */
  newEventCity: {
    typed: "london",
    option: "London, England, United Kingdom",
    shown: "London, United Kingdom",
    zone: "Europe/London",
    month: "July",
    clock: "United Kingdom time (GMT+1)",
  },
  description: "High tea on the lawn, then games; bring a hat.\nCars can park on Sample Lane.",
  /** The address the flow moves it to, on its own save. */
  movedAddress: "18 Glasshouse Walk, Exampleville NSW 2001",
  /** What the second save changes, so the venue name and description it
   *  carries are the ones the editor read back. */
  dressCode: "Garden party. Flat shoes for the lawn.",
  /** The run of show as typed into the form, out of time order. The flow
   *  then moves the second item up with the keyboard, so the organiser's
   *  order is Tea, Speeches, Games and the guest's time order Tea, Games,
   *  Speeches. */
  runOfShow: [
    { time: "17:15", label: "Speeches" },
    { time: "16:00", label: "Tea is poured" },
    { time: "16:45", label: "Garden games" },
  ],
  gettingThere:
    "Park on Sample Lane; the gate is on the left.\nThe lawn is step-free from the car park.",
  /** What the second save puts in its place, before the flow reverts it. */
  gettingThereChanged: "Park on Sample Lane.",
  /** The guest policy, as the form's selects name the presets. */
  children: "Adults only",
  plusOnes: "Welcome",
  policyNote: "Babes in arms are welcome.",
  /** The wedding's seeded events, in date order. */
  seeded: ["Catholic Ceremony", "Kitchen Tea", "Mehendi", "Hindu Ceremony", "Reception"],
  /** An event the flow adds, the day before every seeded one, and deletes at the end. */
  added: {
    name: "Welcome Drinks",
    day: "Friday 29 October 2027",
    time: "18:00",
    zone: "Australia/Sydney",
    startAt: "2027-10-29T18:00:00+11:00",
    dressCode: "Cocktail",
    /** What a co-host's sheet makes the dress code while its form is open. */
    dressCodeElsewhere: "Black tie",
    /** What that form holds meanwhile. */
    address: "The Rooftop, 9 Sample Lane, Sampletown NSW 2000",
  },
  /**
   * A seeded household invited to the Kitchen Tea that no other flow claims:
   * Eli, of TESTFOR. The flow allows Eli a plus-one and opens the invitation
   * as Eli's household, the one kind that is told plus-ones are welcome.
   * Eli is also the only guest of the Catholic Ceremony no flow replies for
   * there, and `cire-soft-shapes` needs him unanswered to record his reply.
   */
  allowedGuest: { code: "TESTFOR-JOY-DD44", firstName: "Eli" },
} as const;

/** Seeded cire guest: the first canonical family in `cire/db/seed/data/guests.ts`. */
export const CIRE_GUEST = {
  /** The sample wedding the family is invited to, which the dev profile owns. */
  weddingId: "wed_bootstrap",
  slug: "cire-wedding",
  code: "TESTONE-IVY-AA11",
  guestName: "Ada",
} as const;

/**
 * A second seeded cire household, for the after-the-deadline flow: Nori, a
 * household of one, invited to the Catholic and Hindu ceremonies. Not Ada's,
 * so `cire-rsvp` still finds Ada with no reply on file, whichever flow runs
 * first.
 */
export const CIRE_LATE_GUEST = {
  code: "TESTTRE-DEW-CC33",
  guestName: "Nori",
} as const;

/**
 * The household for the part-answered flow: Sampleton, three members all
 * invited to the Hindu ceremony. Only Bo answers, so "someone replied" and
 * "everyone replied" disagree — the case no single-member household can show.
 */
export const CIRE_PART_GUEST = {
  code: "TESTTWO-OAK-BB22",
  answering: "Bo",
  silent: ["Cleo", "Dot"],
} as const;

/**
 * Seeded cire household of several: the second canonical family in
 * `cire/db/seed/data/guests.ts` (Bo, Cleo, Dot; Bo and Cleo are invited to the
 * Reception). `member` is who says they are answering.
 */
export const CIRE_HOUSEHOLD = {
  slug: "cire-wedding",
  code: "TESTTWO-OAK-BB22",
  members: ["Bo", "Cleo", "Dot"],
  member: "Cleo",
  /** Who a second tab says is answering, after "Not you?". */
  otherMember: "Bo",
  /** The address `member` gives on the invite, then corrects. */
  email: "cleo.sampleton@e2e.test",
  /** What `member` corrects it to, then removes. */
  correctedEmail: "cleo.s@e2e.test",
  /** The address the hosts added for `otherMember` (`seedE2eOrganiser`). */
  otherMemberEmail: "bo.sampleton@e2e.test",
} as const;

/** Identities the flows create. Fixed, so every run registers the same people. */
export const PEOPLE = {
  musubi: { email: "ada@e2e.test", handle: "e2e_ada", name: "Ada E2E" },
  /** Signs up through a first send the mail stand-in refuses. */
  musubiRetry: { email: "grace@e2e.test", handle: "e2e_grace", name: "Grace E2E" },
  pulseHost: { email: "host@e2e.test", handle: "e2e_host", name: "Host E2E" },
  pulseGuest: { email: "guest@e2e.test", handle: "e2e_guest", name: "Guest E2E" },
  /** Signs up with a browser Email Verification API token: no link. */
  musubiVerified: {
    email: "hedy@mailbox.e2e.test",
    handle: "e2e_hedy",
    name: "Hedy E2E",
  },
  /** Signs up on the same osn-api with no token: the link goes. */
  musubiVerifiedControl: {
    email: "joan@mailbox.e2e.test",
    handle: "e2e_joan",
    name: "Joan E2E",
  },
} as const;

/**
 * The second profile `musubi-passkey` adds to `PEOPLE.musubi`'s account
 * through Settings' "Create a new profile" sheet. Neither value contains the
 * first profile's handle or name, so a locator for one never finds the other.
 */
export const MUSUBI_SECOND_PROFILE = { handle: "e2e_lovelace", name: "Lovelace E2E" } as const;

/**
 * The issuer stand-in (`src/issuer.ts`): the mail domain whose
 * `_email-verification` record names it, and its host. Its answers reach only
 * the osn-api told `OSN_EMAIL_VERIFICATION_EMULATOR_URL`. The host's address
 * is TEST-NET-3, which the verifier's address check allows and nothing routes;
 * every request to it goes to the stand-in instead.
 */
export const EVT_ISSUER = {
  domain: "mailbox.e2e.test",
  host: "issuer.e2e.test",
  address: "203.0.113.10",
} as const;

export const BIRTHDATE = "1990-01-01";

/**
 * The account `musubi-recovery` gets back into through an emailed link. A row
 * `seedOsn` writes, with one passkey on it that no authenticator in the run
 * holds — the lost phone — so the new passkey is enrolled past an existing
 * one, as a real recovery is. Its credential id is base64url, as an
 * authenticator's is: enrolment lists it for the browser to exclude, and the
 * browser decodes it, failing the ceremony on anything else.
 */
export const RECOVERY_PERSON = {
  accountId: "acc_e2e_recover",
  profileId: "usr_e2e_recover",
  email: "recover@e2e.test",
  passkeyUserId: "pku_e2e_recover",
  handle: "e2e_recover",
  name: "Recover E2E",
  lostPasskey: { id: "pk_e2e_lost", credentialId: "ZTJlIGxvc3QgcGhvbmUgY3JlZGVudGlhbA" },
} as const;

/**
 * The account `musubi-recovery-leave` gets a recovery session for and then
 * leaves without a passkey. Seeded as `RECOVERY_PERSON` is, with a lost
 * passkey of its own, and kept apart from it: osn-api counts recovery links
 * per account and client address, so each recovery flow spends its own.
 */
export const RECOVERY_LEAVE_PERSON = {
  accountId: "acc_e2e_recleave",
  profileId: "usr_e2e_recleave",
  email: "recover-leave@e2e.test",
  passkeyUserId: "pku_e2e_recleave",
  handle: "e2e_recleave",
  name: "Recover Leave E2E",
  lostPasskey: { id: "pk_e2e_lost_laptop", credentialId: "ZTJlIGxvc3QgbGFwdG9wIGNyZWRlbnRpYWw" },
} as const;

/**
 * The host `cire-remove-my-data` removes from cire while keeping the Musubi
 * account, and the other person whose weddings must come through untouched.
 * Rows `seedOsn` writes: each account and profile, and the remover's live
 * Musubi session, whose raw token the flow puts in its browser, as a sign-in
 * would, and the passkey of theirs the flow's authenticator holds. The flow writes the cire organiser sessions itself, each row holding
 * its token's SHA-256, as cire's own sign-in leaves it: two for the remover
 * (one for a second browser that holds a confirmation's code but not the
 * cookie that binds it) and one for the keeper. cire's weddings
 * (`seedE2eOrganiser` in `cire/api/src/db/setup.ts`): `alone`, the remover's
 * alone; `shared`, theirs and the keeper's; `theirs`, the keeper's alone.
 * Seeded, not signed up or signed in, so the flow spends none of the run's
 * sign-up and sign-in windows. Readable tokens on purpose: fixtures of a
 * local stack, like `DEV_LOGIN_SECRET`.
 */
export const CIRE_REMOVAL_PERSON = {
  accountId: "acc_e2e_remover",
  profileId: "usr_e2e_remover",
  email: "remover@e2e.test",
  passkeyUserId: "pku_e2e_remover",
  handle: "e2e_remover",
  name: "Remover E2E",
  session: { token: "e2e-removal-person-session", familyId: "sfam_e2e_remover" },
  /** Its passkey, derived from this id (`src/passkey.ts`); the flow's authenticator holds it. */
  passkeyId: "pk_e2e_remover",
  cireSessions: ["e2e-removal-cire-session", "e2e-removal-cire-second-session"],
  alone: { id: "wed_e2e_rm_alone", name: "Remover Alone Wedding" },
  shared: { id: "wed_e2e_rm_shared", name: "Remover Shared Wedding" },
  keeper: {
    accountId: "acc_e2e_keeper",
    profileId: "usr_e2e_keeper",
    email: "keeper@e2e.test",
    passkeyUserId: "pku_e2e_keeper",
    handle: "e2e_keeper",
    name: "Keeper E2E",
    cireSession: "e2e-removal-keeper-cire-session",
    theirs: { id: "wed_e2e_rm_theirs", name: "Keeper Wedding" },
  },
} as const;

/**
 * The host whose wedding `cire-window-sizes` opens at every window size, and
 * that wedding. The flow writes every cire row itself: the session (its token's
 * SHA-256, as cire's sign-in leaves it), the wedding on Crimson, which locks no
 * page, two events, three households, one need given with no consent on record,
 * three late tasks, a budget line with a late payment, a vendor and three
 * gifts. No other flow reads them, and the flow signs nobody in, so it spends
 * none of the run's sign-in windows. Its name is too long for the top bar of a
 * small window. A readable token on purpose: a fixture of a local stack, like
 * `DEV_LOGIN_SECRET`.
 */
export const CIRE_WINDOW_SIZES = {
  profileId: "usr_e2e_sizes",
  email: "sizes@e2e.test",
  handle: "e2e_sizes",
  name: "Sizes E2E",
  cireSession: "e2e-window-sizes-cire-session",
  weddingId: "wed_e2e_sizes",
  weddingName: "Alexandrina Featherstonehaugh & Maximilian Wolfeschlegelstein",
  lateTasks: [
    "Look into travel and places to stay for guests coming from afar",
    "Ask both families for the names and addresses still missing",
    "Book the string quartet for the ceremony and the drinks after it",
  ],
  gifts: ["Copper pan", "Kettle", "Picnic blanket"],
  note: "Nut allergy: carries an adrenaline pen, so please keep her plate and the serving spoons apart from anything with almonds",
  /** The version `@cire/dietary` gives a guest's own consent. */
  consent: "2026-12-15",
} as const;

/**
 * The guest `cire-guest-remove-data` removes from cire's guest seats while
 * keeping the Musubi account, and the bystander whose link on the same
 * household must come through untouched. Rows `seedOsn` writes: the guest's
 * account and profile, a live Musubi session whose raw token the flow puts in
 * its browser, and the passkey of theirs the flow's authenticator holds. The
 * flow writes every cire row itself: the guest's organiser session (its
 * token's SHA-256, as cire's sign-in leaves it), `own`, a wedding the guest
 * owns, and `invited`, a wedding with one household of two seats, each linked
 * to its account with a reply sent signed in. The E2E stack runs with
 * `cire.account-linking` off, so no page draws the link box: the links and
 * the "signed in" marks are written as a link and a signed-in reply leave
 * them. The bystander has no osn-api rows: a link names an account by id
 * alone. Readable tokens on purpose: fixtures of a local stack.
 */
export const CIRE_GUEST_REMOVAL_PERSON = {
  accountId: "acc_e2e_guestrm",
  profileId: "usr_e2e_guestrm",
  email: "guest-remover@e2e.test",
  passkeyUserId: "pku_e2e_guestrm",
  handle: "e2e_guestrm",
  name: "Guest Remover E2E",
  session: { token: "e2e-guest-removal-person-session", familyId: "sfam_e2e_guestrm" },
  /** Its passkey, derived from this id (`src/passkey.ts`); the flow's authenticator holds it. */
  passkeyId: "pk_e2e_guestrm",
  cireSession: "e2e-guest-removal-cire-session",
  own: { id: "wed_e2e_grm_own", name: "Guest Remover Own Wedding" },
  invited: {
    id: "wed_e2e_grm_invited",
    name: "Lake & Jun",
    familyId: "fam_e2e_grm",
    eventId: "evt_e2e_grm",
    seat: "gst_e2e_grm_guest",
  },
  bystander: {
    accountId: "acc_e2e_grm_bystander",
    profileId: "usr_e2e_grm_bystander",
    seat: "gst_e2e_grm_bystander",
  },
} as const;

/**
 * The account `musubi-account-deletion` deletes, keeps and deletes again. Rows
 * `seedOsn` writes: the account, its one profile, an open Pulse enrolment (as
 * Pulse's onboarding writes one) and one live session, whose raw token the
 * flow puts in its browser's cookie jar, as a sign-in would, so it spends none
 * of the run's sign-up or sign-in windows; its passkey, which the flow's
 * authenticator holds; and an organisation it owns, with an heir who also
 * holds a seeded session and a passkey. Its token is readable on purpose:
 * it is a fixture of a local stack, like `DEV_LOGIN_SECRET`, and grants
 * nothing anywhere else. cire's `wed_e2e_leaver` (`seedE2eOrganiser` in
 * `cire/api/src/db/setup.ts`) has this profile as its only owner, and
 * `wed_e2e_leaver_payout` has it and `heir` as owners.
 */
export const DELETION_PERSON = {
  accountId: "acc_e2e_leaver",
  profileId: "usr_e2e_leaver",
  email: "leaver@e2e.test",
  passkeyUserId: "pku_e2e_leaver",
  handle: "e2e_leaver",
  name: "Leaver E2E",
  enrolmentId: "aenr_e2e_leaver_pulse",
  session: {
    token: "e2e-deletion-person-session",
    familyId: "sfam_e2e_leaver",
  },
  /** Its passkey, derived from this id (`src/passkey.ts`); the flow's authenticator holds it. */
  passkeyId: "pk_e2e_leaver",
  wedding: { id: "wed_e2e_leaver", name: "Leaver Wedding", seatId: "whost_e2e_leaver_owner" },
  /**
   * cire's `wed_e2e_leaver_payout`: the person and `heir` own it, and the
   * person connected its Stripe account, so the deletion preview shows its
   * payout line, which asks for no answer, and the erasure mails `heir`.
   */
  payoutWedding: { id: "wed_e2e_leaver_payout", name: "Leaver Payout Wedding" },
  /**
   * An organisation the person owns. `heir`, an admin from another account,
   * receives it at the hard delete and declines it from the email's link,
   * signed in through its own seeded session; it then passes to `member`.
   */
  organisation: { id: "org_e2e_leaver", handle: "e2e_leaver_org", name: "Leaver Org E2E" },
  /** An invite the person sends from that organisation, which the deletion request drops. */
  sentInviteId: "orgi_e2e_leaver_sent",
  heir: {
    accountId: "acc_e2e_heir",
    profileId: "usr_e2e_heir",
    email: "heir@e2e.test",
    passkeyUserId: "pku_e2e_heir",
    handle: "e2e_heir",
    name: "Heir E2E",
    session: { token: "e2e-deletion-heir-session", familyId: "sfam_e2e_heir" },
    /** Its passkey (`src/passkey.ts`), which no authenticator in the run holds. */
    passkeyId: "pk_e2e_heir",
  },
  member: {
    accountId: "acc_e2e_next",
    profileId: "usr_e2e_next",
    email: "next@e2e.test",
    passkeyUserId: "pku_e2e_next",
    handle: "e2e_next",
    name: "Next E2E",
  },
} as const;

/**
 * Musubi's organisation pages (`musubi-org-detail`). The owner is osn-api's dev
 * principal (`DEV_PRINCIPAL` in osn/api/src/routes/auth/dev-login.ts), signed in
 * through `/dev/login/form`; `org` is the organisation the flow creates as them.
 * `member`, `otherOrg` and `declinedOrg` are rows `seedOsn` writes: a profile
 * with no passkey, which the flow invites to `org` and removes again, and two
 * organisations that profile owns and the dev principal does not belong to.
 * Once the dev principal exists the flow writes an invite to it into each of
 * those two (`inviteId`), and `handoverOrg`, which the dev principal owns with
 * `member` in it: it joins `otherOrg` and leaves, declines `declinedOrg`, and
 * offers `handoverOrg` to `member`, then leaves it once the offer is taken.
 */
export const MUSUBI_ORG = {
  owner: { handle: "dev_bootstrap" },
  org: {
    handle: "e2e_org",
    name: "E2E Org",
    renamed: "E2E Org Renamed",
    memberMembershipId: "orgm_e2e_org_member",
  },
  member: {
    accountId: "acc_e2e_member",
    profileId: "usr_e2e_member",
    email: "member@e2e.test",
    passkeyUserId: "pku_e2e_member",
    handle: "e2e_member",
    name: "Member E2E",
  },
  otherOrg: {
    id: "org_e2e_other",
    membershipId: "orgm_e2e_other",
    inviteId: "orgi_e2e_other",
    handle: "e2e_other_org",
    name: "Other Org E2E",
  },
  declinedOrg: {
    id: "org_e2e_declined",
    membershipId: "orgm_e2e_declined",
    inviteId: "orgi_e2e_declined",
    reinviteId: "orgi_e2e_declined_again",
    handle: "e2e_declined_org",
    name: "Declined Org E2E",
  },
  offerOrg: {
    id: "org_e2e_offer",
    memberMembershipId: "orgm_e2e_offer_member",
    ownerMembershipId: "orgm_e2e_offer_owner",
    offerId: "orgi_e2e_offer",
    handle: "e2e_offer_org",
    name: "Offer Org E2E",
  },
  handoverOrg: {
    id: "org_e2e_handover",
    ownerMembershipId: "orgm_e2e_handover_owner",
    memberMembershipId: "orgm_e2e_handover_member",
    handle: "e2e_handover_org",
    name: "Handover Org E2E",
  },
} as const;

/**
 * The rows `seedPulse` writes, which `pulse-routes` loads cold by id: a public,
 * uncategorised event that ended before the suite clock starts, so Discover
 * (which lists from now on) never shows it and the feed and calendar steps in
 * `pulse-event-rsvp` see only the events that flow makes; a weekly series of
 * one, whose instance the event is; and a venue under `MUSUBI_ORG.otherOrg`'s
 * handle that holds the event, with no position, so the explore map pins
 * nothing. `MUSUBI_ORG.member` hosts the event and the series: no flow deletes
 * that account, so the account-deletion sweeper never erases them.
 */
export const PULSE_SEED = {
  host: { profileId: MUSUBI_ORG.member.profileId, name: MUSUBI_ORG.member.name },
  event: {
    id: "evt_e2e_seed_night",
    title: "E2E Seeded Night",
    start: "2026-09-12T19:00:00.000Z",
    end: "2026-09-12T23:00:00.000Z",
  },
  series: { id: "srs_e2e_seed_weekly", title: "E2E Seeded Weekly", rrule: "FREQ=WEEKLY;COUNT=1" },
  venue: {
    id: "ven_e2e_seed_hall",
    orgHandle: MUSUBI_ORG.otherOrg.handle,
    handle: "e2e-hall",
    name: "E2E Hall",
  },
} as const;
