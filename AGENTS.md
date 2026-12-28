# Notes for coding agents

Read [CONTRIBUTING.md](.github/CONTRIBUTING.md) first for setup and the checks. This page lists the rules a change must keep that the code does not make obvious.

Keep the repository root to what a visitor or a tool needs there: source in `src/`, tests in `tests/`, scripts and tool configuration in `tools/`, documents in `docs/`.

## Before you call a change done

Run what CI runs (`.github/workflows/ci.yml`), in this order, and get exit code 0 from each:

```bash
npm ci
npm run lint                         # eslint (Obsidian rules + scorecard rules) and stylelint, zero warnings allowed
npm test                             # node --test tests/*.test.cjs, no network
node tools/docs-sync.mjs --check   # README version facts match manifest.json
npm run build                        # styles.css, tsc, main.js
git diff --exit-code -- styles.css manifest.json
```

Add or update a test in `tests/` for every behaviour change. Tests load a source file with `tests/load.cjs`, which stubs the `obsidian` module; pass `{ getLanguage: () => 'en' }` to test the English interface.

## Generated or shared files: do not edit by hand

- `styles.css` is built by `src/styles/build.mjs`. Edit `src/styles/plugin.css`, run `npm run styles`, commit both.
- `src/styles/apple-kit.css`, `src/styles/ap-helpers.css` and `src/styles/ap-signature.css` are the same file in several plugins. Put plugin-specific rules in `src/styles/plugin.css`.
- `src/vendor/rex-ai-kit/` is generated from the upstream rex-ai-kit library ("Do not edit here"). Describe a needed change in an issue instead.
- Text between `<!-- DOCS-SYNC:START … -->` and `<!-- DOCS-SYNC:END -->` in the READMEs is written by `node tools/docs-sync.mjs`.
- `main.js` is a build output and is not committed.

## Releases belong to the maintainer

Do not change `version` in `manifest.json`, `package.json`, `package-lock.json` or `versions.json`, do not run `npm version`, and do not create or push tags. A pushed tag starts `.github/workflows/release.yml`.

## Speed

- `onload` stays small (target under 50 ms, see CONTRIBUTING). Anything that reads many files, calls the network or renders waits for `onLayoutReady` or first use. Exchange rates are fetched only when a conversion needs one, then cached.
- The vault `create` listener is registered inside `onLayoutReady`, because Obsidian fires `create` for every existing file while the vault loads. Keep new vault listeners the same way, and keep their handlers cheap: check the path first, then return.
- Register events, DOM listeners and intervals with `registerEvent`, `registerDomEvent` and `registerInterval` so they are removed on unload.
- No `:has()` on large containers in CSS; scope rules to the plugin's own classes.

## User data

- Ledgers are Markdown notes in the user's vault. Change notes only through `app.vault.process`, `app.vault.append` or `app.fileManager.processFrontMatter`; move files with `app.fileManager.renameFile`; remove files with `app.fileManager.trashFile`, never `vault.delete` or `adapter.remove`.
- AI drafts are shown in a review step (`ReviewImportModal`) before anything is written. Keep that step for any new import path.
- API keys live in Obsidian's Keychain (`app.secretStorage`); settings store only the key's name. Never write a key to `data.json`, a note or a log.
- Settings from every earlier version (0.2.x on) must still load. Migrations go in `src/services/migrate.ts` as pure functions with a case in `tests/migrate.test.cjs`. The pre-0.4.0 plugin folder is read once and never changed or deleted.
- A change that sends data somewhere new must update the *Where your data goes* table in all three READMEs (see CONTRIBUTING).

## Interface

- Colours, radii and spacing come from Obsidian's CSS variables. Respect `prefers-reduced-motion`: animate only inside `@media (prefers-reduced-motion: no-preference)` or switch it off under `reduce`.
- Do not open a modal or a welcome screen on startup or after an update. Put help in empty states, buttons, commands or settings.
- Enter-to-submit fields must ignore Enter while `event.isComposing` is true (Chinese and Japanese input methods).

## Languages

- The interface is English or Chinese, chosen by Obsidian's language (`src/i18n.ts`). Wrap every visible string as `tr('English', '中文')`; do not hard-code either language. Strings of the shared AI layer live in `src/vendor/rex-ai-kit/i18n.ts`.
- The READMEs and `docs/troubleshooting*.md` exist in English, Chinese and Japanese. Change all three together.

## Never commit

`data.json`, `rates_cache.json`, real receipts, real amounts or API keys. Use made-up data in tests, fixtures and screenshots.
