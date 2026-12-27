/**
 * Follows `work` until it settles or `isConnected` was false for `misses` checks in a row.
 * Requests to a machine that went away wait for it to come back, so nothing else would end them.
 */
export function untilDisconnected<A>(
  work: Promise<A>,
  options: {
    readonly isConnected: () => boolean;
    readonly message: string;
    readonly everyMs?: number;
    readonly misses?: number;
  },
): Promise<A> {
  const { isConnected, message, everyMs = 2_000, misses = 30 } = options;
  return new Promise((resolve, reject) => {
    let missed = 0;
    const timer = setInterval(() => {
      missed = isConnected() ? 0 : missed + 1;
      if (missed < misses) return;
      clearInterval(timer);
      reject(new Error(message));
    }, everyMs);
    work.then(resolve, reject).finally(() => clearInterval(timer));
  });
}
