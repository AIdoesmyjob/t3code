import { expect, it } from "vite-plus/test";

import { untilDisconnected } from "./project-setup-connection";

const never = new Promise<string>(() => {});

it("gives up on a machine that stays away and stops the work", async () => {
  let signal: AbortSignal | undefined;
  await expect(
    untilDisconnected((given) => ((signal = given), never), {
      isConnected: () => false,
      message: "Lost the connection",
      everyMs: 1,
      misses: 3,
    }),
  ).rejects.toThrow("Lost the connection");
  expect(signal?.aborted).toBe(true);
});

it("rides out a short drop", async () => {
  const states = [false, false, true, false, false, true];
  let finish: (value: string) => void = () => {};
  const work = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const result = untilDisconnected(() => work, {
    isConnected: () => {
      const state = states.shift();
      if (states.length === 0) finish("done");
      return state ?? true;
    },
    message: "Lost the connection",
    everyMs: 1,
    misses: 3,
  });
  await expect(result).resolves.toBe("done");
});
