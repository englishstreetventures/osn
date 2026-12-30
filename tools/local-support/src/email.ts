/** An address with the name shown beside it. */
export interface NamedAddress {
  readonly name: string;
  readonly email: string;
}

/** One email, as the Worker gave it to the binding's `send`. */
export interface EmailMessage {
  readonly from: string | NamedAddress;
  readonly to: string | NamedAddress | readonly (string | NamedAddress)[];
  readonly subject: string;
  readonly replyTo?: string | NamedAddress;
  readonly text?: string;
  readonly html?: string;
}

/** The email is taken. */
export interface SentReply {
  readonly kind: "sent";
}

/** `send` throws an `Error` whose `code` is `code`, as Cloudflare's binding does. */
export interface RefusedReply {
  readonly kind: "refused";
  /** Left out, the error has none, as when Cloudflare is given a message it cannot read. */
  readonly code?: string;
  readonly message?: string;
}

/** `send` does not answer until `end` says how it does. */
export interface HeldReply {
  readonly kind: "held";
  end(reply: SentReply | RefusedReply): void;
}

export type EmailReply = SentReply | RefusedReply | HeldReply;

interface Held extends HeldReply {
  readonly ended: Promise<SentReply | RefusedReply>;
}

/** Makes a reply a test ends by hand. */
export function holdEmail(): HeldReply {
  const ended = Promise.withResolvers<SentReply | RefusedReply>();
  const held: Held = {
    kind: "held",
    end: ended.resolve,
    ended: ended.promise,
  };
  return held;
}

/** What Cloudflare's binding throws for a sender it was not given. */
export const WRONG_SENDER = "E_SENDER_NOT_VERIFIED";

/** The email binding's stand-in. */
export interface EmailStandIn {
  /** Each email the Worker gave to `send`, whatever came of it, in order. */
  readonly tried: readonly EmailMessage[];
  /** Each email that went out, in the order it did. */
  readonly sent: readonly EmailMessage[];
  /** Each email whose `from` is neither of the two senders. The Worker was refused it with {@link WRONG_SENDER}. */
  readonly wrongSenders: readonly EmailMessage[];
  /** Queues the replies to the next emails. Once they are used up, every email is sent. */
  next(...replies: readonly EmailReply[]): void;
  /** Gives every email to `address` this reply, before any queued one. */
  always(address: string, reply: SentReply | RefusedReply): void;
  /** Sends nothing more: every email from now on is held until {@link EmailStandIn.release}. */
  hang(): void;
  /** Ends every held reply as a failure, and holds no more. */
  release(): void;
  /** What `send` does with `message`: null when it was taken, else the error to throw. */
  deliver(
    message: EmailMessage,
  ): Promise<{ readonly code: string | undefined; readonly message: string } | null>;
}

/** The bare address of `address`. */
export const addressOf = (address: string | NamedAddress): string =>
  typeof address === "string" ? address : address.email;

/** Every bare address `message` goes to. */
export const recipientsOf = ({ to }: EmailMessage): readonly string[] =>
  (Array.isArray(to) ? (to as readonly (string | NamedAddress)[]) : [to as string]).map(addressOf);

const GONE: RefusedReply = { kind: "refused", code: "E_INTERNAL_SERVER_ERROR" };

/** Plays the email binding for the two senders in `senders`, and sends nothing anywhere. */
export function createEmailStandIn(senders: readonly string[]): EmailStandIn {
  const tried: EmailMessage[] = [];
  const sent: EmailMessage[] = [];
  const wrongSenders: EmailMessage[] = [];
  const queue: EmailReply[] = [];
  const fixed = new Map<string, SentReply | RefusedReply>();
  const holding = new Set<HeldReply>();
  let hanging = false;

  const replyTo = (message: EmailMessage): EmailReply => {
    if (hanging) return holdEmail();
    const [known] = recipientsOf(message).flatMap((address) => fixed.get(address) ?? []);
    return known ?? queue.shift() ?? { kind: "sent" };
  };

  const settled = async (reply: EmailReply): Promise<SentReply | RefusedReply> => {
    if (reply.kind !== "held") return reply;
    const held = reply as Held;
    holding.add(held);
    try {
      return await held.ended;
    } finally {
      holding.delete(held);
    }
  };

  return {
    tried,
    sent,
    wrongSenders,
    next: (...replies) => void queue.push(...replies),
    always: (address, reply) => void fixed.set(address, reply),
    hang() {
      hanging = true;
    },
    release() {
      hanging = false;
      for (const held of holding) held.end(GONE);
    },
    async deliver(message) {
      tried.push(message);
      if (!senders.includes(addressOf(message.from))) {
        wrongSenders.push(message);
        return { code: WRONG_SENDER, message: "sender address not allowed" };
      }
      const reply = await settled(replyTo(message));
      if (reply.kind === "refused") {
        return { code: reply.code, message: reply.message ?? "the stand-in refused it" };
      }
      sent.push(message);
      return null;
    },
  };
}
