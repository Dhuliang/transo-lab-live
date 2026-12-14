# Transo Lab Live (`@transo/transo-lab-live`) — Agent Instructions

This repository implements **`@transo/transo-lab-live`** (`实验 Live` / `Lab Live`), a standalone open-source Transo DeepSeek Harness (DSH) plugin built on the unified standard defined by `test0dev/transo-plugin-template`.

## 1. Repository Architecture

- `src/shared/constants.ts`: Plugin IDs, DSH tab/panel identifiers, schema version (`lab-live/1.0`), HTTP/SSE API routes, and 96-well plate dimensions.
- `src/shared/protocol.ts`: Shared Zod v4 schemas and TypeScript types for the Real-World JSON telemetry/event stream, 3D robotic arm pose, 96-well states, Nano Banana optical captures, alerts, SSE messages, and control/config requests.
- `src/host/`: Node/Cordis host entry (`src/host/index.ts` -> `lib/index.js`), wet-lab digital-twin simulator, Nano Banana capture/asset service, HTTP/SSE route handlers, and DSH Main Agent wakeup dispatcher.
- `src/client/`: Browser/React/Three.js client entry (`src/client/index.ts` -> `lib/client.js`), 3D workstation deck canvas, live camera/telemetry/96-well monitor UI, and DSH sidebar/main-panel registration.
- `assets/banana/`: Pre-generated photorealistic wet-lab Nano Banana camera assets and `manifest.json` (committed to Git; never ignored).
- `tests/`: Unit and integration tests executed via `pnpm test`.

### Transo DSH Plugin UI Conventions

- Always resolve colors through DSH's official `--dsw-alias-*` tokens first (with dark-aware fallbacks under `:is(.dark, [data-ds-dark-theme], [data-theme="dark"])`); never rely on undefined `--bg-*` / `--text-*` names with light-only hex fallbacks.
- Scope `box-sizing: border-box` to plugin root containers so `<div>` and `<button>` controls in toolbars keep identical rendered heights inside the DSH host.
- Respect the DSH client bundle purity boundary in `tsdown.config.ts`: keep shared browser platform modules external and wrap `lib/client.js` with `window.__ModuleLoader__.load({ id: pkg.name, factory: (require) => { ... } })`.

## 2. Strict Rules for Every Update & Commit

Every Transo plugin repository derived from this template **must** enforce the following constraints on every commit and push to `main`:

1. **Package Manager & Build Command**:
   - Use **`pnpm`** exclusively (`pnpm install`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm verify`).
   - Every plugin must expose `pnpm build` and output its host entry at `lib/index.js` (plus `lib/client.js` and any runtime assets under `lib/`).
2. **Open-Source Compliance**:
   - GitHub repository must remain **Public**.
   - `package.json` must **never** contain `"private": true`.
   - Keep a valid open-source `license` field and root `LICENSE` file.
3. **Mandatory Version Bump on Every Release/Code Update**:
   - Initial release version must start at `0.1.0`.
   - Every update containing code, build artifacts, config, locale, or skill changes **must** bump `version` in `package.json`:
     - Default increment: **`+0.0.1`** (patch, e.g. `0.1.0` -> `0.1.1`).
     - Or explicitly set a higher stable SemVer version (`X.Y.Z`, e.g. `0.2.0`, `1.0.0`) when the change warrants a minor or major bump.
   - Prerelease suffixes (`-alpha`, `-beta`, `-rc`) are forbidden in published versions.
   - Reusing or downgrading an existing version is strictly forbidden.
4. **Build Before Committing & Commit `lib/` Together**:
   - After the final edit, run `pnpm build`, `pnpm typecheck`, `pnpm test`, and `pnpm verify`.
   - If you edit any file after building, run `pnpm build` again before committing.
   - Stage and commit `lib/index.js` and all generated runtime artifacts under `lib/` (as well as `assets/`) together with the source changes and bumped `package.json`.
   - Never ignore `lib/` or `assets/` in `.gitignore`.
5. **Pre-Commit Hook Enforcement & Git-Install Safety**:
   - Run `pnpm hooks` once after cloning to activate `.githooks/pre-commit`.
   - **Never** add npm lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`, `prepack`, `prepublish`) or `workspace:` dependencies in `package.json` — they force pnpm to run `npm install` during DSH Git plugin installation.
   - Do **not** bypass `.githooks/pre-commit` with `--no-verify`.
