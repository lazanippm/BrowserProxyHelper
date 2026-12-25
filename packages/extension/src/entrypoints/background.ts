import { defineBackground } from 'wxt/utils/define-background';
import { startBackground } from '../background/index.ts';
import { createChromiumPlatform } from '../platform/chromium/index.ts';
import { createFirefoxPlatform } from '../platform/firefox/index.ts';

// Select the browser adapter and inject it into background services. The build-time constant
// import.meta.env.FIREFOX lets the bundler remove the unused adapter.
export default defineBackground(() => {
  startBackground(import.meta.env.FIREFOX ? createFirefoxPlatform() : createChromiumPlatform());
});
