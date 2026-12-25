# M0 browser experiments

These six experiments (S1–S6) test browser behavior before implementation. The product packages have no dependencies on them, and the build, linter and CI skip this directory. See [the findings and measurements](../docs/SPIKES.md).

## Running the experiments

```powershell
pnpm spike                 # Run all six experiments
node spikes/run.ts s1 s3   # Run only S1 and S3
```

- By default, the runner launches the installed copy of Edge and loads `spikes/ext` over CDP. Set `PH_SPIKE_BROWSER=chromium` to use the Chromium build bundled with Playwright.
- Use a terminal that can launch a browser. The HTTPS test proxy needs OpenSSL to generate its certificate. Git for Windows includes OpenSSL.
- S1 downloads about 1.8 MB of meta-rules-dat rule lists from jsDelivr and caches them under `spikes/.cache/`.
- Results stay on the local machine in `spikes/.cache/results-<browser>.json`.

## Files

| File | Purpose |
|---|---|
| `run.ts` | Starts the local test network (`tests/e2e/servers`) and browser, then runs the selected experiments in order. |
| `lib.ts` | Provides browser launch, extension messaging, PAC generation and statistics helpers. |
| `s1-pac-scale.ts` through `s6-reject.ts` | Individual experiments. |
| `ext/` | Minimal MV3 extension, including the value files and injection scripts for S3. |
