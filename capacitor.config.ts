import type { CapacitorConfig } from '@capacitor/cli';

// App Store / Google Play wrapper for GMCT Connect.
// The web build (Netlify) is unaffected; native builds run `npm run build:native`.
// NOTE: appId becomes permanent once the app is uploaded to either store.
const config: CapacitorConfig = {
  appId: 'org.gmctca.connect',
  appName: 'GMCT Connect',
  webDir: 'dist',
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: '#010a39',
      showSpinner: false,
    },
  },
};

export default config;
