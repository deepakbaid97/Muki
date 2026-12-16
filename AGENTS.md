This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npm run verify              # full quality gate (typecheck + unit, security, acceptance & regression tests)
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run `npm run verify` before declaring any task done.

## Regression Prevention Protocol

To ensure new changes never silently break existing app flows:

1. **Keep stateful logic out of React components.** Put multi-step flows (recording, pause/resume, transcription, syncing, queueing) in headless, dependency-injected controllers under `src/core/` or `src/adapters/` so Vitest can exercise every state transition and race condition directly.
2. **Every bug fix requires a regression test.** Whenever fixing a user-reported bug, add a targeted test in `tests/regression/` reproducing the exact failure before finalizing. Never delete or weaken an existing regression test without user approval.
3. **Gate every change and native build with `npm run verify`.** `scripts/install-pixel.cjs` and `scripts/build-aab-local.cjs` run `scripts/verify.cjs` automatically before compiling Android builds.
4. **Protect native/JS contracts.** Native adapters (`whisper-on-device.ts`, `on-device-speech.ts`, `floating-overlay.ts`, `on-device-embeddings.ts`) must expose injectable seams for unit tests and guard long-running native operations with `ModelResourceGovernor` busy leases (`beginBusy`/`endBusy`).

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
