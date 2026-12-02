/**
 * skofo: human-handoff links. A handoff notification opens `skofo-t3://handoff/<id>`; the app
 * builds the page URL itself from its own saved gateway origin, so a link can never point the
 * signed-in WebView anywhere else.
 */

const HANDOFF_ID = /^[0-9a-f]{32}$/;
export const PREFERRED_HANDOFF_HOST = "t3.skofo.ca";
export const HANDOFF_PATH_PREFIX = "/handoff/";

export function isHandoffId(value: unknown): value is string {
  return typeof value === "string" && HANDOFF_ID.test(value);
}

export function handoffPageUrl(origin: string, id: string): string {
  return `${origin}${HANDOFF_PATH_PREFIX}r/${id}`;
}

/** The gateway origin that serves handoffs: t3.skofo.ca when saved, else the only/first one. */
export function pickHandoffOrigin(origins: Iterable<string>): string | null {
  const list = [...origins].filter((origin) => origin.startsWith("https://")).sort();
  return list.find((origin) => new URL(origin).host === PREFERRED_HANDOFF_HOST) ?? list[0] ?? null;
}

export type HandoffNavigation = "allow" | "sign-in" | "external" | "block";

/**
 * allow: HTTPS pages under `<origin>/handoff/`; sign-in: bounced to the gateway portal (session
 * expired); external: any other HTTPS page, opened outside this WebView; block: the rest.
 */
export function classifyHandoffNavigation(
  origin: string,
  url: string,
  isGatewaySite: (origin: string, url: string) => boolean,
): HandoffNavigation {
  if (url === "about:blank") return "allow";
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return "block";
  }
  if (target.protocol !== "https:") return "block";
  if (target.origin === origin) {
    return target.pathname.startsWith(HANDOFF_PATH_PREFIX) ? "allow" : "block";
  }
  return isGatewaySite(origin, url) ? "sign-in" : "external";
}
