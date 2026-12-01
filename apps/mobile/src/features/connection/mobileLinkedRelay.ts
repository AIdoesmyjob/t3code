import { linkedEnvironmentRelayPath, type EnvironmentId } from "@t3tools/contracts";

export function linkedRelayRoot(base: string): string | null {
  try {
    const url = new URL(base);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    return url.origin + "/";
  } catch {
    return null;
  }
}

export function mobileLinkedRelayBases(root: string, environmentId: EnvironmentId) {
  const origin = linkedRelayRoot(root);
  if (origin === null) throw new Error("A linked relay requires an HTTPS root environment.");
  const http = new URL(linkedEnvironmentRelayPath(environmentId), origin);
  const ws = new URL(http);
  ws.protocol = "wss:";
  return { httpBaseUrl: http.href, wsBaseUrl: ws.href };
}
