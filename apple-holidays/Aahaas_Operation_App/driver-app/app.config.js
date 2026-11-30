// Release name: app.json holds the number ("1.2.11"); Android shows it with a
// "v" ("1.2.11v"). iPhone builds only accept digits and dots in the version, so
// an iOS build (EAS_BUILD_PLATFORM=ios on the build server) keeps the plain number.
//
// Also adds the Google Maps key for Android builds when it is set in the build
// environment (EAS: `eas env:create --name GOOGLE_MAPS_ANDROID_API_KEY ...`).
// Without it Android draws the free OpenStreetMap map instead of a Google map.
module.exports = ({ config }) => {
  const ios = process.env.EAS_BUILD_PLATFORM === 'ios';
  const version = ios || /v$/i.test(config.version) ? config.version : `${config.version}v`;
  const key = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  return {
    ...config,
    version,
    ...(key ? { android: { ...config.android, config: { ...(config.android?.config ?? {}), googleMaps: { apiKey: key } } } } : {}),
  };
};
