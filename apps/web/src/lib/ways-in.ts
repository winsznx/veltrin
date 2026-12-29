/** The ways into the app, worded the same in the public header, its phone menu and the landing's hero. */
export const WAYS_IN = {
  start: { label: "Start with a passkey", to: "/start" },
  signIn: { label: "Sign in with your passkey", to: "/recover" },
  wallet: { label: "Connect wallet", to: "/connect" },
  demo: { label: "Open the demo", to: "/demo" },
} as const;
