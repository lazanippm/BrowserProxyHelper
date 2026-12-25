import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const browsers = ['chrome', 'edge', 'firefox'] as const;
type Browser = (typeof browsers)[number];

// Chrome accepts components from 0 through 65535, with no leading zeros.
export function browserVersion(tag: string): string {
  const version = tag.slice(1);
  const parts = version.split('.');
  if (
    !tag.startsWith('v') ||
    parts.length !== 3 ||
    parts.some((part) => !/^(0|[1-9][0-9]{0,4})$/.test(part) || Number(part) > 65535) ||
    version === '0.0.0'
  ) {
    throw new Error('Expected a nonzero vX.Y.Z tag with components from 0 to 65535');
  }
  return version;
}

const required = [
  'manifest.json',
  'background.js',
  'options.html',
  'popup.html',
  'inject/apply.js',
  'inject/zones.json',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json',
];

interface Manifest {
  version: string;
  manifest_version: number;
  background?: { service_worker?: string; scripts?: string[] };
  browser_specific_settings?: { gecko?: { id?: string } };
}

export function checkPackage(
  browser: Browser,
  version: string,
  files: string[],
  manifest: Manifest,
) {
  const names = new Set(files);
  if (names.size !== files.length || required.some((file) => !names.has(file))) {
    throw new Error(`${browser}: missing or duplicate files`);
  }
  for (const file of files) {
    if (
      !required.includes(file) &&
      !/^(?:assets\/[\w.-]+\.(?:css|woff2)|chunks\/[\w.-]+\.js|icon\/\d+\.png|inject\/[\w/-]+\.js)$/.test(
        file,
      )
    ) {
      throw new Error(`${browser}: unexpected archive entry ${file}`);
    }
  }
  if (manifest.version !== version || manifest.manifest_version !== 3) {
    throw new Error(`${browser}: expected Manifest V3 and version ${version}`);
  }
  const geckoId = manifest.browser_specific_settings?.gecko?.id;
  const background = manifest.background;
  if (browser === 'firefox') {
    if (!geckoId || !background?.scripts?.includes('background.js')) {
      throw new Error('Firefox package requires a Gecko ID and background scripts');
    }
  } else if (geckoId || background?.service_worker !== 'background.js') {
    throw new Error(`${browser}: expected a Chromium service worker`);
  }
}

function verify(version: string) {
  for (const browser of browsers) {
    const zip = `packages/extension/.output/proxyhelper-${version}-${browser}.zip`;
    execFileSync('unzip', ['-tq', zip]);
    const list = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' });
    const json = execFileSync('unzip', ['-p', zip, 'manifest.json'], { encoding: 'utf8' });
    checkPackage(browser, version, list.trimEnd().split(/\r?\n/), JSON.parse(json) as Manifest);
    console.log(`Verified ${zip}`);
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = browserVersion(process.argv[3] ?? '');
  if (process.argv[2] === 'version') console.log(version);
  else if (process.argv[2] === 'verify') verify(version);
  else throw new Error('Usage: node tools/release.ts <version|verify> vX.Y.Z');
}
