# Roadmap

ProxyHelper manages browser proxies and reads Clash and Mihomo profiles. It leaves packet forwarding, DNS services and custom transports to the browser or an external client. A separate proxy daemon is optional.

## Milestones

| Stage | Scope | State |
| --- | --- | --- |
| M0 | Workspace, package boundaries, browser experiments | Complete |
| M1 | Profiles, subscription parsing, validation and export | Implemented, validation tasks remain |
| M2 | Route compilation, rule matching and PAC generation | Complete |
| M3 | Chromium extension and integration tests | Complete |
| M4 | Automatic selection, failover and site controls | Complete |
| M5 | Time zone, language and WebRTC settings | Complete |
| M6 | Firefox adapter, localization and distribution | In progress |

### M0. Establish the browser limits

The six [browser experiments](SPIKES.md) cover PAC scale, latency probes, document-start scripts, User-Agent control, authentication and rejected requests. Experimental code lives under `spikes/` and is independent of the product build.

### M1. Keep imported profiles intact

- Parse Clash YAML, plain share links and Base64 subscriptions, including subscription metadata. Detect HTML error responses, bound YAML expansion and preserve unknown fields.
- Parse rule expressions, port ranges, `no-resolve`, wildcards and supported regular expressions. Check capabilities in one registry.
- Resolve group membership, providers, filters, cycles and empty groups. Store user overrides separately from source data and runtime state.
- Export Mihomo YAML with optional redaction. Keep the synthetic profile in `packages/core/test/fixtures/` free of credentials.

Remaining validation includes expanding the set of sanitized fixtures, validating exports with `mihomo -t` and measuring core line coverage against the 90% target.

### M2. Compile routes once

The compiler produces ordered rules and proxy chains, generates an ASCII PAC and provides route explanations. It supports domain, IP and classical rule sets in text or YAML. The shared runtime handles IPv4, IPv6, domain rules, ports, logical expressions, group selection, bypasses and probes.

Differential tests compare the runtime with PAC execution in a JavaScript VM. An earlier large-profile benchmark recorded 118 ms compilation time, 2.02 MB of PAC data and 0.83 µs per match. These are measurements for that input, separate from the M0 experiments.

### M3. Ship the Chromium integration

Platform adapters handle browser APIs, proxy control, authentication, storage, alarms, request observation and headers. The background layer loads profiles, refreshes providers, schedules checks and rebuilds routes. A typed messaging interface connects it to the popup and options page.

Local end-to-end fixtures exercise HTTP, HTTPS and SOCKS5 routes, credentials and service worker restarts. Configuration, selection and routing must survive the loss of a background worker.

### M4. Make routing inspectable

Users can select a group member, compare latency, enable failover or distribute requests by domain. Route explanations connect the popup to the request log. Site overrides survive subscription refreshes. The extension shows subscription usage, expiration and update errors. Session-only overrides remain on the backlog.

### M5. Coordinate browser identity

The identity layer selects settings from explicit bindings, node names, optional IP lookup or user defaults. It handles excluded sites and prompts users to refresh old tabs. Time zone tests compare patched values against native results across transitions. The build creates the files used by document-start scripts. WebRTC policy follows proxy state unless configured otherwise.

### M6. Prepare both releases

- [x] Build the Firefox MV3 adapter with `proxy.onRequest`, SOCKS5 authentication and shared routing logic.
- [x] Provide English defaults, Simplified Chinese translations, browser-language selection and localized diagnostics.
- [x] Generate the [compatibility matrix](COMPAT.md) from the capability registry.
- [x] Maintain the [user guide](USER-GUIDE.md), [privacy policy](PRIVACY.md), [submission notes](STORE.md) and icon sources.
- [x] Exercise authenticated SOCKS5 and the Firefox extension in a real Firefox smoke suite (`pnpm e2e:firefox`).
- [ ] Run the Firefox smoke suite in CI.
- [ ] Produce store screenshots with demonstration data.

## Backlog

Possible follow-ups include MRS decoding, additional rule types, importing backups and rule lists, more share-link formats for round trips, optional sync, request-header rules, per-container routing on Firefox, a side panel and session-only site overrides. Per-site identity selection and worker coverage require further research.

## Risks and mitigations

| Risk | Response |
| --- | --- |
| A profile has no usable browser proxies | Report unsupported entries and block empty groups instead of silently sending traffic directly |
| Large PAC updates delay requests | Batch rebuilds and let the browser use the existing failover list |
| Chromium exposes only the first hop | Distinguish predicted routes from observed network details |
| Background workers stop unexpectedly | Persist state, register listeners synchronously and check settings on startup |
| Another extension takes over a setting | Check control status and explain the conflict in the UI |
| A site sees inconsistent identity values | Compare native and patched behavior and document unsupported contexts |

## Development practice

Keep changes focused on one milestone. Run the checks before merging. Update [compatibility](COMPAT.md) and [architecture](ARCHITECTURE.md) alongside changes in behavior. Record new trade-offs in the [decision log](DECISIONS.md). The existing decisions select Chromium first, Vue 3 and GPL-3.0-only, and defer control of external proxy engines.
