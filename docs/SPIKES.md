# Browser experiments

These notes summarize the original M0 experiments on headless Microsoft Edge. Run `pnpm spike` from the repository root, or `node spikes/run.ts s1 s3` to run a subset. The [experiment sources](../spikes/README.md) write raw results to `spikes/.cache/`. Timings below describe the recorded runs and vary by browser, input and hardware.

## 1. Method

The test harness starts an origin and six local proxies. It covers HTTP and HTTPS authentication, SOCKS5 with and without credentials, and one intentionally incorrect credential. Test hosts map to loopback. Each proxy binds a distinct loopback address so the origin can identify the route. Playwright invokes functions in the small MV3 extension under `spikes/ext/`.

The PAC embeds JSON and matches exact hosts, domain suffixes and sorted IPv4 intervals. S1 downloads its rule lists separately from jsDelivr.

## 2. Findings

| Test | Finding | Design impact |
| --- | --- | --- |
| S1 | Large PACs match quickly but the first request after installation can be slow | Batch routing updates |
| S2 | Concurrent probes stayed on their assigned proxies | Use a token to route latency tests |
| S3 | Registered scripts ran before the first inline page script | Generate configuration files at build time |
| S4 | Chromium replaced the User-Agent set by fetch | Use a scoped declarative request rule |
| S5 | HTTP and HTTPS accepted challenges. Chromium offered only unauthenticated SOCKS5 | Report platform capabilities per protocol |
| S6 | A loopback reject target failed quickly and left unrelated exits usable | Use a dedicated unreachable endpoint for REJECT |

## 3. S1 — PAC scale

The November 2026 dataset contained 110,177 `geosite:cn` entries, 4,462 `geosite:gfw` entries and 4,343 merged IPv4 intervals for `geoip:cn`. Node matched 200,000 hostnames in batches of 1,000. The mix was 40% suffix hits, 40% misses, 10% IP addresses and 10% exact hits.

| Dataset | Size | Initialization | Mean match | Batch p95 | Slowest batch |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tiny | 1.2 KB | 0.2 ms | 1.81 µs | 2.59 µs | 19.3 µs |
| GFW | 79 KB | 2.1 ms | 1.81 µs | 2.24 µs | 19.5 µs |
| CN | 1.93 MB | 65 ms | 1.94 µs | 2.41 µs | 16.9 µs |

Browser measurements used loopback requests. Later hit and miss times are medians over ten requests per group.

| Dataset | Set PAC | First hit | First miss | Later hit / miss |
| --- | ---: | ---: | ---: | ---: |
| Tiny | 2 ms | 40 ms | 7 ms | 4.2 / 4.7 ms |
| GFW | 2 ms | 44 ms | 6 ms | 3.9 / 5.2 ms |
| CN | 51–70 ms | 156–329 ms | 5 ms | 5.1 / 5.5 ms |

The large PAC increased the browser's secure preferences file to 2.6 MB. Reloading settings took 79 ms with a 156 ms first request. The CDP-loaded extension did not persist across restarts, so this procedure could not establish whether an installed extension retains its PAC. See [ADR-018](DECISIONS.md#adr-018).

## 4. S2 — Latency probes

The PAC recognizes `__ph_probe=<token>` and routes the probe through the selected proxy. Five requests per working route reached the expected exit. Twenty concurrent probes and five normal requests all used the correct route.

| Route | First request | Subsequent median |
| --- | ---: | ---: |
| HTTP | 5 ms | 4.3 ms |
| HTTP with Basic authentication | 4 ms | 4.6 ms |
| HTTPS with Basic authentication | 9–15 ms | 3.9 ms |
| SOCKS5 | 5 ms | 4.1 ms |
| Unavailable proxy | 2 ms | 2.8 ms |

The browser can reuse a proxy connection after the first request. A probe can also trigger the authentication handler. See [ADR-006](DECISIONS.md#adr-006).

## 5. S3 — Document-start timing

A MAIN-world script sequence registered at `document_start` loaded the boot file, zone value, language values and apply script in order. The first page script observed the target Japan time zone and Japanese locale. The temporary configuration was gone and `navigator.language` remained a getter.

The same results held for `srcdoc`, sandboxed, cross-origin, `data:`, `blob:` and synchronously accessed `about:blank` frames, and a page limited by `script-src 'self'`. A dedicated worker retained the system values. Updating the registration changed the next navigation to the New York test profile. Unregistering restored the original values on new pages.

## 6. S4 — Subscription headers

A User-Agent set directly in Chromium's `fetch` call did not reach the server. Dynamic rules, a session rule with `tabIds: [-1]` and a rule scoped to the extension initiator all delivered the intended header. The browser only accepted the tab ID condition in session rules. The test origin also observed the requested `Accept-Language` value. See [ADR-017](DECISIONS.md#adr-017).

## 7. S5 — Authentication

The background HTTP request and the first HTTPS navigation each triggered one challenge and returned 200. The browser reused the credentials for the next navigation. The wrong-password test stopped on the second challenge, with a final 407 after 11 ms. SOCKS5 without authentication succeeded and passed a domain name to the proxy. Chromium offered method `0x00` only, excluding username/password method `0x02`.

## 8. S6 — Rejection behavior

The median failure times over three requests were 3.5 ms for `PROXY 127.0.0.1:9`, 2.4 ms for `PROXY 0.0.0.0:9`, 3.3 ms for `PROXY [::1]:9` and 1.5 ms for `HTTPS 127.0.0.1:9`. Navigation reported `ERR_PROXY_CONNECTION_FAILED`. A subsequent request through another proxy succeeded in 10 ms. The selected target is `PROXY 127.0.0.1:9`.

## 9. Browser test environment

Run `pnpm e2e:edge` for an installed Edge browser. The test harness uses CDP to load the unpacked extension. Linux CI runs `pnpm e2e` with Playwright Chromium and `--load-extension`.
