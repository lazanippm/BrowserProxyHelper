/**
 * Convert the settings of a share link to mihomo fields. Browsers cannot use these protocols, so a lost setting would
 * only show in the client that receives the export. Keep track of settings without a counterpart and report them.
 *
 * The names follow the VLESS share link proposal, SIP002, the Hysteria 2 URI scheme and v2rayN.
 */
import type { ProxyBase } from '../model/types.ts';

type Fields = Record<string, unknown>;

const isOn = (value: string | undefined) => value === '1' || value?.toLowerCase() === 'true';
const listOf = (value: string) => value.split(',').map((item) => item.trim());

export class LinkOptions {
  private readonly rest = new Map<string, string>();
  private readonly lost: string[] = [];

  constructor(settings: Record<string, unknown>) {
    for (const [name, value] of Object.entries(settings)) {
      const isScalar = ['string', 'number', 'boolean'].includes(typeof value);
      if (isScalar && value !== '') this.rest.set(name, String(value));
    }
  }

  /** Return the first of these settings that is present and count all of them as converted. */
  take(...names: string[]): string | undefined {
    const found = names.map((name) => this.rest.get(name)).find((value) => value !== undefined);
    for (const name of names) this.rest.delete(name);
    return found;
  }

  /** Report a setting whose value has no counterpart. Values can be secret, so name them only if they are not. */
  lose(setting: string): void {
    this.lost.push(setting);
  }

  /** Settings that were not converted, including those that nobody asked for. */
  unconverted(): string[] {
    return [...this.lost, ...this.rest.keys()];
  }
}

/** TLS and Reality. VMess and VLESS name the server in `servername`, other protocols in `sni`. */
export function tlsFields(options: LinkOptions, serverName: 'servername' | 'sni'): Fields {
  const fields: Fields = {};
  const security = options.take('security');
  const name = options.take('sni', 'peer');
  const alpn = options.take('alpn');
  const client = options.take('fp');
  const pin = options.take('pcs', 'pinSHA256');
  const publicKey = options.take('pbk');
  const shortId = options.take('sid');
  // The start page of the crawler that hides Reality connections. Clients work without it.
  options.take('spx');
  if (security === 'tls' || security === 'reality') {
    if (serverName === 'servername') fields.tls = true;
  } else if (security && (security !== 'none' || serverName === 'sni')) {
    options.lose(`security=${security}`);
  }
  if (name) fields[serverName] = name;
  if (alpn) fields.alpn = listOf(alpn);
  if (client) fields['client-fingerprint'] = client;
  if (isOn(options.take('allowInsecure', 'allow_insecure', 'insecure'))) {
    fields['skip-cert-verify'] = true;
  }
  if (pin && /^([0-9a-f]{2}:?){32}$/i.test(pin)) fields.fingerprint = pin;
  else if (pin) options.lose('pcs');
  if (publicKey) {
    fields['reality-opts'] = {
      'public-key': publicKey,
      ...(shortId ? { 'short-id': shortId } : {}),
    };
  }
  return fields;
}

/** The transport below VMess, VLESS and Trojan. */
export function transportFields(options: LinkOptions): Fields {
  const type = options.take('type') ?? 'tcp';
  const header = options.take('headerType') ?? 'none';
  const host = options.take('host');
  const path = options.take('path');
  switch (type) {
    case 'tcp':
    case 'raw':
      if (header !== 'http') return {};
      return {
        network: 'http',
        'http-opts': {
          path: listOf(path ?? '/'),
          ...(host ? { headers: { Host: listOf(host) } } : {}),
        },
      };
    case 'ws':
    case 'httpupgrade': {
      // Clients put the size of early data into the path.
      const early = /^(.*?)[?&]ed=(\d+)$/.exec(path ?? '');
      return {
        network: 'ws',
        'ws-opts': {
          path: (early ? early[1] : path) || '/',
          ...(host ? { headers: { Host: host } } : {}),
          ...(type === 'httpupgrade' ? { 'v2ray-http-upgrade': true } : {}),
          ...(early && type === 'ws'
            ? {
                'max-early-data': Number(early[2]),
                'early-data-header-name': 'Sec-WebSocket-Protocol',
              }
            : {}),
          ...(early && type === 'httpupgrade' ? { 'v2ray-http-upgrade-fast-open': true } : {}),
        },
      };
    }
    case 'h2':
    case 'http':
      return {
        network: 'h2',
        'h2-opts': { ...(host ? { host: listOf(host) } : {}), path: path ?? '/' },
      };
    case 'grpc': {
      const service = options.take('serviceName') ?? '';
      const mode = options.take('mode') ?? 'gun';
      if (mode !== 'gun') options.lose(`mode=${mode}`);
      return { network: 'grpc', 'grpc-opts': { 'grpc-service-name': service } };
    }
    case 'xhttp':
    case 'splithttp': {
      const mode = options.take('mode');
      return {
        network: 'xhttp',
        'xhttp-opts': {
          path: path ?? '/',
          ...(host ? { host } : {}),
          ...(mode && mode !== 'auto' ? { mode } : {}),
        },
      };
    }
    default:
      options.lose(`type=${type}`);
      return { network: type };
  }
}

/** A SIP003 plugin such as `obfs-local;obfs=http;obfs-host=example.com`, where a backslash escapes a character. */
export function pluginFields(options: LinkOptions): Fields {
  const text = options.take('plugin');
  if (!text) return {};
  const [name = '', ...parts] = (text.match(/(\\.|[^;\\])+/g) ?? []).map((part) =>
    part.replace(/\\(.)/g, '$1'),
  );
  const settings = new LinkOptions(
    Object.fromEntries(
      parts.map((part) => {
        const equals = part.indexOf('=');
        return equals < 0 ? [part, 'true'] : [part.slice(0, equals), part.slice(equals + 1)];
      }),
    ),
  );
  const fields: Fields = { plugin: name };
  if (name === 'obfs-local' || name === 'simple-obfs' || name === 'obfs') {
    const host = settings.take('obfs-host');
    fields.plugin = 'obfs';
    fields['plugin-opts'] = {
      mode: settings.take('obfs') ?? 'http',
      ...(host ? { host } : {}),
    };
  } else if (name === 'v2ray-plugin') {
    const mode = settings.take('mode') ?? 'websocket';
    if (mode !== 'websocket') options.lose(`plugin mode=${mode}`);
    const host = settings.take('host');
    const path = settings.take('path');
    const mux = settings.take('mux');
    fields['plugin-opts'] = {
      mode,
      ...(isOn(settings.take('tls')) ? { tls: true } : {}),
      ...(host ? { host } : {}),
      ...(path ? { path } : {}),
      ...(mux ? { mux: mux !== '0' } : {}),
    };
  } else {
    options.lose(`plugin=${name}`);
    return fields;
  }
  for (const setting of settings.unconverted()) options.lose(`plugin ${setting}`);
  return fields;
}

/** Settings of one protocol beyond its login. */
export function protocolFields(options: LinkOptions, type: string): Partial<ProxyBase> {
  switch (type) {
    case 'vless': {
      const flow = options.take('flow');
      const encryption = options.take('encryption') ?? 'none';
      const packets = options.take('packetEncoding');
      return {
        udp: true,
        ...(flow ? { flow } : {}),
        ...(encryption !== 'none' ? { encryption } : {}),
        ...(packets && packets !== 'none' ? { 'packet-encoding': packets } : {}),
        ...tlsFields(options, 'servername'),
        ...transportFields(options),
      };
    }
    case 'vmess':
      return { udp: true, ...tlsFields(options, 'servername'), ...transportFields(options) };
    case 'trojan':
      return { udp: true, ...tlsFields(options, 'sni'), ...transportFields(options) };
    case 'anytls':
      return { udp: true, ...tlsFields(options, 'sni') };
    case 'hysteria2': {
      const obfs = options.take('obfs');
      const password = options.take('obfs-password');
      const ports = options.take('mport');
      const up = options.take('upmbps');
      const down = options.take('downmbps');
      return {
        ...(ports ? { ports } : {}),
        ...(obfs && obfs !== 'none' ? { obfs, 'obfs-password': password ?? '' } : {}),
        ...(up ? { up: `${up} Mbps` } : {}),
        ...(down ? { down: `${down} Mbps` } : {}),
        ...tlsFields(options, 'sni'),
      };
    }
    case 'tuic': {
      const congestion = options.take('congestion_control');
      const relay = options.take('udp_relay_mode');
      return {
        ...(congestion ? { 'congestion-controller': congestion } : {}),
        ...(relay ? { 'udp-relay-mode': relay } : {}),
        ...(isOn(options.take('disable_sni')) ? { 'disable-sni': true } : {}),
        ...(isOn(options.take('reduce_rtt', 'zero_rtt_handshake')) ? { 'reduce-rtt': true } : {}),
        ...tlsFields(options, 'sni'),
      };
    }
    default:
      return {};
  }
}
