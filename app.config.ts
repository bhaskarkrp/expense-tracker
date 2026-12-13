import type { ConfigContext, ExpoConfig } from 'expo/config';

// PRIVATE_BUILD=1 strips the INTERNET permission from the Android app, so the OS
// itself blocks every network request. Dev builds keep it because the dev server
// (Metro) needs a network connection to load the JavaScript.
const PRIVATE = process.env.PRIVATE_BUILD === '1';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    blockedPermissions: PRIVATE
      ? ['android.permission.INTERNET', 'android.permission.ACCESS_NETWORK_STATE']
      : [],
  },
});
