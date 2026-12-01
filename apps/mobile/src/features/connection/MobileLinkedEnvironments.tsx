import { useCallback, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { AuthAccessReadScope, AuthAccessWriteScope, type EnvironmentId } from "@t3tools/contracts";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  useRemoteConnections,
  useSavedRemoteConnection,
  useSavedRemoteConnections,
} from "../../state/use-remote-environment-registry";
import { connectLinkedRelay } from "../../connection/onboarding";
import { environmentCatalog } from "../../connection/catalog";
import { linkedRelayNative } from "../../native/linkedRelay";
import { linkedRelayRoot, mobileLinkedRelayBases } from "./mobileLinkedRelay";

export function MobileLinkedEnvironments({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const saved = useSavedRemoteConnection(environmentId);
  const config = useEnvironmentServerConfig(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const canOpen = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const root = saved ? linkedRelayRoot(saved.httpBaseUrl) : null;
  const enabled =
    linkedRelayNative !== null && root !== null && canRead && offersLinkedEnvironments(config);
  const links = useEnvironmentQuery(
    enabled ? peerLinkEnvironment.list({ environmentId, input: {} }) : null,
  );
  const refreshLinks = links.refresh;
  const { connectedEnvironments } = useRemoteConnections();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const connect = useAtomCommand(connectLinkedRelay, { reportFailure: false, reportDefect: false });
  const remove = useAtomCommand(environmentCatalog.remove, "disconnect linked environment");
  const gt = useGT();
  const [ready, setReady] = useState(false);
  const [credential, setCredential] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(new Set<EnvironmentId>());
  const inFlight = useRef(new Set<Promise<unknown>>());
  const disconnecting = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!enabled || root === null) return;
      let active = true;
      attempted.current.clear();
      void linkedRelayNative?.hasSession(root).then((value) => {
        if (active) setReady(value);
      });
      refreshLinks();
      return () => {
        active = false;
      };
    }, [enabled, root, refreshLinks]),
  );

  const knownIds = connectedEnvironments.map((own) => own.environmentId).join("|");
  const unopened = useMemo(() => {
    const known = new Set(knownIds.split("|"));
    return (links.data?.links ?? []).filter(
      (link) => link.browserRelay && link.status === "reachable" && !known.has(link.environmentId),
    );
  }, [links.data, knownIds]);
  useFocusEffect(
    useCallback(() => {
      if (!ready || !canOpen || root === null) return;
      let active = true;
      void (async () => {
        for (const link of unopened) {
          if (!active || disconnecting.current || attempted.current.has(link.environmentId))
            continue;
          attempted.current.add(link.environmentId);
          const pending = connect({
            expectedEnvironmentId: link.environmentId,
            linkedRelay: mobileLinkedRelayBases(root, link.environmentId),
          });
          inFlight.current.add(pending);
          await pending.finally(() => inFlight.current.delete(pending));
        }
      })();
      return () => {
        active = false;
      };
    }, [ready, canOpen, root, unopened, connect]),
  );

  if (!enabled || !links.data?.links.length) return null;
  async function signIn() {
    if (root === null || linkedRelayNative === null) return;
    setBusy(true);
    setError(null);
    try {
      disconnecting.current = false;
      setReady(await linkedRelayNative.createSession(root, credential.trim()));
      setCredential("");
    } catch {
      setError(gt("Could not sign in. Check the pairing code and gateway sign-in."));
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    if (root === null || linkedRelayNative === null) return;
    disconnecting.current = true;
    setReady(false);
    setBusy(true);
    try {
      await linkedRelayNative.clearSession(root);
      await Promise.allSettled(inFlight.current);
      const ids = new Set(attempted.current);
      for (const own of Object.values(savedConnectionsById)) {
        if (own.httpBaseUrl.startsWith(root + "linked/")) ids.add(own.environmentId);
      }
      for (const id of ids) await remove(id);
      attempted.current.clear();
    } catch {
      setError(gt("Could not disconnect linked environments. Try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View className="mt-5 gap-3">
      <SettingsSection title={gt("Linked from {environment}", { environment: label })}>
        {ready ? (
          <View className="p-4">
            <Button
              label={gt("Disconnect linked environments")}
              loading={busy}
              onPress={() => void signOut()}
            />
          </View>
        ) : null}
        {!ready && canOpen ? (
          <View className="gap-3 p-4">
            <Text className="text-foreground-muted">
              {gt(
                "Connect this phone to the machines linked here with a pairing code from this environment.",
              )}
            </Text>
            <AppTextInput
              accessibilityLabel={gt("Linked environments pairing code")}
              placeholder={gt("Pairing code")}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={credential}
              onChangeText={setCredential}
              editable={!busy}
            />
            <Button
              label={gt("Connect linked environments")}
              disabled={!credential.trim()}
              loading={busy}
              onPress={() => void signIn()}
            />
          </View>
        ) : null}
        {error ? <Text className="p-4 text-danger-foreground">{error}</Text> : null}
        {links.data.links.map((link) => (
          <View key={link.environmentId} className="gap-0.5 p-4">
            <Text className="text-base font-t3-bold text-foreground">{link.label}</Text>
            <Text className="text-xs text-foreground-muted">
              {link.status === "reachable" ? gt("Reachable") : gt("Not answering right now.")}
            </Text>
          </View>
        ))}
      </SettingsSection>
    </View>
  );
}
