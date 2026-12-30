const { withGradleProperties } = require('expo/config-plugins');

// Extends app.json: injects the Google Maps key into the native Android config
// from the environment so it's not committed. Needed for react-native-maps tiles
// in a dev/production build (Places/Directions are REST and don't need this).
module.exports = ({ config }) => {
  config.android = config.android || {};
  config.android.config = {
    ...(config.android.config || {}),
    googleMaps: { apiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY },
  };
  // google-services.json is gitignored (contains a Firebase client key), so EAS
  // Build's archive step never sees the static path in app.json's
  // android.googleServicesFile — it's uploaded instead as the EAS file secret
  // GOOGLE_SERVICES_JSON (`eas env:create ... --type file`), which resolves to a
  // real on-disk path at build time. Falls back to app.json's static
  // "./google-services.json" for local builds where the raw file sits on disk.
  if (process.env.GOOGLE_SERVICES_JSON) {
    config.android.googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  }
  // SDK 58 strips "unused" code from release builds by default. That removed the
  // database WorkManager (pulled in by the map) opens at startup, so the app closed
  // on launch. ponytail: off entirely, costs some app size; to turn it back on, keep
  // rules are needed for every library that loads classes by name.
  return withGradleProperties(config, (c) => {
    const key = 'android.enableMinifyInReleaseBuilds';
    c.modResults = c.modResults.filter((p) => p.key !== key);
    c.modResults.push({ type: 'property', key, value: 'false' });
    return c;
  });
};
