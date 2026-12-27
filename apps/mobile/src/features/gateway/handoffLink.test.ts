import { describe, expect, it } from "vite-plus/test";

import { isGatewaySignInNavigationAllowed } from "./gatewaySession";
import {
  classifyHandoffNavigation,
  handoffPageUrl,
  isHandoffId,
  pickHandoffOrigin,
} from "./handoffLink";

const ORIGIN = "https://t3.skofo.ca";
const ID = "0123456789abcdef0123456789abcdef";

describe("handoff links", () => {
  it("accepts only 32 lowercase hex ids", () => {
    expect(isHandoffId(ID)).toBe(true);
    expect(isHandoffId(ID.toUpperCase())).toBe(false);
    expect(isHandoffId(`${ID}0`)).toBe(false);
    expect(isHandoffId("../../api/auth/session")).toBe(false);
    expect(isHandoffId(undefined)).toBe(false);
  });

  it("builds the page URL from the app's own origin", () => {
    expect(handoffPageUrl(ORIGIN, ID)).toBe(`https://t3.skofo.ca/handoff/r/${ID}`);
  });

  it("prefers t3.skofo.ca among saved gateway origins", () => {
    expect(pickHandoffOrigin(["https://a.example", "https://t3.skofo.ca"])).toBe(ORIGIN);
    expect(pickHandoffOrigin(["https://b.example", "https://a.example"])).toBe("https://a.example");
    expect(pickHandoffOrigin(["http://10.0.0.1:4141"])).toBeNull();
    expect(pickHandoffOrigin([])).toBeNull();
  });

  it("keeps the WebView on the handoff pages", () => {
    const classify = (url: string) =>
      classifyHandoffNavigation(ORIGIN, url, isGatewaySignInNavigationAllowed);
    expect(classify(`${ORIGIN}/handoff/r/${ID}`)).toBe("allow");
    expect(classify(`${ORIGIN}/handoff/assets/app.js`)).toBe("allow");
    expect(classify("about:blank")).toBe("allow");
    expect(classify(`${ORIGIN}/`)).toBe("block");
    expect(classify(`${ORIGIN}/api/auth/session`)).toBe("block");
    expect(classify("https://auth.skofo.ca/?rd=x")).toBe("sign-in");
    expect(classify("https://github.com/x")).toBe("external");
    expect(classify("http://t3.skofo.ca/handoff/r/x")).toBe("block");
    expect(classify("javascript:alert(1)")).toBe("block");
  });
});
