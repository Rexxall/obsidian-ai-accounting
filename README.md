<p align="right"><a href="README.zh.md">中文</a> · <a href="README.ja.md">日本語</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-dark.png">
  <img src="assets/readme/hero-light.png" width="100%" alt="AI Accounting: a long receipt with the month's ledger printed on it and a total of 136.11 yuan.">
</picture>

<p align="center"><a href="https://community.obsidian.md/plugins/ai-accounting"><b>Install from Obsidian</b></a> · <a href="https://rexxall.github.io/ai-accounting/">See how it works</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-dark.svg">
  <img src="assets/readme/demo-light.svg" width="100%" alt="Three steps in AI Accounting: a made-up convenience store receipt; sample rows in the month's ledger; spending by category as a ring chart, largest slice first.">
</picture>

## Start in three steps

1. Install **AI Accounting** from *Settings → Community plugins → Browse*, enable it and click the pie-chart icon in the left ribbon.
2. In <b>Settings → AI Accounting → AI services → Add service</b>, choose a provider and a key from Obsidian's Keychain, then click <b>Check</b>.
3. Open a note with a receipt photo and run <b>AI Accounting: Read the current note into the ledger</b>.

No AI yet? Click **Add** to record by hand, or **Load samples** on the empty ledger.

**Needs** Obsidian <!-- DOCS-SYNC:START min -->1.13<!-- DOCS-SYNC:END --> or later, desktop or mobile. **Costs** nothing for the plugin; reading receipts uses your own key or a local model. The interface is English or Chinese; other Obsidian languages use English.

## Everything else

<details>
<summary><b>Use it from your AI agent</b></summary>

[`skills/ai-accounting/`](skills/ai-accounting/) contains instructions for using this plugin from an agent.
Copy the whole folder into `~/.claude/skills/` for Claude Code or `~/.codex/skills/` for Codex.
In Obsidian desktop, enable **Settings → General → Command line interface**.

</details>

<details>
<summary><b>Something not working?</b></summary>

Something not working? [Copy a fix-it prompt](docs/troubleshooting.md) for your AI assistant.

</details>

<details>
<summary><b>First run, step by step</b></summary>

1. Install and enable <b>AI Accounting</b>, then click the pie-chart icon in the left ribbon.
2. On an empty ledger, click <b>Load samples</b>. Three made-up rows appear (a purchase, a fare and a refund), marked as samples; **Remove samples** deletes them.
3. Click **Add** to record your own expense by hand. No AI service is needed for that, or for charts, budgets and CSV export.
4. To read receipts, open <b>Settings → AI Accounting → AI services → Add service</b>. A new service starts on OpenAI; pick another provider if you like, choose a key from Obsidian's Keychain, then click <b>Check</b>.

</details>

<details>
<summary><b>Every feature</b></summary>

Turn receipt photos and notes into a multi-currency Markdown ledger. The AI drafts each entry, you check it, then it is saved.

<img src="docs/screenshots/hero.jpg" width="900" alt="The ledger for December: rows grouped by day with a member badge, the period total, budget bars with Transport over budget, and where the money went">

- <b>Reads receipts and notes for you</b>. Drop a photo or a note into an inbox folder, or run a command on the current note; receipts embedded in the note are read too. An AI service fills in date, shop, category, amount, currency and payment method.
- <b>Never writes a guess straight into your books</b>. Every result waits as a draft until you check it. Closing the dialog keeps the draft; nothing is entered until you confirm.
- <b>Keeps the books as plain Markdown</b>. One table per month in your vault, readable and editable without the plugin.

<b>Recording</b>

<img src="docs/screenshots/review.jpg" width="900" alt="Review dialog: the receipt photo next to two drafted rows, lunch and stationery, one opened to its type, date, category, amount, currency and payment method">

*Every AI result is a draft. Mark a row as expense, refund, transfer or income, fix what was misread, leave a row out, then enter the rest.*

- <b>Refunds and transfers</b>. A refund is a negative amount in the original category. A transfer between your own accounts (top-ups, card repayments) uses the top-level category *Transfer* (转账); it stays in the list but is not counted as spending.
- <b>Duplicate warning</b>. A drafted row with the same date, currency and amount as a row already in the ledger is marked *Maybe already entered* and opens by itself, so you can leave it out.
- <b>Drafts wait for you</b>. If you close the dialog, the draft is listed on the ledger under *N AI drafts to review*. The same receipt processed again reuses its draft instead of being sent to the AI a second time.
- <b>Progress, Cancel and Retry</b>. While a receipt is read, a notice shows the step and which service is answering. *Cancel* stops waiting and drops the reply; on failure the notice says why (no key, key rejected, out of balance, model not found, no reply in time) and offers *Retry*, or *Open settings* when nothing is set up.
- <b>Statements from your bank or payment app</b>. *Import a bank or payment app statement (CSV)*, or right-click a CSV in the vault. Alipay, WeChat Pay, Japanese bank and card exports and plain Date / Description / Amount files are read on this device: dates and amounts come from the file, never from AI. Income rows are listed with a category guessed on this device and start left out; one button enters them all. Refunds and moves between your own accounts are recognised. For a file with one signed amount column, the direction comes from the file itself (a card statement's charge column, a running balance, or which side refunds and pay fall on); if spending and income still come out swapped, *Flip* in the review turns them round. Each row is filed the way you filed the same shop before; only the rest go to your AI service, and only their description, amount, currency and the statement's own category. AI-suggested categories are marked in the review, and nothing is entered until you confirm.
- <b>Income</b>. *Add* switches between *Expense* and *Income*: pick an income category (`收入 / 工资`, `收入 / 利息与理财` …) and the account it was paid into. Income sits in the same monthly table, and the dashboard shows it with what is left over next to the period's spending. Spending totals, charts and budgets still count spending only.
- <b>Multi-currency</b>. Each row keeps its original amount and currency, the rate and the amount in your report currency. When no rate can be fetched (offline, or a currency the rate service does not list), you type it in, starting from the last rate seen. If you change the report currency, earlier ledgers keep the currency they were written in and are converted at each day's rate when shown; entries without a rate are counted once you enter one.
- <b>One-line entry</b>. Turn on *Settings → Appearance → One-line entry* and *Add* opens one line: type `yesterday lunch 680 yen PayPay` and it is printed below like a receipt line, with date, amount, category and payment method. Enter enters it. It is read on this device, with the category taken from how you filed the same shop before, or from a word in the line; no AI service is involved.
- <b>Quick entry, split bills, members</b>. Enter a row by hand; split a bill evenly between members; give each member their own ledger folder and inbox.

<b>Reviewing and planning</b>

<img src="docs/screenshots/charts.jpg" width="900" alt="Charts tab: December so far, 57% more than the same 9 days of November, the categories that moved most, the largest entries and the budget left per day; below, spending by category and the monthly trend">

*Charts follow your theme. Click a category for its subcategories.*

- <b>Month in review</b>. In month view, the Charts tab puts the month against the one before under the period total (the same number of days while the month is running), with the three categories that moved most, the three largest entries and, with a whole-month budget, what is left per remaining day.
- Ledger grouped by day, search and filters, edit and delete (delete asks twice), rename a category across the ledger, CSV export, optional copy to daily notes. In a narrow pane or on a phone, tap a row to edit it.
- **Monthly budgets** per category, with bars on the ledger page: orange from 80%, red when over. Set them in *Settings → Monthly budget*, one line per budget with the amount last, using the top-level category as your ledger writes it, such as `餐饮 40000`. A line named `Total` (or `总计`, `合计`) sets the budget for the whole month: `Total 150000`.
- <b>Ledger view for Bases</b>. In a base of monthly ledgers (or any notes with an amount), switch the view to *Ledger*: the total, the average and one bar per note, with a subtotal for each group when the base is grouped, for example by member folder. Monthly ledgers are picked up by their `total_expense`, and each is shown in the currency it was written in; different currencies are totalled separately. With Bases turned off nothing changes.
- **Recurring expenses** such as rent: set once, add each month through the review dialog, never twice in one month.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/bases-dark.png">
  <img src="assets/readme/bases-light.png" width="100%" alt="The Ledger view in a base of monthly ledgers: the total and average on one line, then one bar per month, grouped by member folder with a subtotal for each.">
</picture>

</details>

<details>
<summary><b>AI services</b></summary>

<img src="docs/screenshots/ai-settings.jpg" width="900" alt="Settings for one AI service: provider, API key with Link and Check, model menu with recommended picks, on, reads images, name">

*Pick a provider and a key, then Check.*

- <b>Providers</b>: OpenAI, Anthropic and Gemini first, then DeepSeek, OpenRouter, Qwen, Kimi, Zhipu GLM, SiliconFlow, Ollama, LM Studio and any OpenAI-compatible server (set its address under *Advanced*).
- <b>One key for every plugin</b>. Keys are picked from Obsidian's Keychain under a shared name per provider (`openai-api-key` …), so a key saved once works in every plugin that uses it.
- **Check** asks the provider which models the key can use, without a generation request, and shows the balance where the provider offers one (DeepSeek, OpenRouter, SiliconFlow, Kimi). The model menu puts recommended picks first; the refresh button reloads the full list.
- <b>Claude Code, Codex and Gemini through Antigravity (agy) on this computer</b> can read note text and file statement rows. They read text only, so receipt photos go to the next service. agy saves each conversation in `~/.gemini/antigravity-cli`; the plugin deletes the one it made (only that one, by its id) as soon as the answer is in.
- <b>Reads images</b>: turn it off for models that do not accept pictures. Image receipts skip services without it.
- If a service fails, the error names it and the next step: no key, key rejected, out of quota, model missing, timed out, offline.

</details>

<details>
<summary><b>What it needs and where your data goes</b></summary>

| | |
|---|---|
| Obsidian | 1.13 or later, desktop and mobile |
| The plugin | Free, MIT licence. No account, no server of ours, no analytics. |
| AI model | Optional. You use your own key and pay your AI provider for what you send; the plugin adds nothing. A receipt is usually a few thousand tokens. Local models through an OpenAI-compatible server have no cloud API fee. |
| Exchange rates | Free, from `frankfurter.app`, cached in the plugin folder |

| What | Sent to | When |
|---|---|---|
| The receipt image or note text you process, and the images that note embeds | The AI services you set up, in the order listed | When you run the command, or as soon as a file lands in an inbox folder |
| Currency pair and date (nothing else) | `frankfurter.app` | When a row's currency, or that of an earlier ledger, differs from the report currency |
| A request for the model list, and one for the balance where the provider has one | The provider you are checking | Only when you click **Check** or refresh the model list |

The plugin makes no other network requests.

- **API keys** live in Obsidian's Keychain on this device. The plugin's settings file keeps only the key's name, so keys are not synced with your vault: on a new device, save the key in that device's Keychain.
- **Ledgers, drafts and settings** stay in your vault (`Finances/Ledger YYYY-MM.md`, or `账本 YYYY-MM.md` with a Chinese interface, and the plugin's `data.json`). A `data.json` that cannot be read is copied beside it before it is replaced. The prefix keeps a ledger from sharing its name with a monthly note.
- <b>Inbox folders send right away</b>. While an inbox folder is set, every image or text file put in it goes to the AI service at once. Leave the folder setting blank to turn this off.
- <b>Statement imports send little</b>. Dates, account numbers, balances, order numbers and income never leave the device. Rows your ledger already knows are not sent; for the rest, the AI service gets the description, amount, currency and the statement's own category.
- <b>Several services may see one receipt</b>. If the first service fails, the next enabled one is tried. Keep only services you trust in the list.
- **Report a problem** and **Suggest a feature** at the bottom of the settings open a GitHub issue form with the plugin version, Obsidian version and operating system filled in; nothing from your vault, settings or keys goes into the link.
- The plugin never reads or writes the clipboard.

</details>

<details>
<summary><b>Install by hand, and upgrading</b></summary>

<b>From Obsidian</b>: Settings → Community plugins → Browse, search for <b>AI Accounting</b>. [PKMer](https://github.com/PKM-er/Pkmer-Obsidian) also syncs the official directory.

<b>Manually</b>: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Rexxall/obsidian-ai-accounting/releases/latest) into `<vault>/.obsidian/plugins/ai-accounting/`, reload Obsidian and enable the plugin.

<b>Checking a download</b>: from 0.7.2 on, GitHub Actions builds the release files and signs where they came from. Check one with `gh attestation verify main.js --repo Rexxall/obsidian-ai-accounting`.

<b>From 0.4.0 or earlier</b>: the id changed from `ai-accounting-plugin` to `ai-accounting`. On first start the new plugin reads the old settings once; your ledger notes are untouched. Then remove the old plugin.

<b>From 0.5.x</b>: Gemini and the OpenAI-compatible endpoints become one list of AI services. Nothing to do: the service each entry belongs to is worked out from its address, and your keys stay where they are.

</details>

<details>
<summary><b>How it works</b></summary>

- <b>One table row per transaction</b>, ending with a hidden `<!-- aa:ID -->` marker. Edits and deletes find a row by that ID, so two identical coffees stay two rows.
- <b>Safe cells</b>. Pipes, line breaks and `<` `>` are escaped, so a shop name cannot break the table.
- <b>No stale overwrites</b>. If a ledger file changed since the dashboard read it, the plugin asks you to refresh instead of overwriting.
- <b>Nothing half-written</b>. Every row is converted before the first write; if you cancel entering a missing rate, nothing is written and the draft is kept.
- <b>Archiving</b>. Once a draft from an inbox file is entered, the file moves to the archive folder, or to Obsidian's trash if none is set. It is never deleted outright.

</details>

<details>
<summary><b>Limits</b></summary>

- Income is recorded, but account balances are not modelled.
- Moving a transaction to another month is blocked for now.
- Category names in the AI prompt are Chinese by default; you can rename categories freely afterwards.

</details>

<details>
<summary><b>Development and changelog</b></summary>

Build commands, generated styles, CI, releases and issue reporting: [CONTRIBUTING.md](.github/CONTRIBUTING.md).

<b>0.13.0</b>: The ledger page opens with what you spent this period. An ordinary monthly note in the ledger folder is never written to, and a split that stops half-way is taken back. Full list in [CHANGELOG.md](CHANGELOG.md).

<b>0.12.0</b>: Amounts such as `1,280.50` are read in full, a refund from one card no longer changes another card's purchase, and earlier entries are converted when you change the report currency. Full list in [CHANGELOG.md](CHANGELOG.md).

<b>0.11.2</b>: Importing a statement no longer turns a saved expense into something else, and pay, transfers and unclear rows stay on this computer. Full list in [CHANGELOG.md](CHANGELOG.md).

<b>0.11.1</b>: Statements with signed amounts are read by their sign again, as in 0.10.1; the ledger's add row is in the page's currency again; fixes for drafts, splits, shared folders and one-line amounts. Full list in [CHANGELOG.md](CHANGELOG.md).

<b>0.11.0</b>: One-line entry, a month-in-review card on the Charts tab, card statements with refunds read the right way round, and an AI model menu that saves only what you pick. Full list in [CHANGELOG.md](CHANGELOG.md).

<b>0.10.1</b>: *Report a problem* and *Suggest a feature* in settings open a prefilled issue form; modals keep readable text in dark themes.

<b>0.10.0</b>: record income next to spending, by hand or from statements; the dashboard shows income and what is left over; pie charts leave out categories where refunds outweigh spending; settings fit phones.

<b>0.9.0</b>: twelve AI providers with one shared Keychain key; compare two points on the trend chart; serif totals.

<b>0.8.0</b>: a *Ledger* view for Bases; bank and payment app statements (CSV) imported with categories filed from your own ledger first and suggested by AI for the rest, reviewed before anything is written; monthly ledgers named `账本 YYYY-MM` so they no longer clash with monthly notes.

<b>0.7.2</b>: receipt images embedded in a note (`![[…]]` or `![](…)`, up to six) are sent with its text to services that read images.

<b>0.7.1</b>: when no exchange rate can be fetched, you type it in instead of the entry failing; settings say only what is sent where.

<b>0.7.0</b>: no findings left in the community directory's review, with the same look.

<b>0.6.0</b>: one list of AI services with Chinese presets, a model list and a test that names the problem; drafts that survive closing; refunds, transfers and duplicate warnings; progress with Cancel and Retry; sample rows; English and Chinese interface. Full history in [CHANGELOG.md](CHANGELOG.md).

</details>

MIT License
