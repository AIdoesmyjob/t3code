const { withMainApplication } = require("expo/config-plugins");

// React Native 0.88 can lose track of a view that is flattened right after it mounts while its
// preallocation is still queued. The next removal throws "Unable to find parentView for tag" and
// React Native stops every surface: the app goes blank until it is restarted
// (react/react-native#60018). 0.89.0 has the fix; remove this plugin with that upgrade.
// loadReactNative has already installed the stable overrides, so replace them with the same
// defaults plus this flag. React Native reads the flag for each view, after this point.
const OVERRIDE = `
    ReactNativeFeatureFlags.dangerouslyForceOverride(
      object : ReactNativeNewArchitectureFeatureFlagsDefaults() {
        override fun disableViewPreallocationAndroid(): Boolean = true
      },
    )`;

const IMPORTS = [
  "import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags",
  "import com.facebook.react.internal.featureflags.ReactNativeNewArchitectureFeatureFlagsDefaults",
];

function insertAfter(contents, anchor, insertion) {
  const index = contents.indexOf(anchor);
  if (index === -1) {
    throw new Error(
      `withAndroidViewPreallocationDisabled: could not find "${anchor.trim()}" in MainApplication — the Expo template changed; update the plugin anchors.`,
    );
  }
  const end = index + anchor.length;
  return contents.slice(0, end) + insertion + contents.slice(end);
}

function disableViewPreallocation(contents) {
  if (contents.includes("disableViewPreallocationAndroid")) return contents;
  const imported = insertAfter(
    contents,
    "import com.facebook.react.ReactApplication\n",
    `${IMPORTS.join("\n")}\n`,
  );
  return insertAfter(imported, "\n    loadReactNative(this)", OVERRIDE);
}

module.exports = function withAndroidViewPreallocationDisabled(config) {
  return withMainApplication(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "kt") {
      throw new Error("withAndroidViewPreallocationDisabled: MainApplication must be Kotlin.");
    }
    nextConfig.modResults.contents = disableViewPreallocation(nextConfig.modResults.contents);
    return nextConfig;
  });
};
