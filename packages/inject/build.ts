/**
 * Build inject/apply.js in Node for the extension and this package’s tests.
 *
 * WXT wraps unlisted scripts with initialization code and logging. Use Rolldown directly to produce
 * an anonymous IIFE so the page has no extra globals and tests run the same code that ships.
 */
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const ENTRY = fileURLToPath(new URL('./src/entry.ts', import.meta.url));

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
      format: 'iife',
      minify: options.minify ?? true,
      sourcemap: false,
      comments: false,
    },
  });
  const chunk = result.output.find((item) => item.type === 'chunk');
  if (!chunk) throw new Error('inject: bundler produced no code');
  return chunk.code.includes('"use strict"') ? chunk.code : `"use strict";\n${chunk.code}`;
}
