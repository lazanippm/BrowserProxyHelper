/**
 * Run in a page. Open frames and popups in several ways. Read the time zone and language of each window at once, or
 * null if there is no window yet, and again after its page has loaded.
 */
export const READ_WINDOWS = `(async () => {
  const read = (view) => view && [
    view.Intl.DateTimeFormat().resolvedOptions().timeZone,
    new view.Date(0).getTimezoneOffset(),
    view.navigator.language,
  ].join();
  const results = {};
  const frame = async (name, tag, attributes, windowOf) => {
    const element = Object.assign(document.createElement(tag), attributes);
    const loaded = new Promise((resolve) => element.addEventListener('load', resolve));
    document.body.append(element);
    const first = read(windowOf(element));
    await loaded;
    results[name] = [first, read(windowOf(element))];
    element.remove();
  };
  await frame('src', 'iframe', { src: '/echo' }, (element) => element.contentWindow);
  await frame('srcdoc', 'iframe', { srcdoc: 'text' }, (element) => element.contentWindow);
  await frame('contentDocument', 'iframe', { src: '/echo' }, (element) => element.contentDocument.defaultView);
  await frame('object', 'object', { data: '/check', type: 'text/html' }, (element) => element.contentWindow);
  const popup = window.open('/echo');
  const first = read(popup);
  while (popup.location.href === 'about:blank' || popup.document.readyState !== 'complete')
    await new Promise((resolve) => setTimeout(resolve, 20));
  results.open = [first, read(popup)];
  popup.close();
  return results;
})()`;
