/**
 * A queue producer binding that records what the Worker sends, and fails
 * every send while `failing` is set, as a full or unreachable queue would.
 */
export function fakeQueue<Body>() {
  const sent: Body[] = [];
  const batches: Body[][] = [];
  const state = { failing: false };
  const refuse = () => {
    if (state.failing) throw new Error("scripted queue failure");
  };
  const queue = {
    async send(body: Body) {
      refuse();
      sent.push(body);
      return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };
    },
    async sendBatch(messages: Iterable<MessageSendRequest<Body>>) {
      refuse();
      batches.push([...messages].map((message) => message.body));
      return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };
    },
  };
  return {
    sent,
    batches,
    fail(failing = true) {
      state.failing = failing;
    },
    binding: queue as unknown as Queue<Body>,
  };
}

export type FakeQueue<Body> = ReturnType<typeof fakeQueue<Body>>;

/** A batch as workerd hands the Worker's `queue` handler, recording each ack. */
export function messageBatch(queue: string, bodies: readonly unknown[]) {
  const acked = { all: 0, each: 0, retried: 0 };
  const messages = bodies.map((body, index) => ({
    id: `msg_${index}`,
    // oxlint-disable-next-line house/no-date -- workerd hands a Date
    timestamp: new Date(0),
    body,
    attempts: 1,
    ack: () => {
      acked.each += 1;
    },
    retry: () => {
      acked.retried += 1;
    },
  }));
  const batch = {
    queue,
    messages,
    ackAll: () => {
      acked.all += 1;
    },
    retryAll: () => {
      acked.retried += 1;
    },
  };
  return { batch: batch as unknown as MessageBatch<unknown>, acked };
}
