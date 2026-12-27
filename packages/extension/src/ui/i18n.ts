import { applyLanguage, currentLanguage, type LanguagePreference } from '../i18n/language.ts';
import { zhCN } from './zh-CN.ts';

/** UI labels and messages. Load the saved preference before mounting the page. */
const en = {
  'app.name': 'ProxyHelper',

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
  'power.offOther': 'ProxyHelper is off. Another extension sets the proxy for this browser.',
  'power.inactive': 'Not active',

  'profile.default': 'Default profile',
  'profile.defaultHint': 'Manual proxies and preset rules',
  'profile.traffic': 'Used {used} / {total}',
  'profile.expire': 'Expires {date}',
  'profile.updated': 'Updated {time}',
  'profile.error': 'Update failed: {error}',

  'group.test': 'Test',
  'group.testing': 'Testing…',
  'group.sort': 'Sort by latency',

  'group.empty.unsupported':
    'This group has no compatible proxies. Traffic is blocked to prevent unintended direct connections.',
  'group.empty.filtered': 'The filter in the profile leaves this group empty.',
  'group.filter': 'Search {count} proxies',
  'group.filterEmpty': 'No matches',
  'group.type.select': 'Manual',
  'group.type.url-test': 'Auto (latency)',
  'group.type.fallback': 'Fallback',
  'group.type.load-balance': 'Load balancing',
  'member.unusable': 'Unusable',
  'member.timeout': 'Timeout',
  'member.failed': 'Failed',
  'member.untested': 'Untested',
  'member.group': 'group',

  'site.title': 'This site',
  'site.unsupported': 'This page is not proxied',
  'site.noRule': 'No rule matches this address',
  'site.bypass': 'On the bypass list for local and excluded addresses',
  'site.global': 'Global mode uses one exit for every site',
  'site.directMode': 'Direct mode connects to every site directly',
  'site.notRouted': 'ProxyHelper is not routing this site right now.',
  'site.smartOnly': 'These choices take effect in Smart mode.',
  'site.scope': 'Route for {domain} and its subdomains',
  'site.alwaysProxy': 'Always proxy',
  'site.alwaysDirect': 'Always direct',
  'site.alwaysBlock': 'Always block',
  'site.followRules': 'Follow rules',
  'site.temporary': 'Only until the browser closes',
  'site.failures': 'Failed requests on this page · {failures}',
  'site.blocked': 'Blocked by rules · {blocked}',
  'site.problemFailed': '{count} failed',
  'site.problemBlocked': '{count} blocked by a rule',
  'site.reloadNeeded': 'Reload to apply the new route',

  'route.via': 'Through {via}',
  'route.direct': 'Connects directly',
  'route.directVia': 'Connects directly ({via})',
  'route.blocked': 'Blocked',
  'route.blockedVia': 'Blocked ({via})',
  'route.probe': 'Latency test',
  'route.private': 'Preferences send private windows directly',
  'route.unrouted': 'Not routed by ProxyHelper',
  'route.unroutedReason': 'ProxyHelper was off or could not set the route',
  'route.otherProxy': 'The browser used {exit} instead',
  'route.otherDirect': 'The browser connected directly instead',
  'route.rule': 'Rule: {match}',
  'route.customRule': 'Custom rule: {match}',
  'route.siteRule': 'Site rule: {match}',
  'match.domain': '{value} only',
  'match.suffix': '{value} and its subdomains',
  'match.keyword': 'domains containing “{value}”',
  'match.geosite': 'site list “{value}”',
  'match.ruleSet': 'rule set “{value}”',
  'match.geoip': 'IP list “{value}”',
  'match.ip': 'IP range {value}',
  'match.rest': 'all other sites',

  'start.title': 'Add a proxy to get started',
  'start.text':
    'Enter the server your provider gave you, or add a subscription URL. Until then, every site connects directly.',

  'log.failuresOnly': 'Failures only',
  'log.search': 'Filter by URL',
  'log.clear': 'Clear',
  'log.empty': 'No requests',
  'log.hint':
    'The log clears when the service worker restarts. Routes reflect the rules in effect at request time.',
  'log.ruleFor': 'Add a site rule for {domain}',
  'log.proxyAdded': 'New requests to {domain} and its subdomains always use the proxy.',
  'log.directAdded': 'New requests to {domain} and its subdomains always connect directly.',
  'log.type.page': 'Page',
  'log.type.frame': 'Frame',
  'log.type.script': 'Script',
  'log.type.style': 'Style',
  'log.type.image': 'Image',
  'log.type.font': 'Font',
  'log.type.media': 'Media',
  'log.type.fetch': 'Fetch',
  'log.type.ping': 'Beacon',
  'log.type.other': 'Other',

  'banner.otherExtension':
    'Another extension controls the proxy settings. Disable it to use ProxyHelper.',
  'banner.manageExtensions': 'Manage extensions',
  'banner.notControllable': 'Browser policy prevents extensions from changing proxy settings.',
  'banner.applyError': 'Could not apply proxy settings. {error}',
  'access.unrouted':
    'ProxyHelper is not allowed on all websites. Firefox opens the others directly, without the proxy.',
  'access.limited':
    'ProxyHelper is not allowed on all websites. The others see your real time zone and language.',
  'access.allow': 'Allow access',
  'banner.downloading': 'Downloading rule sets: {names}',
  'banner.missing':
    'Rule sets did not load: {names}. Their sites follow the other rules and may connect directly.',
  'banner.missingReason': 'Reason: {error}',
  'banner.retry': 'Try again',

  'banner.keepsLogin':
    'The browser is still signed in to this server with the login it used before, so “{name}” is not in use yet. Restart the browser to switch.',
  'banner.noUsable':
    'This profile has no compatible proxies. Browsers support HTTP, HTTPS and SOCKS5. See About for details.',

  'common.settings': 'Settings',
  'common.save': 'Save',
  'common.listSeparator': ', ',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.deleted': 'Deleted {name}.',
  'common.undo': 'Undo',
  'common.edit': 'Edit',
  'common.close': 'Close',
  'common.unsaved': 'Unsaved changes',
  'proxies.discard': 'Discard the unsaved changes to this proxy?',
  'common.lineProblem': 'Line {line}: {message}',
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

  'nav.profiles': 'Profiles',
  'nav.proxies': 'Proxies',
  'nav.groups': 'Groups',
  'nav.rules': 'Rules',
  'nav.log': 'Request log',
  'nav.identity': 'Identity & privacy',
  'nav.search': 'Search settings',
  'nav.noMatch': 'No matching settings',
  'nav.io': 'Import / export',
  'nav.settings': 'Preferences',
  'nav.diagnostics': 'Diagnostics',
  'nav.about': 'About',

  'profiles.addRemote': 'Add subscription',
  'profiles.addLocal': 'Import local profile',
  'profiles.url': 'Subscription URL',
  'profiles.name': 'Name (optional)',
  'profiles.userAgent': 'User-Agent (optional, default clash.meta)',
  'profiles.localText':
    'Clash or Mihomo configuration, share links (one per line), or a backup file of SwitchyOmega or ZeroOmega',
  'profiles.alsoAdded': 'Also added: {names}.',
  'profiles.notConverted': 'Not converted: {count}',
  'profiles.notConvertedHint':
    'Comments in the profile mark the rules that were left out, so you can replace them there.',
  'profiles.adding': 'Adding…',
  'profiles.added': 'Added {name}.',
  'profiles.updating': 'Updating…',
  'profiles.updated': 'Updated {name}.',
  'profiles.nowInUse': 'It is now in use.',
  'profiles.usable': 'This browser can use {usable} of {proxies} proxies.',
  'profiles.needClient': 'These types need a separate client: {types}.',
  'profiles.noneUsable':
    'Browsers can connect only to HTTP, HTTPS and SOCKS5 proxies. To use the others, run a Clash or Mihomo client on this computer and add its HTTP port under Proxies.',
  'profiles.refreshFailed':
    'Could not update {name}. The last working copy stays in place. {error}',
  'profiles.discard': 'Discard unsaved changes to “{name}”?',
  'profiles.chooseFile': 'Choose file',
  'profiles.remote': 'Subscription',
  'profiles.local': 'Local',

  'profiles.readOnly': 'To edit this subscription, export it and import it as a local profile.',
  'profiles.stats':
    '{proxies} proxies ({usable} usable) · {groups} groups · {rules} rules ({skipped} inactive)',

  'proxies.manual': 'Manual proxies',
  'proxies.manualHint':
    'Manual proxies appear first in the primary group and remain available when you switch profiles.',
  'proxies.add': 'Add a proxy',
  'proxies.editing': 'Edit {name}',
  'proxies.type': 'Type',
  'proxies.typeHint':
    'Type is how the browser reaches the proxy, not which sites it opens. Choose HTTP unless your provider says otherwise. HTTPS encrypts the connection to the proxy.',
  'proxies.server': 'Server (or paste a full address)',
  'proxies.serverExample': 'proxy.example.com',
  'proxies.port': 'Port',
  'proxies.username': 'Username (optional)',
  'proxies.password': 'Password (optional)',
  'proxies.name': 'Name (optional)',
  'proxies.socksLogin':
    'Chrome and Edge cannot send a username or password to a SOCKS5 proxy. Use an HTTP port from the same provider, ask them to allow your IP address, or use Firefox.',
  'proxies.unsupportedLink':
    'Browsers cannot connect to {type} proxies. To keep this one for export, add it under Import a list.',
  'proxies.saved': 'Saved {name}.',
  'proxies.savedUnusable': 'Saved {name}, but this browser cannot use it. {reason}',
  'proxies.notInUse': 'It is not in use yet.',
  'proxies.useNow': 'Use now',
  'proxies.inUseSmart':
    '{name} is the current exit. Smart mode uses it where the rules call for a proxy. To use it for every site, choose Global in the popup.',
  'proxies.inUseGlobal': '{name} is the current exit for every site.',
  'proxies.nowUses': 'Sites that used it now go through {name}.',
  'proxies.nowDirect': 'Sites that used it now connect directly.',
  'proxies.nowBlocked': 'Sites that used it are now blocked because no other proxy is available.',
  'proxies.rulesInactive':
    'Custom rules that send sites to it: {count}. They no longer apply until you choose another target.',
  'proxies.testOk': '{name} works. It answered in {delay} ms.',
  'proxies.testStatus':
    '{name} answered with HTTP {status} instead of the test page. Check the username and password, and whether your plan is still active.',
  'proxies.testFailed':
    '{name} did not answer. Check the server, port, type and password, or try again later.',
  'proxies.import': 'Import a list',
  'proxies.importHint':
    'Enter one proxy per line, as an http://, https:// or socks5:// link or as host:port:user:password. Links of other protocols can be imported but cannot run in a browser.',
  'proxies.plainType': 'Type of the addresses without a link',
  'proxies.imported': 'Imported proxies: {count}.',
  'proxies.importUnusable':
    'This browser cannot use {count} of them. They stay available for export.',
  'proxies.importRejected': 'These lines were not imported. Correct them and add them again.',
  'proxies.fromProfile': 'Proxies in the profile',

  'rules.custom': 'Custom rules',
  'rules.changed': 'Saved rules have changed. Copy your edits before loading the latest rules.',
  'rules.loadSaved': 'Load saved rules',
  'rules.customHint':
    'Enter one Mihomo rule per line. Custom rules take precedence over profile rules. Start a line with # to add a note.',
  'rules.customProblems': 'These lines have no effect until you correct them.',
  'rules.sites': 'Site rules',
  'rules.sitesHint':
    'Set these from the popup while visiting a site. They come before all other rules and include subdomains.',
  'rules.tester': 'Rule tester',
  'rules.testerHint': 'Enter a URL to see which rule and proxy it uses',
  'rules.testerOff':
    'ProxyHelper is not routing traffic right now. This is the route after you turn it on.',
  'rules.testerDetails': 'Technical details',
  'rules.testerRule': 'Rule {number}',
  'rules.test': 'Test',
  'rules.skipped': 'Inactive rules',

  'backup.title': 'Backup',
  'backup.hint':
    'Save your profiles, subscriptions, manual proxies, rules, selections and preferences in one file. Logs, latency results and downloaded rule lists are left out.',
  'backup.download': 'Download backup',
  'backup.choose': 'Restore from file…',
  'backup.private':
    'The backup contains your passwords and subscription links, so keep it private. Restore only files you made yourself.',
  'backup.from': 'Backup from {date}',
  'backup.warning':
    'Restoring replaces everything stored in this browser. You can undo it for 24 hours.',
  'backup.replace': 'Replace my data',
  'backup.restored':
    'Backup restored on {time}. Undo brings back the earlier data and drops changes made since.',

  'io.export': 'Export profile',
  'io.profile': 'Profile',
  'io.preview': 'Preview',
  'io.includeOverlay': 'Include manual proxies, site rules and custom rules',
  'io.redact': 'Hide credentials and private links',
  'io.hintPlain':
    'The YAML works directly with Clash and Mihomo. It contains your passwords and subscription links, so keep it private.',
  'io.hintRedacted':
    'Usernames, passwords, keys, tokens and private links are masked, so the file no longer connects. Server addresses, names and rules stay visible. Check them before sharing.',

  'settings.preset': 'Preset rules for the default profile and proxy-only subscriptions',
  'settings.preset.gfw': 'Smart (proxy only sites on the GFW list)',
  'settings.preset.cn': 'Bypass mainland China (proxy other sites)',
  'settings.language': 'Language',
  'settings.language.auto': 'Follow browser',
  'settings.localResolve':
    'Resolve domains locally for IP rules (may reveal visited domains to your DNS server)',
  'settings.bypass': 'Additional bypass entries (one domain, *.domain or CIDR per line)',
  'settings.bypassInvalid': '“{entry}” is not a domain, *.domain or CIDR and has no effect.',
  'settings.userAgent': 'User-Agent for subscription downloads',
  'settings.autoTest':
    'Run periodic latency tests and select proxies automatically (url-test / fallback)',
  'settings.geodata': 'GEOSITE / GEOIP list base URL',
  'settings.requestLog': 'Log requests',
  'settings.incognito': 'Private windows',
  'settings.incognito.same': 'Same as normal windows',
  'settings.incognito.direct': 'Always direct',
  'settings.incognito.notAllowed': 'Not allowed',
  'settings.incognito.off':
    'Your browser keeps ProxyHelper out of private windows, so they do not use your proxies. To change this, allow private windows in the extension details.',
  'settings.incognito.open': 'Extension details',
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
  'identity.excludeInvalid': '“{entry}” is not a domain and has no effect.',
  'identity.excludeAuto':
    'Domains that your rules or bypass list connect directly also keep their real values. Total excluded domains · {count}',
  'identity.excludeOmitted':
    'The list is full. Direct domains that see the exit identity instead · {count}',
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
  'identity.reason.access': 'Website access needed',
  'identity.reason.off': 'Turned off',
  'identity.reason.direct': 'Not going through a proxy',
  'identity.reason.unrecognized': 'Exit location not recognized',
  'identity.reason.empty': 'Fixed identity is empty',
  'identity.exit': 'Exit: {exit}',
  'identity.basis': 'Basis: {basis}',
  'identity.real': 'Real values',
  'identity.webrtcState': 'WebRTC policy: {value}',
  'identity.webrtc.default': 'browser default',
  'identity.webrtc.other':
    'Another extension controls WebRTC settings. ProxyHelper will leave them unchanged.',
  'identity.webrtc.unsupported': 'This browser does not support WebRTC policies',
  'identity.reloadAll': 'Reload all pages',
  'identity.reloadActive': 'Reload page',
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

  'diagnostics.filter': 'Show',
  'diagnostics.all': 'All',
  'diagnostics.error': 'Error',
  'diagnostics.warn': 'Warning',
  'diagnostics.info': 'Note',
  'diagnostics.none': 'No issues',
  'diagnostics.noMatch': 'Nothing at this level',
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
