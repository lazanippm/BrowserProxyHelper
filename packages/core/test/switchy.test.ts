import { describe, expect, it } from 'vitest';
import {
  compileRouting,
  createRuntime,
  parseSubscription,
  parseSwitchyBackup,
  resolveConfig,
} from '../src/index.ts';

const fixed = (host: string, extra: object = {}) => ({
  profileType: 'FixedProfile',
  fallbackProxy: { scheme: 'http', host, port: 8080 },
  bypassList: ['127.0.0.1', '[::1]', 'localhost'].map((pattern) => ({
    conditionType: 'BypassCondition',
    pattern,
  })),
  ...extra,
});
const rule = (conditionType: string, value: string | object, profileName: string) => ({
  condition: { conditionType, ...(typeof value === 'string' ? { pattern: value } : value) },
  profileName,
});
const wild = (pattern: string, profileName: string) =>
  rule('HostWildcardCondition', pattern, profileName);
const switcher = (rules: object[], defaultProfileName = 'direct') => ({
  profileType: 'SwitchProfile',
  rules,
  defaultProfileName,
});

function convert(profiles: Record<string, object>, extra: object = {}) {
  const named = Object.fromEntries(
    Object.entries(profiles).map(([name, profile]) => [`+${name}`, { name, ...profile }]),
  );
  const result = parseSwitchyBackup(JSON.stringify({ schemaVersion: 2, ...extra, ...named }));
  if (!result) throw new Error('Not recognized');
  return {
    ...result,
    messages: result.diagnostics.map((item) => item.message),
    /** Load a converted profile as the extension does and return the exit of a URL. */
    router(index = 0) {
      const parsed = parseSubscription(result.value[index]!.text);
      expect(parsed.diagnostics).toEqual([]);
      const config = resolveConfig({ config: parsed.value.config!, platform: 'firefox' });
      expect(config.diagnostics.filter((item) => item.level !== 'info')).toEqual([]);
      const sets = { 'geosite:gfw': { behavior: 'domain' as const, entries: ['+.gfw.example'] } };
      const { table, diagnostics } = compileRouting({
        config: config.value,
        mode: 'rule',
        state: { selected: {}, health: {} },
        ruleSets: sets,
      });
      expect(diagnostics).toEqual([]);
      const runtime = createRuntime();
      return (url: string) =>
        runtime.route(table, url, new URL(url).hostname.replace(/^\[|\]$/g, ''));
    },
  };
}

const A = 'PROXY a.example:8080';
const B = 'PROXY b.example:8080';

describe('SwitchyOmega backups', () => {
  it('leaves other JSON and YAML to the other parsers', () => {
    expect(parseSwitchyBackup('proxies: []')).toBeNull();
    expect(parseSwitchyBackup('{"proxies": []}')).toBeNull();
    expect(parseSwitchyBackup('{"schemaVersion": 2}')).toBeNull();
    expect(parseSwitchyBackup('{broken')).toBeNull();
  });

  it('routes hosts like the original wildcard conditions', () => {
    const result = convert({
      a: fixed('a.example'),
      b: fixed('b.example'),
      auto: switcher([
        wild('internal.site.test', 'direct'),
        wild('*.site.test', 'a'),
        wild('**.deep.test', 'a'),
        wild('one.test|.two.test', 'b'),
        wild('*.shop.*', 'b'),
        wild('203.0.*', 'a'),
        wild('198.51.100.7', 'b'),
        rule('HostRegexCondition', '^cdn[0-9]{1,3}\\.net\\.test$', 'a'),
        rule('IpCondition', { ip: '2001:db8::', prefixLength: 32 }, 'b'),
        rule('HostLevelsCondition', { minValue: 4, maxValue: 5 }, 'b'),
        rule('FalseCondition', 'everything.test', 'a'),
      ]),
    });
    expect(result.messages).toEqual([]);
    expect(result.value.map((profile) => profile.name)).toEqual(['auto']);
    const route = result.router();
    const expected: Record<string, string> = {
      'https://site.test/': A,
      'https://www.site.test/': A,
      'https://internal.site.test/': 'DIRECT',
      'https://notsite.test/': 'DIRECT',
      'https://deep.test/': 'DIRECT',
      'https://x.deep.test/': A,
      'https://one.test/': B,
      'https://www.one.test/': 'DIRECT',
      'https://two.test/': B,
      'https://a.two.test/': B,
      'https://shop.de/': B,
      'https://www.shop.fr/': B,
      'https://203.0.113.9/': A,
      'https://203.1.113.9/': 'DIRECT',
      'https://198.51.100.7/': B,
      'https://cdn12.net.test/': A,
      'https://cdn1234.net.test/': 'DIRECT',
      'https://[2001:db8::5]/': B,
      'https://a.b.c.d.test/': B,
      'https://b.c.d.test/': 'DIRECT',
      'https://everything.test/': 'DIRECT',
    };
    for (const [url, exit] of Object.entries(expected))
      expect([url, route(url)]).toEqual([url, exit]);
  });

  it('converts address patterns that only name a host, and reports the others in place', () => {
    const result = convert({
      a: fixed('a.example'),
      auto: switcher([
        rule('UrlWildcardCondition', '*://*.any.test/*', 'a'),
        rule('UrlWildcardCondition', 'http://plain.test/*|https://safe.test:8443/*', 'a'),
        rule('UrlWildcardCondition', '*://path.test/private/*', 'a'),
        rule('UrlRegexCondition', '^https://regex\\.test/x', 'a'),
        rule('KeywordCondition', 'word', 'a'),
        rule('TimeCondition', { startHour: 9, endHour: 17 }, 'a'),
        wild('last.test', 'a'),
      ]),
    });
    const route = result.router();
    expect(route('https://www.any.test/')).toBe(A);
    expect(route('https://any.test/')).toBe('DIRECT');
    expect(route('http://plain.test/')).toBe(A);
    expect(route('https://plain.test/')).toBe('DIRECT');
    expect(route('https://safe.test:8443/')).toBe(A);
    expect(route('https://safe.test/')).toBe('DIRECT');
    expect(route('http://my-word.test/')).toBe(A);
    expect(route('https://my-word.test/')).toBe('DIRECT');
    expect(route('https://path.test/private/')).toBe('DIRECT');
    expect(result.messages).toHaveLength(3);
    expect(result.messages[0]).toContain('UrlWildcard *://path.test/private/*');
    expect(result.messages[2]).toContain('Time 9–17');
    // The comment stays between the rules around it, so that it can be replaced by hand.
    expect(result.value[0]!.text).toMatch(
      /word.*\n +# Not converted: Time 9–17 → a\n +- DOMAIN,last\.test,PROXY/,
    );
  });

  it('follows nested switch profiles, virtual profiles and rule lists', () => {
    const list = ['[AutoProxy 0.2.9]', '! note', '||listed.test', '@@||ok.listed.test'].join('\n');
    const result = convert({
      a: fixed('a.example'),
      b: fixed('b.example'),
      swap: { profileType: 'VirtualProfile', defaultProfileName: 'b' },
      alias: { profileType: 'VirtualProfile', defaultProfileName: 'work' },
      work: switcher([wild('*.wiki.work.test', 'b')], 'a'),
      __ruleListOf_auto: {
        profileType: 'RuleListProfile',
        format: 'AutoProxy',
        matchProfileName: 'a',
        defaultProfileName: 'direct',
        sourceUrl: 'https://lists.test/list.txt',
        ruleList: Buffer.from(list).toString('base64'),
      },
      auto: switcher(
        [wild('*.work.test', 'alias'), wild('swap.test', 'swap')],
        '__ruleListOf_auto',
      ),
    });
    expect(result.messages).toEqual([]);
    expect(result.value.map((profile) => profile.name)).toEqual(['auto']);
    const route = result.router();
    expect(route('https://wiki.work.test/')).toBe(B);
    expect(route('https://mail.work.test/')).toBe(A);
    expect(route('https://swap.test/')).toBe(B);
    expect(route('https://www.listed.test/')).toBe(A);
    expect(route('https://ok.listed.test/')).toBe('DIRECT');
    expect(route('https://other.test/')).toBe('DIRECT');
  });

  it('reads SwitchyOmega rule lists with results and replaces the GFW list', () => {
    const ruleList = [
      '[SwitchyOmega Conditions]',
      '@with result',
      '@note For work',
      '*.b.test +b',
      '!direct.a.test',
      'H: *.a.test +a',
      'UrlRegex: ^http://x/ +a',
      '* +b',
    ].join('\n');
    const result = convert({
      a: fixed('a.example'),
      b: fixed('b.example'),
      gfw: {
        profileType: 'AutoProxyRuleListProfile',
        matchProfileName: 'a',
        defaultProfileName: 'direct',
        sourceUrl: 'https://raw.githubusercontent.com/gfwlist/gfwlist/master/gfwlist.txt',
        ruleList: '',
      },
      list: { profileType: 'RuleListProfile', format: 'Switchy', ruleList },
    });
    expect(result.value.map((profile) => profile.name)).toEqual(['gfw', 'list']);
    expect(result.messages).toEqual([expect.stringContaining('1 of 5 rules in list “list”')]);
    expect(result.router(0)('https://www.gfw.example/')).toBe(A);
    expect(result.router(0)('https://other.test/')).toBe('DIRECT');
    const route = result.router(1);
    expect(route('https://x.b.test/')).toBe(B);
    expect(route('https://direct.a.test/')).toBe(B);
    expect(route('https://www.a.test/')).toBe(A);
    expect(route('https://other.test/')).toBe(B);
  });

  it('blocks sites whose outbound cannot be converted until the user picks one', () => {
    const result = convert({
      a: fixed('a.example'),
      old: fixed('b.example', { fallbackProxy: { scheme: 'socks4', host: 'b.example', port: 1 } }),
      script: { profileType: 'PacProfile', pacScript: 'function FindProxyForURL() {}' },
      spare: { profileType: 'PacProfile', pacUrl: 'https://pac.test/' },
      auto: switcher([
        wild('old.test', 'old'),
        wild('pac.test', 'script'),
        wild('gone.test', 'gone'),
      ]),
    });
    const route = result.router();
    for (const host of ['old.test', 'pac.test', 'gone.test'])
      expect(route(`https://${host}/`)).toBe('PROXY 127.0.0.1:9');
    expect(result.messages.map((text) => text.split('. ')[0])).toEqual([
      '“old” (SOCKS4) cannot be converted',
      '“script” (Pac) cannot be converted',
      '“gone” (?) cannot be converted',
      '“spare” (Pac) cannot be converted and was left out.',
    ]);
  });

  it('keeps logins, protocols and names that rules can hold', () => {
    const result = convert({
      'Home, main': fixed('a.example', {
        fallbackProxy: { scheme: 'https', host: 'a.example', port: 443 },
        auth: { fallbackProxy: { username: 'me', password: 'p#: 1' } },
      }),
      DIRECT: fixed('[2001:db8::1]', {
        fallbackProxy: { scheme: 'socks5', host: '[2001:db8::1]', port: 1080 },
      }),
      split: fixed('c.example', { proxyForHttps: { scheme: 'http', host: 'd.example', port: 1 } }),
      auto: switcher([wild('x.test', 'Home, main'), wild('y.test', 'DIRECT')]),
    });
    const { config } = parseSubscription(result.value[0]!.text).value;
    expect(config?.proxies).toEqual([
      {
        name: 'Home main',
        type: 'http',
        server: 'a.example',
        port: 443,
        tls: true,
        username: 'me',
        password: 'p#: 1',
      },
      { name: 'DIRECT 2', type: 'socks5', server: '2001:db8::1', port: 1080 },
      { name: 'split', type: 'http', server: 'd.example', port: 1 },
      { name: 'split 2', type: 'http', server: 'c.example', port: 8080 },
    ]);
    expect(config?.rules).toEqual([
      'DOMAIN,x.test,PROXY',
      'DOMAIN,y.test,DIRECT 2',
      'MATCH,DIRECT',
    ]);
    expect(result.messages).toEqual([expect.stringContaining('“split” uses other servers')]);
  });

  it('lets users switch the proxy that most rules use', () => {
    const swap = { profileType: 'VirtualProfile', defaultProfileName: 'a' };
    const result = convert({
      a: fixed('a.example'),
      b: fixed('b.example'),
      swap,
      old: { profileType: 'PacProfile' },
      PROXY: fixed('c.example'),
      many: switcher([wild('1.test', 'a'), wild('2.test', 'b'), wild('3.test', 'b')]),
      home: switcher([wild('1.test', 'b'), wild('2.test', 'b')], 'a'),
      virtual: switcher([wild('1.test', 'old')], 'swap'),
      none: switcher([]),
    });
    const configs = result.value.map(({ text }) => parseSubscription(text).value.config!);
    const primary = configs.map((config) => {
      const name = config['x-proxyhelper']?.['primary-group'];
      return [name, config['proxy-groups']?.find((group) => group.name === name)?.proxies?.[0]];
    });
    expect(primary).toEqual([
      ['PROXY 2', 'b'],
      ['PROXY 2', 'a'],
      ['swap', 'a'],
      ['PROXY 2', 'a'],
    ]);
    expect(configs[0]!.rules).toEqual([
      'DOMAIN,1.test,a',
      'DOMAIN,2.test,PROXY 2',
      'DOMAIN,3.test,PROXY 2',
      'MATCH,DIRECT',
    ]);
  });

  it('bypasses only what every proxy in use bypasses', () => {
    const bypass = (...patterns: string[]) => ({
      bypassList: patterns.map((pattern) => ({ conditionType: 'BypassCondition', pattern })),
    });
    const result = convert({
      a: fixed('a.example', bypass('<local>', '*.lan.test', '100.64.0.0/10', 'only-a.test')),
      b: fixed('b.example', bypass('*.lan.test', '100.64.0.0/10', 'http://scheme.test')),
      unused: fixed('c.example', bypass()),
      auto: switcher([wild('*.b.test', 'b')], 'a'),
    });
    const { config } = parseSubscription(result.value[0]!.text).value;
    expect(config?.['x-proxyhelper']?.bypass).toEqual(['*.lan.test', '100.64.0.0/10']);
    expect(result.router()('https://nas.lan.test/')).toBe('DIRECT');
    expect(result.router()('https://only-a.test/')).toBe(A);
    expect(result.messages).toHaveLength(2);
  });

  it('offers the proxies in a group if the backup has no switch profile', () => {
    const result = convert({ a: fixed('a.example'), b: fixed('b.example') });
    expect(result.value.map((profile) => profile.name)).toEqual(['']);
    expect(parseSubscription(result.value[0]!.text).value.config).toMatchObject({
      'proxy-groups': [{ name: 'PROXY', type: 'select', proxies: ['a', 'b', 'DIRECT'] }],
      rules: ['MATCH,PROXY'],
    });
    expect(result.router()('https://any.test/')).toBe(A);
  });

  it('starts with the profile the user starts with and refuses loops and empty backups', () => {
    const profiles = { a: fixed('a.example'), one: switcher([], 'a'), two: switcher([], 'a') };
    const names = convert(profiles, { '-startupProfileName': 'two' }).value.map((p) => p.name);
    expect(names).toEqual(['two', 'one']);
    const loop = convert({ one: switcher([], 'two'), two: switcher([], 'one') });
    expect(loop.value).toEqual([]);
    expect(loop.diagnostics).toMatchObject([{ level: 'error', code: 'switchy.failed' }]);
    expect(convert({ direct: { profileType: 'DirectProfile' } }).diagnostics).toMatchObject([
      { level: 'error', code: 'switchy.empty' },
    ]);
  });
});
