/** Identity settings from the background process. This is the only contract between the extension and the page. */
export interface IdentityConfig {
  /** IANA time zone, e.g. `America/New_York`. Omit to keep the actual time zone. */
  timezone?: string;
  /** Language tags in order of preference, e.g. `['en-US', 'en']`. Omit to keep the actual language. */
  locales?: string[];
  /** Hide WebRTC APIs. Defaults to false. */
  hideWebRtc?: boolean;
}
