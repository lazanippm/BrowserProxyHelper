/**
 * Build inject/apply.js in Node for the extension and this package’s tests.
 *
 * WXT wraps unlisted scripts with initialization code and logging. Use Rolldown directly to produce
 * a function that calls itself, so the page has no extra globals and tests run the same code that ships.
 *
 * The function takes the realm to patch, because a page also has to prepare the windows of its frames (frames.ts).
 * The built-ins that the code names must come from that realm.
 */
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const ENTRY = fileURLToPath(new URL('./src/entry.ts', import.meta.url));

const BUILT_INS = [
  'Array',
  'BigInt',
  'Date',
  'Function',
  'Intl',
  'Math',
  'Number',
  'Object',
  'Proxy',
  'Reflect',
  'RegExp',
  'String',
  'Symbol',
  'TypeError',
  'WeakMap',
];

export interface BundleOptions {
  /** Minify by default. Tests can disable minification to make error locations easier to read. */
  minify?: boolean;
}

export async function bundleApplyScript(options: BundleOptions = {}): Promise<string> {
  const result = await build({
    input: ENTRY,
    platform: 'browser',
    write: false,
    logLevel: 'warn',
    output: {
      format: 'esm',
      minify: options.minify ?? true,
      sourcemap: false,
      comments: false,
    },
  });
  const chunk = result.output.find((item) => item.type === 'chunk');
  if (!chunk) throw new Error('inject: bundler produced no code');
  return `"use strict";
(function installBundle(globalThis, givenConfig) {
var { ${BUILT_INS.join(', ')} } = globalThis;
${chunk.code}
})(globalThis);
`;
}
