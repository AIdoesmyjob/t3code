import { describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  disconnectMobileLinkedRelays,
  linkedRelayRoot,
  mobileLinkedRelayBases,
} from "./mobileLinkedRelay";

describe("mobile linked relay addresses", () => {
  it("keeps both transports on the signed-in root's origin with the peer prefix", () => {
    expect(
      mobileLinkedRelayBases("https://t3.example.test/", EnvironmentId.make("peer-1")),
    ).toEqual({
      httpBaseUrl: "https://t3.example.test/linked/peer-1/",
      wsBaseUrl: "wss://t3.example.test/linked/peer-1/",
    });
  });
  it("does not turn nested relays or credential-bearing URLs into root authorities", () => {
    for (const value of [
      "http://t3.example.test/",
      "https://t3.example.test/linked/peer/",
      "https://name:secret@t3.example.test/",
      "https://t3.example.test/?host=evil.test",
      "https://t3.example.test/#token=secret",
      "invalid",
    ])
      expect(linkedRelayRoot(value)).toBeNull();
  });
  it("waits for a connection being added, then removes only this root's relayed machines", async () => {
    const events: string[] = [];
    let finish: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const removing = disconnectMobileLinkedRelays({
      root: "https://t3.example.test/",
      clearSession: async () => {
        events.push("cleared");
      },
      pending: [pending],
      attempted: [EnvironmentId.make("arriving")],
      saved: [
        {
          environmentId: EnvironmentId.make("saved"),
          httpBaseUrl: "https://t3.example.test/linked/saved/",
        },
        { environmentId: EnvironmentId.make("root"), httpBaseUrl: "https://t3.example.test/" },
        {
          environmentId: EnvironmentId.make("other"),
          httpBaseUrl: "https://other.example.test/linked/other/",
        },
      ],
      remove: async (id) => {
        events.push(id);
      },
    });
    await Promise.resolve();
    expect(events).toEqual(["cleared"]);
    finish?.();
    await removing;
    expect(events).toEqual(["cleared", "arriving", "saved"]);
  });
  it("does not report disconnected or remove routes when clearing the session fails", async () => {
    const remove = vi.fn();
    await expect(
      disconnectMobileLinkedRelays({
        root: "https://t3.example.test/",
        clearSession: async () => {
          throw new Error("storage unavailable");
        },
        pending: [],
        attempted: [EnvironmentId.make("peer")],
        saved: [],
        remove,
      }),
    ).rejects.toThrow("storage unavailable");
    expect(remove).not.toHaveBeenCalled();
  });
});
