/**
 * Render tools/icons/icon.svg into packages/extension/public/icon/<size>.png.
 * WXT picks up these files for the manifest. Run `pnpm icons` after editing the SVG.
 *
 * Playwright uses the installed Edge browser by default. Set ICON_BROWSER_CHANNEL
 * to choose a different browser channel in an environment that can launch it.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const SVG = fileURLToPath(new URL('./icon.svg', import.meta.url));
const OUT = fileURLToPath(new URL('../../packages/extension/public/icon/', import.meta.url));
const SIZES = [16, 32, 48, 96, 128];

const svg = readFileSync(SVG, 'utf8');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: process.env.ICON_BROWSER_CHANNEL ?? 'msedge' });
try {
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`,
    );
    await page.screenshot({ path: `${OUT}${size}.png`, omitBackground: true });
    await page.close();
  }
  console.log(`Rendered ${SIZES.map((s) => `${s}.png`).join(', ')}`);
} finally {
  await browser.close();
}
