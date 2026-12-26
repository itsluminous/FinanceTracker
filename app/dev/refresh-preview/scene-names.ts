/** Refresh states the dev preview can show, selected with ?state=. */
export const SCENES = [
  /** Refresh balances was tapped: the run starts at once. */
  'starting',
  'progress',
  /** The run in progress with the Steps drawer open under the bar. */
  'steps',
  /** The app typing the login: the page is locked for that moment and the bar says so. */
  'login-locked',
  'captcha',
  'otp',
  /** A wrong OTP ends that login, as an OTP is never sent twice. The Steps drawer says why. */
  'otp-wrong',
  /** A login whose mode is "you type it": the person logs in on the page. */
  'login',
  'timeout',
  'security',
  /** Today's last refresh partly failed: Retry failed only or Full refresh. */
  'offer',
  'summary',
  /** In a browser: refresh runs in the Android app. */
  'web',
  'no-logins',
  'blocked-offer',
  'blocked-summary',
  /** A run that fills logins asks for the locked vault through its unlock prompt. */
  'unlock',
  /** The passphrase typed in that prompt; the run then goes on. */
  'unlocked-progress',
  /** The vault locked during a run: later fills stop, and the screen says so. */
  'vault-locked',
  /** The PNB login's page was sent to its maintenance page: its row says the site is down. */
  'maintenance',
  /**
   * Both banks' sign-in pages are the app's empty frame for a few seconds after the load: the
   * run waits for the form and finishes, as SBI and Canara need on a phone.
   */
  'late-login',
] as const;
export type Scene = (typeof SCENES)[number];
