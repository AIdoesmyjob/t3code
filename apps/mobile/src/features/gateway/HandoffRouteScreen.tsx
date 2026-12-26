/* oxlint-disable t3code/no-untranslated-copy -- Skofo fork screen, English only */
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  ensureGatewaySession,
  environmentsByGatewayOrigin,
  isGatewaySignInNavigationAllowed,
} from "./gatewaySession";
import { openGatewaySignIn } from "./GatewaySessionWatcher";
import {
  classifyHandoffNavigation,
  handoffPageUrl,
  isHandoffId,
  pickHandoffOrigin,
} from "./handoffLink";

type Phase = "checking" | "ready" | "signed-out";

/**
 * skofo: a human-handoff request (`skofo-t3://handoff/<id>`), full screen. The page lives behind
 * the same gateway (Authelia) as the T3 server, so the WebView rides the app's shared gateway
 * cookie; an expired session goes through the app's own sign-in screen first.
 */
export function HandoffRouteScreen({ route }: StaticScreenProps<{ readonly id: string }>) {
  const id = route.params?.id;
  return isHandoffId(id) ? (
    <Handoff key={id} id={id} />
  ) : (
    <HandoffMessage text="This handoff link is not valid." />
  );
}

function Handoff({ id }: { readonly id: string }) {
  const { isLoadingSavedConnection, savedConnectionsById } = useSavedRemoteConnections();
  const origin = useMemo(
    () =>
      pickHandoffOrigin(environmentsByGatewayOrigin(Object.values(savedConnectionsById)).keys()),
    [savedConnectionsById],
  );
  const [attempt, setAttempt] = useState(0);
  // The gateway check's answer, tagged with the origin and attempt it was for.
  const checkKey = origin === null ? null : `${origin}#${attempt}`;
  const [checked, setChecked] = useState<{
    readonly key: string;
    readonly signedIn: boolean;
  } | null>(null);
  const phase: Phase =
    checked === null || checked.key !== checkKey
      ? "checking"
      : checked.signedIn
        ? "ready"
        : "signed-out";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the async gateway check (external system) per origin and attempt
  useEffect(() => {
    if (checkKey === null) return;
    const checkOrigin = checkKey.slice(0, checkKey.lastIndexOf("#"));
    let live = true;
    void ensureGatewaySession(checkOrigin, openGatewaySignIn).then((signedIn) => {
      if (live) setChecked({ key: checkKey, signedIn });
    });
    return () => {
      live = false;
    };
  }, [checkKey]);

  if (isLoadingSavedConnection) return <HandoffMessage busy />;
  if (origin === null) {
    return (
      <HandoffMessage text="Connect this app to t3.skofo.ca first, then open the handoff again." />
    );
  }
  if (phase === "signed-out") {
    return (
      <HandoffMessage text="Sign in to continue.">
        <Pressable accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)} hitSlop={12}>
          <Text className="text-base font-medium text-primary">Sign in</Text>
        </Pressable>
      </HandoffMessage>
    );
  }
  if (phase === "checking") return <HandoffMessage busy />;

  return (
    <HandoffFrame>
      <WebView
        key={attempt}
        source={{ uri: handoffPageUrl(origin, id) }}
        onShouldStartLoadWithRequest={(request) => {
          switch (
            classifyHandoffNavigation(origin, request.url, isGatewaySignInNavigationAllowed)
          ) {
            case "allow":
              return true;
            case "sign-in":
              // The gateway session ran out: sign in through the app, then load the handoff again.
              setAttempt((n) => n + 1);
              return false;
            case "external":
              void Linking.openURL(request.url).catch(() => undefined);
              return false;
            default:
              return false;
          }
        }}
        originWhitelist={["https://*"]}
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        domStorageEnabled
        javaScriptEnabled
        setSupportMultipleWindows={false}
        startInLoadingState
        renderLoading={() => (
          <View className="absolute inset-0 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )}
      />
    </HandoffFrame>
  );
}

function HandoffFrame({ children }: { readonly children: React.ReactNode }) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-screen">
      <View
        className="flex-row items-center gap-3 px-4 pb-2"
        style={{ paddingTop: insets.top + 8 }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={12}
          onPress={() => {
            if (navigation.canGoBack()) navigation.goBack();
            else navigation.navigate("Home" as never);
          }}
        >
          <Text className="text-base text-foreground">Close</Text>
        </Pressable>
        <Text className="flex-1 text-base font-medium text-foreground">Handoff</Text>
      </View>
      <View className="flex-1" style={{ paddingBottom: insets.bottom }}>
        {children}
      </View>
    </View>
  );
}

function HandoffMessage({
  text,
  busy = false,
  children,
}: {
  readonly text?: string;
  readonly busy?: boolean;
  readonly children?: React.ReactNode;
}) {
  return (
    <HandoffFrame>
      <View className="flex-1 items-center justify-center gap-4 px-6">
        {busy ? <AppActivityIndicator /> : null}
        {text ? <Text className="text-center text-base text-foreground">{text}</Text> : null}
        {children}
      </View>
    </HandoffFrame>
  );
}
