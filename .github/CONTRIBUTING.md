# Contributing

Using a coding agent? Point it at [AGENTS.md](../AGENTS.md) too: it lists the rules a change must keep.

```bash
npm ci
npm run build   # styles.css from src/styles/, type-check, then src/ -> main.js
npm run lint    # Obsidian's lint rules, the directory's typed scorecard checks, stylelint
npm test        # node --test on tests/*.test.cjs
```

The tests bundle each source file with esbuild and run it against a stand-in for the Obsidian module; they never reach the network. `styles.css` is generated: edit `src/styles/plugin.css`, run `npm run styles` and commit both. Versions are in [CHANGELOG.md](../CHANGELOG.md).

Keep what the plugin sends and stores as the README's *Where your data goes* describes it: a change that sends data somewhere new, or stores a key outside Obsidian's Keychain, needs that table updated in every README too.

CI runs lint, tests and a build on Node 20 and 22 for every push to `main` and every pull request, and fails if the build changes the committed `styles.css` or `manifest.json`. Pushing a version tag such as `0.7.2` runs the release workflow: it checks the tag against `manifest.json`, `package.json`, `package-lock.json` and `versions.json`, runs the same checks, attests `main.js`, `manifest.json` and `styles.css`, and creates the release with that version's CHANGELOG section as its notes.

Before a release, check startup time: reload Obsidian with the plugin enabled and time its `onload`. It should stay under 50 ms on a vault with a year of data. Anything that reads many files, calls the network or renders waits for `onLayoutReady` or runs on first use.

## Issues

Report bugs and ideas in [GitHub Issues](https://github.com/Rexxall/obsidian-ai-accounting/issues). For a problem with an AI service, click **Check** next to its key in settings and paste the message it shows, with the provider and model you chose. Never paste an API key, and replace real receipts and amounts with made-up ones.
