# Changelog

## 0.13.0

- **The ledger page opens with what you spent this period**, next to income, refunds and the number of entries. The month in the title is also where you choose the period. A new entry goes in at the top of the table, and fields have an edge you can see.
- Settings that cannot be read are never overwritten: the file is copied first, and your settings come back when the file is whole again.
- An ordinary monthly note in the ledger folder is never written to or renamed. The entry gets a ledger of its own.
- A statement refund is matched to the purchase on its own card, whichever card comes first in the ledger.
- An even split that stops half-way is taken back, so entering it again does not repeat it. A split is made in the ledger the entry was read from.
- When one of two identical old rows is already gone, deleting or editing it again no longer touches the other one.
- After you move to another month, the list and new entries are in that month. A new entry goes to the member shown when you entered it.
- An entry without an exchange rate is no longer copied to the daily note as 0.
- An AI service at an address of its own never uses a key kept for another address.
- Links to a ledger that could not be renamed keep working, and an entry that was saved is no longer reported as failed.
- Recommended models are up to date: Claude Sonnet 5.6, Claude Opus 5.6 and GPT-6.2 Sol. When a service lists a newer version of a recommended model, that one is recommended instead. A model you already chose stays as it is.

## 0.12.0

- Importing a refund from one card no longer rewrites the same purchase made with another card. When neither side names a card, the review offers *Not the same: enter as new*.
- Amounts such as `1,280.50` are read in full everywhere you can type one. An amount that could mean two things is asked for instead of guessed.
- After you change the report currency, earlier entries are converted at their day's rate instead of being added as they are. Your ledger files are not rewritten. Entries without a rate are left out of the totals until you enter one.
- The Ledger view for Bases totals each currency separately.
- A statement that only has pay is read as income and stays on your device.
- Alipay refunds and refunds in separate Debit and Credit columns now come off spending.
- Renaming a category works on every entry the plugin wrote.
- Japanese bank and card statements saved in Shift_JIS can be imported.

## 0.11.2

- **Importing a statement never turns a saved expense into something else.** Only a real refund can correct an earlier expense; an income reversal is entered as its own row.
- **Pay and transfers stay on this computer.** In a file that mixes Amount with Debit and Credit columns, pay, direct deposits and rows whose direction is unclear are left for you to check instead of being sent to a cloud AI. A refunded transfer is no longer sent or counted as spending.
- **Refund and income directions are read more carefully:** from the Debit and Credit columns, from the running balance, from a refund status and from the usual sign of each type, in that order of trust where the file has them.
- *Flip* keeps your edits and ticks on the row you made them on, also beside another row with the same amount.
- One-line entry keeps the whole word in `bus$50` and `rent$100`.
- A typed row with the opposite sign is entered as a refund.
- **A split that fails halfway is taken back,** without touching an edit made meanwhile; a share you edited is kept and you are told to check it.
- The budget hint, the budget total and the CSV headers follow your language.
- **Errors from Claude Code, Codex and Antigravity (agy) no longer show keys or passwords** that the program printed. An agy run that ends without a full answer now fails with a clear message instead of being used.

## 0.11.1

- **A statement whose amounts carry a sign is read by the sign, as in 0.10.1:** a type such as `ATM Deposit`, `ATM入金` or `一括支払` no longer turns rows around or drops a refund's minus; only a type that is just a direction (Debit, Credit, 出金, 入金) says which sign the file uses. One 薪 in a shop's name (薪火烤肉) no longer reads a whole file as refunds.
- A correction shown on a row (*Corrects +30 entered the other way round*) is applied to that row's entry, also when the purchase beside it was left out; a row whose amount you changed in the review is entered as new.
- In the review, a refund stays a refund while you retype its amount (an emptied box or a 0 on the way to 0.50 turned it into spending).
- A receipt row you keep although it is already entered is entered under an id of its own, instead of being skipped while the notice said it was entered and the file was archived.
- A failed split is taken back also when a member's ledger folder was changed or two members share one folder.
- One-line entry reads `hk$50` and `nt$100` as HKD and TWD, and `€12,50`, `12,50 euros` and `12,50 块` as 12.50.
- The budget card counts this month on this computer's calendar, not in UTC (early on the 1st in Japan it counted the month before).
- **The add row at the end of the ledger is in the currency the page shows again**, as in 0.10.1 (0.11.0 used the default input currency, so 100 typed on a CNY page became 100 JPY); the amount field now names the currency.
- A split that cannot write one member's share is taken back: the rows added for the others are removed and the original entry gets its amount back.
- Two members set to the same ledger folder no longer count its entries twice; the folder's ledgers count for the first of them.
- A statement row you tick in although it may already be entered is entered under the next free id instead of being dropped behind the earlier entry's id. A receipt read again is checked with its entry ids, so the entry made from it (also after you corrected its amount) is shown as already entered.
- **A refund 0.11.0 entered the wrong way round is corrected, not repeated.** Importing the same statement again turns that `+30` into the `−30` refund it was (the row says *Corrects +30 entered the other way round*), so the month shows 70 spent, not 130. Only spending entered from a statement is corrected, each entry once, and never when the ledger already holds that refund or the statement also lists the purchase itself (a same-day return stays a purchase and a return). The new rows are saved first, so cancelling a missing exchange rate changes nothing.
- **Rows the ledger already has are shown as entered**, also after you corrected their amount (re-reading a receipt you fixed from 100 to 80 no longer adds 100 beside it) and after *Later*. A row with no readable amount is never taken for an entry. Two identical lines in one statement (two ¥5 bus fares) are both entered.
- **Flipping twice gives back the first reading:** each row keeps your choices by its own date, text, size and currency, whatever order the readings list it in; what you ticked in or out wins over the *maybe already entered* default.
- Statements: a `Transfer fee` is a charge, not a transfer; a transfer under a `Transaction Type` column stays a transfer and is not sent to AI; an all-positive file with a `Credit` label reads purchases as spending (as 0.11.0); a running balance follows the dates, so three deposits that raise it are money in; `AMAZON_REFUND` is a refund.
- One-line entry: `AMAZON_REFUND 50 USD` is a refund; `coffee12,50 EUR` is 12.50 while `PS5,20 EUR`, `12月5,20 EUR` and `买2,50 元` keep their amount (20, 20, 50), and `12,50 ice` is not a decimal; a category you named *Income / ACME* no longer files lunch at ACME as pay.
- Two members dropping the same receipt in their own inboxes get a draft each, entered for the right member; entering or discarding one leaves the other. A new member gets a folder of their own (`New member 2`), so two members never count each other's entries.
- A note changed after it was read is neither moved nor copied into the monthly archive; a notice says so.
- **Antigravity (agy) answers come back whole, and leftovers are shown.** The full answer from agy's final line is used instead of the pieces streamed before it; an answer that arrives just before the time limit is kept even if cleanup runs past it; and when agy keeps a copy of a request (no conversation id came back, or deleting it failed), a notice says so with the command to remove it, instead of only the developer console.
- **Importing again after the update: possible repeats start left out.** A statement or receipt row that may already be in the ledger of the member you import for (the same day and amount, either sign, so a refund 0.10.1 entered the other way round is found too) is shown with *Maybe already entered* and starts left out; include it with one click. Nothing is dropped without being shown, and another member's identical purchase does not count. A row of a partly entered draft whose number another entry already has gets its own number, so it is no longer skipped.
- **Statements read correctly again** where 0.10.1 or 0.11.0 read them right: under a `Type` column a value that names a transfer (`Transfer`) is a transfer and is not sent to AI, also beside Debit and Credit columns, while other values (`Purchase`, `Direct deposit`) follow their sign; closed, cancelled and undated rows and loan interest no longer decide which sign is spending; *nonrefundable* is not a refund; separate Debit and Credit columns win over a `Transaction Type` column; rows whose type says Debit or Credit show which sign the others use; a running balance is used even when every amount is positive; `ご利用先` marks a card statement and `利用者` alone does not; and European amounts (`12,50`, `1.234,56`) are read as 12.50 and 1234.56.
- **Flip keeps your edits.** Dates, descriptions, amounts, categories and rows you left in or out stay as you set them in the review, also through a second Flip and when a charge and a same-size return share a day, and nothing is sent to AI again; rows that change between spending and income, and rows with no category, are left for you to file. Flip reads the file's signs the other way round, so it is not a plain swap of spending and income: check the summary at the top before entering.
- An even split with no description (written `AA`) can no longer be split again.
- One-line entry: `HK$50` and `NT$100` are Hong Kong and Taiwan dollars, `12,50 EUR` is 12.50, *nonrefundable* is not a refund, lunch at a company you were paid by is not filed as pay (in Chinese or English categories), a comma counts as a decimal comma only right before a currency (`2 coffees 12/5,20 EUR` is 20 EUR on 5 December), and a day on its own (`30号`) is the latest such day, last month if it has not come yet this month. Entering a foreign currency without a saved rate still asks the exchange-rate service for that day's rate (the date and the two currencies only), as every entry did.
- *Read the current note* never archives or trashes the note, also when it reuses a draft the inbox made and you confirm it later from the dashboard. A file that changed after it was read is never archived or trashed; a notice says it was kept.
- The sample notice names the marker the sample rows carry, in either language; with no ledger at all, *Add* is a plain button too.
- *Check* asks the provider for its model list where the provider has one (some, such as Zhipu, only check that a key is chosen) or looks for the program on this computer; it does not try the model you picked.
- **Antigravity (agy) on this computer, safer:** only agy's own cleanup command removes the conversation a request made, so the plans and other files agy keeps are no longer deleted; pressing Cancel while that cleanup runs now cancels; and a run that stops early (an error exit, or no final answer) is reported as a failure instead of being used as a complete answer. Picking a listed model also closes the box of a model typed earlier, so typing there can no longer change it.

## 0.11.0

- **The totals no longer cover the ledger** in a medium-width pane (about 800 px, as with both sidebars open on a laptop): below 900 px the cards go under the table, and a table wider than its column scrolls inside it instead of running under the cards.
- In a narrow sidebar the sample notice puts *Remove samples* under its sentence instead of squeezing the sentence into a column one word wide.
- An empty ledger has one highlighted button, *Load samples*; *Add* is a plain button until there are entries.
- An AI service's page title and the placeholder of its name follow the provider you switch to, and its new name.
- **AI model picker.** A model you pick from the list is saved, so *Check* and requests use the model the menu shows. With no model chosen the menu says *Choose a model*; for Claude Code, Codex and Antigravity on this computer it says *Use the CLI's default*, and the program keeps choosing its own model as before. Opening settings never changes a saved model. Gemini through Antigravity (agy) on this computer is now one of the services that need no key (desktop only); agy saves each conversation in `~/.gemini/antigravity-cli`, and the plugin deletes the one a receipt made as soon as the answer is in.
- **One-line entry (off by default).** Turn on *Settings → Appearance → One-line entry* and *Add* opens one line: type `yesterday lunch 680 yen PayPay` and the entry is printed below it like a line on a receipt, with date, description, amount and currency, category and payment method. Enter enters it and keeps the line open for the next one; Esc clears it. Click any part to open the full form with everything filled in, or switch to it with *Each field*. Everything is read on this device: no AI service, no network. Categories follow how the same shop was filed before in your ledger. With the setting off, *Add* opens the same form as before.
- **Month in review.** The Charts tab in month view starts with a card comparing this month with the last (the same number of days while the month is still running, and in amounts rather than a percentage when one large bill would make it meaningless), the three categories that moved most (click one to open its subcategories), the three largest entries, and, with a monthly budget, what is left and how much that is per remaining day.
- Pie slices are ordered largest first and take the same colours as *Where it went*, so a category has one colour on the tab.
- **Card statements with refunds read the right way round.** With one signed amount column, the sign is taken from what the file shows: a card statement (`利用金額`) lists charges, so its negatives are refunds; a running balance (`Balance`, `残高`, `余额`) shows which way money moved; then the side refunds and pay are on. When none of these is there, negatives are spending, as before. A card statement with refunds, or any file whose refunds or pay are named as such, no longer has its charges entered as income. If spending and money in still come out the wrong way round, the review offers *Spending and income swapped? Flip*.
- Statements: a direction column (`取引区分`, `入出金区分`, `Transaction Type`, `Type`) decides a row when it says which way the money went (`出金` / `入金`, `Debit` / `Credit`, `支出` / `收入`). Other values in it, such as `Card payment`, `ATM` or `振込`, leave the row to its sign, and the review offers *Flip* for them. Alipay's and WeChat's rows that are neither stay transfers. Files whose header has Japanese words (`残高`, `取引`, kana) are read in yen; a Traditional Chinese `金額` header alone is not.
- *Today* and *This week* follow the calendar on this device; before, a Monday entry could drop out of the week and *Today* could count yesterday in the early hours.
- The add row at the end of the ledger dates an entry today when today is in the period on screen (it used to write the 1st of the month), uses the default input currency and records the member being viewed.
- An AI draft entered in two goes enters every row; a draft saved without rows no longer stops the plugin from loading.
- *Split evenly* with no description writes `AA` instead of ` (AA)`.
- The chart cards stay inside a narrow pane instead of running past its right edge. Review rows and the parts of a printed entry show a visible focus ring when you move with the keyboard, and their colours stay readable in narrow panes.

## 0.10.1

- **Report a problem** and **Suggest a feature** at the bottom of the settings open the plugin's GitHub issue form with the plugin version, Obsidian version and operating system filled in. Nothing from your vault, settings or keys goes into the link.
- Issue forms for setup trouble, bugs and feature requests.
- Modals set their own text colour so dark themes keep them readable.

## 0.10.0

- **Income.** Record salary and other money received: *Add* has an *Expense / Income* switch, with an income category and the account it was paid into. Income rows sit in the same monthly table under the top-level category `收入` (`收入 / 工资`, `收入 / 利息与理财` …), so existing ledgers need no change.
- The dashboard shows income and what is left over next to the period's spending, once the ledger has any income. Spending totals, *Where it went*, charts, budgets and daily notes still count spending only; day totals no longer add transfers.
- Statement imports list income rows (Alipay, WeChat, bank deposits) in the review with a guessed category; they start left out, and one button enters them all. *Settings → Income* sets the categories and can enter statement income by default.
- The ledger note's pie charts leave out categories where refunds outweigh spending and list them under the chart, instead of writing a negative slice.
- Settings on phones: rows keep their inset, hairlines stay inside each card, and the first rows are split into *Currency*, *Receipts* and *Appearance*; descriptions are shorter, and text areas fill the row.
- Editing an entry: a double-clicked cell edits the stored value instead of the text drawn around it (badges and hints stay out), and on phones or narrow panes a tap opens the editor without also starting an inline edit. In the edit dialog the date is a date picker, and *Save* stays off until something changes, so opening and closing an entry never rewrites it.
- Ledgers with income get `total_income` and `balance` properties; `total_expense` is unchanged, and ledgers without income keep their properties as they were.

## 0.9.1

- Charts tab: after clicking a category, its subcategory chart stays in its own card instead of spilling over the trend and payment charts.
- *By period · categories* stays open when you click a slice, a period or *Back*, instead of folding up after every click.
- *Where it went* and the pie under *By period* follow each other: pick a category in either and the other selects it too; *Back to all categories* clears both.
- *Where it went* keeps every category listed while one is selected, so you can switch straight to another.

## 0.9.0

- **Twelve AI providers built in, one key for every plugin.** OpenAI, Anthropic and Gemini come first, then DeepSeek, OpenRouter, Qwen, Kimi, Zhipu, SiliconFlow, Ollama, LM Studio and any OpenAI-compatible server. Keys are picked from Obsidian's Keychain under shared names (`openai-api-key` …), so a key saved once serves every plugin. **Check** lists the models the key can use and shows the balance where the provider offers one; the model menu puts recommended picks first. New services start on OpenAI `gpt-6-luna`.
- Claude Code and Codex on this computer can file statement rows. They read text only, so receipt photos go to the next service.
- Every AI error names the service and the next step: no key, key rejected, out of quota, model missing, timed out, offline.
- Your settings move over on first start: services, their order, models and on/off state are kept, old Keychain names keep working, and any key still in plain text moves into the Keychain.
- **Compare two points on the trend chart.** Click two bars, or drag across them, and read the change: from → to, the difference, the percentage and what was spent in between. By day (the viewed month, up to today) or by month (across years). Works with touch, and with the keyboard: arrows move, Enter picks, Shift with an arrow stretches, Esc clears.
- Provider names follow the interface language (通义千问, 硅基流动 … in Chinese, Qwen, SiliconFlow … in English).
- Pressing Enter to confirm a Chinese or Japanese input candidate no longer adds the entry.
- Segmented controls (Transactions / Charts, By day / By month) show the chosen segment clearly in dark themes, and themes that ring every button no longer make the other segment look chosen.
- **Serif numbers** (on by default): the total for the period on the dashboard is set in Didot italic, Georgia where Didot is not installed. Turn it off in settings.
- Settings groups: the rows' rounded ends are marked at most once per frame, and the watcher stops when the settings tab closes.

## 0.8.1

- Archiving a source note appends to the monthly archive instead of rewriting the whole file.

## 0.8.0

- **Import statements with suggested categories.** A command (and the file menu of a CSV in the vault) reads Alipay, WeChat Pay, Japanese bank and card, and plain Date / Description / Amount CSV files on this device, in UTF-8, GB18030 or Shift_JIS. Income rows, closed and failed payments are left out; refunds become negative rows and moves between your own accounts go to *Transfer*. A row is first filed as the same description was filed before in your ledger; only the remaining rows go to the enabled AI services, with just their description, amount, currency and the statement's own category. The review shows how many came from each, marks AI-suggested categories, flags rows that may already be entered, and writes nothing until confirmed.
- *Regenerate charts in all monthly reports* also finds ledgers named `账本 YYYY-MM`.
- **Ledger view for Bases.** A base can show its notes as a ledger: total, average and count, then one bar per note in the report currency, with a subtotal per group when the base is grouped. Monthly ledgers are read by their `total_expense`; for other notes, pick the amount property or the first one holding numbers is used. Registered only where Bases exists and is on; when Bases is turned on later, the view appears within a few seconds.
- **Monthly ledgers no longer share a name with monthly notes.** New ledgers are `账本 2026-01.md` (`Ledger 2026-01.md` with an English interface) and source archives `账本原文 2026-01.md`, so `[[2026-01]]` keeps pointing at the monthly note. Ledgers named `2026-01.md` are still read and written; the command *Rename monthly ledgers so they do not clash with monthly notes* renames them after showing the list and points links that name the folder at the new files; a bare `[[2026-01]]` is left to the monthly note.
- The saved exchange rates are read the first time a rate is needed instead of while Obsidian starts.

## 0.7.2

- **Receipts embedded in a note are read.** Running the command on a note (or dropping one in an inbox folder) used to send only the text, so `![[receipt.png]]` reached the AI as those words and the image never did. Now the images a note embeds (`![[…]]` or `![](…)`, up to six) go with the text to services that read images; with none, the message says to turn on *Reads images* or add such a service. The review shows the first image.
- Releases are built by GitHub Actions from the tag, with a build provenance attestation for `main.js`, `manifest.json` and `styles.css` (`gh attestation verify`). The release stops if the tag, `manifest.json`, `package.json`, the lockfile and `versions.json` disagree.
- CI runs lint, tests and the build on Node 20 and 22 for every push and pull request.

## 0.7.1

- **No exchange rate, no dead end.** When a rate cannot be fetched (offline, or a currency the rate service does not list), a dialog asks for it, filled in with the last rate seen for that currency. Entering recurring expenses, drafts, samples, quick entries and date changes all use it; cancelling writes nothing. The rate is saved with each entry and reused for that day.
- Settings say only what is sent where: inbox folders send files to the AI service at once, and to the next service if one fails.

## 0.7.0

- **Passes the community directory's review with no findings.** The TypeScript library is set to ES2021 instead of borrowing it from Node's typings, which the scanner does not install; it read 310 calls such as `Object.entries` as untyped.
- Styles use no `!important`, `all` or `:has()`: buttons and the search field reset Obsidian's look property by property, reduced motion zeroes the kit's timing variables and also stops the *Where it went* chevron, and the last row of a settings group is marked by the plugin. Nothing else looks different.
- `npm run lint` runs the directory's rules twice, once with full types and once without the dev typings, plus stylelint for those three CSS rules; any warning fails it. The old lint config that downgraded the unsafe-type rules to warnings is gone.

## 0.6.0

- **AI services in one list.** Gemini and the OpenAI-compatible endpoints are now one list. Each service has its own address, model and key, with presets for DeepSeek (default), Qwen, SiliconFlow, Kimi, Zhipu GLM, Gemini, OpenAI and any OpenAI-compatible or local server. Settings from 0.5.x move over by themselves.
- **Model list and test connection.** Fetch the models your key can use (free). The test checks the model list, then sends one tiny request, and says which of these it is: no key, key rejected, out of balance or quota, model not found, rate limited, no reply in time, or the service could not be reached. A copy button gives diagnostics without the key or any ledger content.
- **Reads images** per service: image receipts skip services that cannot read pictures.
- **Drafts are kept.** What the AI reads is saved as a draft before the review opens. Closing the dialog keeps it under *To review* on the ledger; the same receipt reuses its draft instead of being sent again; *Discard draft* throws it away and keeps the file.
- **Refunds, transfers, duplicates.** Mark a row as expense, refund (negative amount) or transfer (top-level category 转账 or Transfer, listed but not counted as spending). Rows matching an existing entry by date, currency and amount are marked *Maybe already entered*. Leave any row out before entering.
- **Progress, Cancel and Retry** while a receipt is read; *Open settings* when no service is set up.
- **Samples.** An empty ledger offers three sample rows, marked as samples and removable in one click. While the ledger is still loading, no empty state is shown.
- **English and Chinese interface**, following Obsidian's language. Currency and time zone never depend on it.
- **Narrow panes and phones:** the table keeps description and amount; tap a row to edit it.
- Charts leave out transfers and zero amounts.
- README in English and Chinese, with what is sent where and what it costs.
- Requires Obsidian 1.13.0.
- Settings rows, group titles, list chevrons and separators share one left and one right edge, on each service page too. Day headings line up with the checkboxes; the sample banner and *Where it went* rows line up with the cards; *By period* opens with a chevron on the right.
- Toggles are sized through Obsidian's own toggle variables, so the knob sits 2px from every edge when off and on. Pressed, it stretches inside the track (off to the right, on to the left) instead of growing past it; with reduced motion it neither stretches nor slides.

## 0.5.0

- New look in the style of current Apple apps: solid cards and grouped lists, a glass header bar and glass dialogs, settings drawn as grouped lists, charts in eight distinct colours (the seventh category no longer repeats the first colour). Follows your theme and accent colour; glass turns solid when the system asks for reduced transparency. The paper style option is gone.
- New id `ai-accounting` and name **AI Accounting**, as the community directory requires. Settings from `ai-accounting-plugin` are imported on first start.
- Monthly budgets by category, with a budget card on the ledger page.
- Recurring expenses, added each month through the review dialog and never twice.
- API keys move to Obsidian's secret storage and can be shared with other plugins. When an old file has both an endpoint list and the single OpenAI key from early versions, that key is kept as a disabled endpoint instead of staying in plain text.
- Requires Obsidian 1.13: settings use Obsidian's own lists and pages for members, recurring expenses and AI endpoints, and show up in settings search.
- Settings rebuilt with Obsidian's own section headings, toggles and buttons; no inline styles.
- Fixed: adding an entry from a day's detail in the charts view failed because the exchange rate was saved under the wrong field.
- Model replies are typed and checked; `npm run lint` passes with no errors.
- A quieter ledger header: Ledger and Charts, one month capsule that opens a month picker, a search field, and a single Filter button for day, month or year, currency, member, category and payment method.
- Row actions appear when you point at a row (always shown on touch screens); the member initial shows only in a ledger with more than one member.
- The review dialog lists one line per transaction with the full text; click a line to edit it, and pick the date from a month calendar. Lines with something missing open by themselves.

## 0.4.0

- The ledger reads like a ledger: grouped by day with a total for each day, totals and "where it went" beside it, and the period analysis folded away.
- Two identical purchases on the same day are marked as kept apart on purpose.
- The review window shows the receipt or note next to the draft, marks empty or unreadable cells, and adds up the total.
- Charts take their colours from the theme; the trend highlights the month you are viewing.
- Optional **纸墨风格 (Paper & ink style)** in settings. Off by default, so the dashboard follows your theme.
- Styles rewritten from scratch on a small shared style kit; the dashboard and dialogs no longer use inline styles.

## 0.3.0

- Processed inbox files go to the trash instead of being deleted when no archive folder is set.
- CSV export now escapes quotes correctly.
- AI output is checked before use: a non-text value can no longer end up as `[object Object]` in your ledger.
- Delete asks for a second click instead of a browser dialog.
- The dashboard updates right after an import is confirmed, and charts redraw when you switch between light and dark themes.
- Default Gemini model updated to `gemini-2.5-flash`; the retired 1.5 default is migrated.
- Removed the ribbon button that only showed a notice, unused code and the `lodash` dependency.

## 0.2.1

- Review before saving; record IDs; safe Markdown cells; the Gemini key moved from the URL to a header.
