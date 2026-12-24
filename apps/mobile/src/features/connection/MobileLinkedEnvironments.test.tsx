import { act, type ReactNode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

const state = vi.hoisted(() => ({
  connect: vi.fn(async (_input: unknown) => ({ _tag: "Success" })),
  remove: vi.fn(async (_id: unknown) => undefined),
  refresh: vi.fn(),
  clear: vi.fn(async () => undefined),
  links: [
    {
      environmentId: "online-peer",
      label: "Online machine",
      status: "reachable",
      browserRelay: true,
    },
    {
      environmentId: "offline-peer",
      label: "Offline machine",
      status: "unreachable",
      browserRelay: false,
    },
  ],
}));
vi.mock("@react-navigation/native", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
}));
vi.mock("react-native", () => ({ View: ({ children }: { children?: ReactNode }) => children }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => children,
  AppTextInput: () => null,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { peerLinks: true } },
    settings: { linkedEnvironmentsEnabled: true },
  }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/peerLinks", () => ({ peerLinkEnvironment: { list: () => "links" } }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: { links: state.links }, refresh: state.refresh }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => (command === "connect" ? state.connect : state.remove),
}));
vi.mock("../../connection/onboarding", () => ({ connectLinkedRelay: "connect" }));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: { remove: "remove" } }));
vi.mock("../../native/linkedRelay", () => ({
  linkedRelayNative: { hasSession: async () => true, clearSession: state.clear },
}));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnection: () => ({ httpBaseUrl: "https://t3.example.test/" }),
  useRemoteConnections: () => ({ connectedEnvironments: [] }),
  useSavedRemoteConnections: () => ({
    savedConnectionsById: {
      peer: {
        environmentId: "online-peer",
        httpBaseUrl: "https://t3.example.test/linked/online-peer/",
      },
      unrelated: { environmentId: "unrelated", httpBaseUrl: "https://other.example.test/" },
    },
  }),
}));

import { MobileLinkedEnvironments } from "./MobileLinkedEnvironments";

afterEach(() => vi.clearAllMocks());

it("opens reachable peers through the root relay, keeps offline machines visible, and disconnects only that relay's saved peers", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <MobileLinkedEnvironments environmentId={EnvironmentId.make("root")} label="Cockpit" />,
      ),
    );
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      expectedEnvironmentId: "online-peer",
      linkedRelay: {
        httpBaseUrl: "https://t3.example.test/linked/online-peer/",
        wsBaseUrl: "wss://t3.example.test/linked/online-peer/",
      },
    });
    expect(container.textContent).toContain("Offline machine");
    expect(container.textContent).toContain("Not answering right now.");
    const disconnect = container.querySelector("button");
    expect(disconnect?.textContent).toBe("Disconnect linked environments");
    await act(async () => disconnect?.click());
    expect(state.clear).toHaveBeenCalledExactlyOnceWith("https://t3.example.test/");
    expect(state.remove).toHaveBeenCalledExactlyOnceWith("online-peer");
    expect(state.connect).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
