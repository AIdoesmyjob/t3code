import { linkedEnvironmentRelayPath } from "@t3tools/contracts/peerLink";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";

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

export async function disconnectMobileLinkedRelays(options: {
  readonly root: string;
  readonly clearSession: () => Promise<void>;
  readonly pending: Iterable<Promise<unknown>>;
  readonly attempted: Iterable<EnvironmentId>;
  readonly saved: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly httpBaseUrl: string;
  }>;
  readonly remove: (id: EnvironmentId) => Promise<unknown>;
}) {
  await options.clearSession();
  await Promise.allSettled(options.pending);
  const ids = new Set(options.attempted);
  for (const own of options.saved) {
    if (own.httpBaseUrl.startsWith(options.root + "linked/")) ids.add(own.environmentId);
  }
  for (const id of ids) await options.remove(id);
}
