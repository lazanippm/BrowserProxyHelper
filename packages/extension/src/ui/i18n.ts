import { applyLanguage, currentLanguage, type LanguagePreference } from '../i18n/language.ts';
import { zhCN } from './zh-CN.ts';

/** UI labels and messages. Load the saved preference before mounting the page. */
const en = {
  'app.name': 'ProxyHelper',
  'app.tagline': 'One-click proxy with per-domain routing',
  'status.checking': 'Connecting to the background service…',
  'status.ok': 'Background service connected · v{version}',
  'status.down': 'Background service unavailable ({reason})',

  'mode.rule': 'Smart',
  'mode.global': 'Global',
  'mode.direct': 'Direct',
  'mode.rule.hint': 'Route by rules',
  'mode.global.hint': 'Proxy everything',
  'mode.direct.hint': 'No proxy',
  'power.on': 'On',
  'power.off': 'Off',
  'power.offHint': 'The proxy is off. Your browser is using system settings.',

  'profile.default': 'Default profile',
  'profile.defaultHint': 'Manual proxies and preset rules',
  'profile.traffic': 'Used {used} / {total}',
  'profile.expire': 'Expires {date}',
  'profile.updated': 'Updated {time}',
  'profile.error': 'Update failed: {error}',

  'group.test': 'Test',
  'group.testing': 'Testing…',
  'group.now': 'Now: {name}',
  'group.empty.unsupported':
    'This group has no compatible proxies. Traffic is blocked to prevent unintended direct connections.',
  'group.empty.filtered': 'No proxies match the filter.',
  'group.type.select': 'Manual',
  'group.type.url-test': 'Auto (latency)',
  'group.type.fallback': 'Fallback',
  'group.type.load-balance': 'Load balancing',
  'member.unusable': 'Unusable',
  'member.timeout': 'Timeout',
  'member.untested': 'Untested',
  'member.group': 'group',

  'site.title': 'This site',
  'site.unsupported': 'This page is not proxied',
  'site.rule': 'Rule: {rule}',
  'site.noRule': 'No rule matched. Connecting directly.',
  'site.bypass': 'This site bypasses the proxy.',
  'site.global': 'Global mode',
  'site.directMode': 'Direct mode',
  'site.via': 'Exit: {via}',
  'site.alwaysProxy': 'Always proxy',
  'site.alwaysDirect': 'Always direct',
  'site.followRules': 'Follow rules',
  'site.failures': 'Failed requests on this page · {failures}',

  'log.failuresOnly': 'Failures only',
  'log.search': 'Filter by URL',
  'log.clear': 'Clear',
  'log.empty': 'No requests',
  'log.hint':
    'The log clears when the service worker restarts. Routes reflect the rules in effect at request time.',
  'log.ruleFor': 'Add a site rule for {domain}',

  'banner.otherExtension':
    'Another extension controls the proxy settings. Disable it to use ProxyHelper.',
  'banner.notControllable': 'Browser policy prevents extensions from changing proxy settings.',
  'banner.applyError': 'Could not apply proxy settings. {error}',
  'banner.downloading': 'Downloading rule sets: {names}',
  'banner.missing': 'Waiting for rule sets ({names}). The affected rules are inactive.',
  'banner.diagnostics': '{errors} errors, {warnings} warnings in the profile',
  'banner.noUsable':
    'This profile has no compatible proxies. Browsers support HTTP, HTTPS and SOCKS5. See About for details.',

  'common.settings': 'Settings',
  'common.save': 'Save',
  'common.listSeparator': ', ',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.add': 'Add',
  'common.update': 'Update',
  'common.use': 'Use',
  'common.inUse': 'In use',
  'common.rename': 'Rename',
  'common.view': 'View',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.download': 'Download',
  'common.loading': 'Loading…',
  'common.none': 'None',
  'common.confirmDelete': 'Delete “{name}”?',

  'options.title': 'Settings',
  'nav.profiles': 'Profiles',
  'nav.proxies': 'Proxies',
  'nav.groups': 'Groups',
  'nav.rules': 'Rules',
  'nav.log': 'Request log',
  'nav.identity': 'Identity & privacy',
  'nav.search': 'Search',
  'nav.io': 'Import / export',
  'nav.settings': 'Preferences',
  'nav.diagnostics': 'Diagnostics',
  'nav.about': 'About',

  'profiles.addRemote': 'Add subscription',
  'profiles.addLocal': 'Import local profile',
  'profiles.url': 'Subscription URL',
  'profiles.name': 'Name (optional)',
  'profiles.userAgent': 'User-Agent (optional, default clash.meta)',
  'profiles.localName': 'Name',
  'profiles.localText': 'Paste a Clash or Mihomo configuration or share links',
  'profiles.chooseFile': 'Choose file',
  'profiles.remote': 'Subscription',
  'profiles.local': 'Local',
  'profiles.edit': 'Edit profile',
  'profiles.readOnly': 'To edit this subscription, export it and import it as a local profile.',
  'profiles.stats':
    '{proxies} proxies ({usable} usable) · {groups} groups · {rules} rules ({skipped} inactive)',

  'proxies.manual': 'Manual proxies',
  'proxies.manualHint':
    'Manual proxies appear first in the primary group and remain available when you switch profiles.',
  'proxies.type': 'Type',
  'proxies.server': 'Server',
  'proxies.port': 'Port',
  'proxies.username': 'Username (optional)',
  'proxies.password': 'Password (optional)',
  'proxies.name': 'Name',
  'proxies.import': 'Import share links',
  'proxies.importHint':
    'Enter one http://, https:// or socks5:// link per line. Other protocols can be imported but cannot run in a browser.',
  'proxies.imported': 'Imported {count} proxies',
  'proxies.fromProfile': 'Proxies in the profile',
  'proxies.duplicate': 'Duplicate name: {name}',

  'rules.custom': 'Custom rules',
  'rules.customHint':
    'Enter one Mihomo rule per line. Custom rules take precedence over profile rules. Example — DOMAIN-SUFFIX,example.com,DIRECT',
  'rules.sites': 'Site rules',
  'rules.tester': 'Rule tester',
  'rules.testerHint': 'Enter a URL to see which rule and proxy it uses',
  'rules.test': 'Test',
  'rules.active': 'Active rules',
  'rules.skipped': 'Inactive',

  'io.export': 'Export profile',
  'io.includeOverlay': 'Include manual proxies and custom rules',
  'io.redact': 'Hide passwords and subscription URLs',
  'io.exportHint': 'The exported YAML works directly with Clash / Mihomo',

  'settings.preset': 'Preset rules for the default profile and proxy-only subscriptions',
  'settings.preset.gfw': 'Smart (proxy only sites on the GFW list)',
  'settings.preset.cn': 'Bypass mainland China (proxy other sites)',
  'settings.language': 'Language',
  'settings.language.auto': 'Follow browser',
  'settings.localResolve':
    'Resolve domains locally for IP rules (may reveal visited domains to your DNS server)',
  'settings.bypass': 'Additional bypass entries (one domain, *.domain or CIDR per line)',
  'settings.userAgent': 'User-Agent for subscription downloads',
  'settings.autoTest':
    'Run periodic latency tests and select proxies automatically (url-test / fallback)',
  'settings.geodata': 'GEOSITE / GEOIP list base URL',
  'settings.requestLog': 'Log requests',
  'settings.incognito': 'Incognito windows',
  'settings.incognito.same': 'Same as normal windows',
  'settings.incognito.direct': 'Always direct (requires “Allow in Incognito”)',
  'settings.saved': 'Saved',

  'identity.hint':
    'Match the time zone and language websites see to your exit node and limit WebRTC IP leaks. Reload open pages after changing your identity.',
  'identity.mode': 'Time zone & language',
  'identity.mode.off': 'Do not spoof (use real values)',
  'identity.mode.auto': 'Follow the exit node',
  'identity.mode.fixed': 'Always use a fixed identity',
  'identity.country': 'Region',
  'identity.country.none': '(none)',
  'identity.timezone': 'Time zone',
  'identity.timezone.auto': '(from region)',
  'identity.locales':
    'Languages (comma-separated, primary first). Leave blank to use regional defaults.',
  'identity.fallback': 'When the exit location is unknown',
  'identity.fallback.none': 'Do not spoof',
  'identity.fallback.use': 'Use the identity below',
  'identity.parts': 'What to spoof',
  'identity.part.timezone': 'Time zone (Date, Intl, Temporal)',
  'identity.part.language': 'Language (navigator.language, Intl)',
  'identity.part.acceptLanguage': 'Accept-Language request header',
  'identity.exitLookup':
    'If the location is unknown, look up the exit IP through the proxy using ip-api.com. Results are cached for 24 hours.',
  'identity.exclude': 'Excluded sites (one domain per line, including subdomains)',
  'identity.excludeAuto':
    'Also excludes domains listed in direct rules. Total excluded domains · {count}',
  'identity.webrtc': 'WebRTC leak protection',
  'identity.webrtc.when': 'Restrict WebRTC',
  'identity.webrtc.proxied': 'When the exit is a proxy',
  'identity.webrtc.always': 'Always',
  'identity.webrtc.never': 'Never',
  'identity.webrtc.policy': 'Restriction',
  'identity.webrtc.policy.disable_non_proxied_udp': 'Disable non-proxied UDP (recommended)',
  'identity.webrtc.policy.default_public_interface_only': 'Expose only the default public address',
  'identity.webrtc.policy.proxy_only': 'Require a proxy (Firefox only)',
  'identity.webrtc.hideApi':
    'Hide the WebRTC API (breaks video calls and can be detected by websites)',
  'identity.current': 'Current identity',
  'identity.source.binding': 'Profile binding',
  'identity.source.name': 'Node name',
  'identity.source.lookup': 'Exit IP lookup',
  'identity.source.fallback': 'Default identity',
  'identity.source.fixed': 'Fixed identity',
  'identity.source.none': 'Not spoofed',
  'identity.reason.off': 'Turned off',
  'identity.reason.direct': 'Not going through a proxy',
  'identity.reason.unrecognized': 'Exit location not recognized',
  'identity.reason.empty': 'Fixed identity is empty',
  'identity.exit': 'Exit: {exit}',
  'identity.basis': 'Basis: {basis}',
  'identity.real': 'real value',
  'identity.webrtcState': 'WebRTC policy: {value}',
  'identity.webrtc.default': 'browser default',
  'identity.webrtc.other':
    'Another extension controls WebRTC settings. ProxyHelper will leave them unchanged.',
  'identity.webrtc.unsupported': 'This browser does not support WebRTC policies',
  'identity.reloadAll': 'Reload all pages',
  'identity.reloadActive': 'Reload this page',
  'identity.reloadNeeded': 'Reload to apply the new identity',
  'identity.reloaded': 'Reloaded {count} pages',
  'identity.lookup.pending': 'Looking up exit IP…',
  'identity.lookup.ok': 'Exit IP is in {place}',
  'identity.lookup.error': 'Exit IP lookup failed: {error}',
  'identity.lookup.refresh': 'Look up again',
  'identity.limits':
    'Workers still see your real time zone and language. Websites may detect the changes through stack traces or other signals.',
  'popup.identity': 'Identity',
  'popup.identityOff': 'Not spoofed',
  'popup.pickGroup': 'Choose a proxy group to show',

  'hint.blocked':
    'Blocked by a rule ({rule}). To allow it, set this site to “always proxy” or “always direct”.',
  'hint.auth-no-challenge':
    'The proxy for “{node}” rejected the connection without an HTTP 407 challenge. Chrome and Edge wait for that challenge before sending credentials. Tools such as curl can send them immediately. Ask your provider about IP allowlisting, use a local Clash or Mihomo proxy, or use ProxyHelper in Firefox to send credentials when connecting.',
  'hint.auth-refused':
    'The proxy for “{node}” returned HTTP 403 even though the extension sent your credentials. Check your password and ask the provider whether it restricts access by IP address or blocks this site.',
  'hint.auth-rejected':
    'The proxy rejected the credentials for “{node}”. Check the username and password.',
  'hint.auth-missing':
    'Proxy {proxy} requires authentication. Enter a username and password for “{node}”.',
  'hint.tunnel-refused':
    'The proxy for “{node}” refused the connection. It may be unable to reach the site (502 or 503), may block it (403), or may be a different service (400). Use curl to inspect the response.',
  'hint.proxy-unreachable':
    'Cannot reach {proxy} for “{node}”. Check the host and port. The proxy may be offline.',
  'hint.proxy-closed':
    'Proxy {proxy} for “{node}” closed the connection. Check whether the port expects SOCKS or HTTPS with TLS, and whether the proxy can reach this site.',
  'hint.proxy-certificate':
    'The browser does not trust the HTTPS certificate for {proxy}. Extensions cannot skip certificate checks.',
  'hint.proxy-timeout':
    'The request through {proxy} for “{node}” timed out. The proxy may be slow or offline.',
  'hint.socks-failed':
    'The SOCKS5 connection through {proxy} for “{node}” failed. Chrome and Edge do not support SOCKS5 password authentication.',
  'hint.status': ' (the proxy answered the authentication warm-up with HTTP {status})',
  'site.lastFailure': 'Last failure: {error}',

  'diagnostics.none': 'No issues',
  'diagnostics.refresh': 'Re-download rule sets',

  'about.flags':
    'Flag artwork from Twemoji (© Twitter, Inc and other contributors), licensed under',
  'about.text':
    'ProxyHelper is an open-source browser proxy extension (GPL-3.0). It supports HTTP, HTTPS and SOCKS5 proxies. Protocols such as Shadowsocks and VMess require a separate client. To encrypt the connection to your proxy, use an HTTPS proxy.',
} as const;

export type MessageKey = keyof typeof en;

export { currentLanguage };

export function setLanguage(preference: LanguagePreference): void {
  applyLanguage(preference);
  if (typeof document !== 'undefined') document.documentElement.lang = currentLanguage();
}

export function t(key: MessageKey, params: Record<string, string | number> = {}): string {
  const dictionary: Record<MessageKey, string> = currentLanguage() === 'zh-CN' ? zhCN : en;
  return dictionary[key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
