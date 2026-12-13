// The Android app carries the static export (out/) inside the APK.
// There is deliberately no `server` block and no server.url: a web deploy
// must never be able to change the code that runs inside the Android app.
// __tests__/capacitor-config.test.ts fails if either comes back.
const config = {
  appId: 'com.itsluminous.personalfinance',
  appName: 'Personal Finance',
  webDir: 'out',
  android: {
    // The bridge must never log plugin calls. Later plugins carry
    // provider passwords and one-time codes.
    loggingBehavior: 'none',
  },
} as const;

export default config;
