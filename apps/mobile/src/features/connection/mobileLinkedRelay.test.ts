import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import { linkedRelayRoot, mobileLinkedRelayBases } from "./mobileLinkedRelay";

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
});
