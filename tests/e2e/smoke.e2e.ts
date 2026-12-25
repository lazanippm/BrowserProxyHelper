import { expect, test } from './fixtures.ts';

test('The background service worker runs after the extension loads', async ({ serviceWorker }) => {
  const manifest = await serviceWorker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.name).toBe('ProxyHelper');
});

test('The popup receives background state through messaging', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(page.getByTestId('mode-switch')).toBeVisible();
  await expect(page.getByTestId('power')).toBeEnabled();
});

test('The About page connects to the background service worker', async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#about`);
  const status = page.getByTestId('bg-status');
  await expect(status).toHaveAttribute('data-state', 'ok');
  const version = await page.evaluate(() => chrome.runtime.getManifest().version);
  await expect(status).toContainText(version);
});

test('The options page starts in English and persists the selected language', async ({
  extensionPage: page,
}) => {
  const preferences = page.getByTestId('nav-settings');
  await expect(preferences).toContainText('Preferences');
  await preferences.click();
  const language = page.getByTestId('setting-language');
  await expect(language).toHaveValue('en');
  for (const locale of ['zh-CN', 'en']) {
    await language.selectOption(locale);
    await page.getByTestId('settings-save').click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(language).toHaveValue(locale);
    await expect(preferences).toContainText(locale === 'en' ? 'Preferences' : '偏好设置');
  }
});
