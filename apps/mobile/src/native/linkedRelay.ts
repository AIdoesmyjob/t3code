import Constants from "expo-constants";
import { NativeModules } from "react-native";

interface LinkedRelayNative {
  hasSession(origin: string): Promise<boolean>;
  createSession(origin: string, credential: string): Promise<boolean>;
  clearSession(origin: string): Promise<void>;
}

export const linkedRelayNative: LinkedRelayNative | null =
  Constants.expoConfig?.extra?.appVariant === "skofo"
    ? ((NativeModules.SkofoLinkedRelay as LinkedRelayNative | undefined) ?? null)
    : null;
