---
name: ai-accounting
description: Review receipts and import statements into an Obsidian Markdown ledger. Use when asked to record an expense, review recurring entries, reconcile a monthly report or copy transactions to daily notes.
---

# AI Accounting

AI Accounting turns notes, receipt images and statements into reviewable transactions. The reviewed rows are saved in monthly Markdown ledgers and can also be copied to daily notes.

## Before you start

Use a running Obsidian desktop app with the 1.12.7+ installer. This plugin requires Obsidian 1.13.0 or later. Enable **Settings → General → Command line interface** and install and enable AI Accounting in the target vault.

Run `obsidian commands filter=ai-accounting` first. Look for the full command ID in the output. A CLI error can still return exit code 0. With multiple vaults, put `vault="Workshop"` immediately after `obsidian` in each call, substituting the intended vault.

For one receipt, open just its source with `obsidian open path="Examples/Receipt.md"`. Check the current account and its ledger folder in the UI. To prepare drafts outside the inbox, use the current-note command; a watched inbox can start processing on file creation.

## Commands

| CLI command                                                          | Open first                             | What happens                                                                                                           |
| -------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `obsidian command id=ai-accounting:scan-magic-inbox`                 | Any view                               | Processes supported files in the configured inbox and opens draft review. Confirmed inputs can be archived or trashed. |
| `obsidian command id=ai-accounting:open-accounting-dashboard`        | Any view                               | Opens or focuses the dashboard tab.                                                                                    |
| `obsidian command id=ai-accounting:process-current-note`             | Target receipt note or supported image | Reads that single source, opens draft review and keeps the original in place.                                          |
| `obsidian command id=ai-accounting:open-dashboard-new-pane`          | Any view                               | Opens a separate dashboard split.                                                                                      |
| `obsidian command id=ai-accounting:regenerate-all-visuals`           | Any view                               | Directly rewrites charts in recognized monthly ledgers in the configured finance folder.                               |
| `obsidian command id=ai-accounting:rename-monthly-ledgers`           | Any view                               | Shows a confirmation for planned renames and link rewrites if eligible files exist.                                    |
| `obsidian command id=ai-accounting:import-statement`                 | Any view                               | Opens a file picker for CSV, TSV or TXT, then a transaction review. Missing exchange rates can require input.          |
| `obsidian command id=ai-accounting:add-recurring-expenses`           | Any view                               | Opens review for outstanding configured recurring expenses for this month.                                             |
| `obsidian command id=ai-accounting:sync-historical-to-daily-journal` | Any view                               | With daily-note copying enabled, writes historical entries to daily notes directly.                                    |

## Links

`obsidian://ai-accounting` focuses the dashboard. `obsidian://ai-accounting?action=dashboard-new-tab` is the branch defined for a new tab. Obsidian can replace the `action` value with the handler name during URI dispatch. Use the dashboard command for reliable access and `open-dashboard-new-pane` for a separate split.

## Files and formats

An agent can prepare a receipt note such as `2026-05-12: paper supplies, JPY 420, paid in cash.` or a note embedding `![[Receipts/paper.png]]`. For a statement, supply a delimited text file with a date and an amount, debit or credit column. For example:

```csv
date,description,debit,currency
2026-05-12,Paper supplies,420,JPY
```

In the default English naming scheme a monthly file is called `Ledger 2026-05.md` in the applicable account folder. The plugin also reads legacy `2026-05.md`. It writes a transaction table (date, description, category, original amount, currency, exchange rate, base amount, payment method), stable row IDs and calculated properties. A generated row can look like this:

```text
| 2026-05-12 | Paper supplies | Office | 420.00 | JPY | 1.000000 | 420.00 | Cash | <!-- aa:demo-paper -->
```

For one expense in a JPY ledger, the properties might read `total_expense: 420`, `base_currency: JPY` and `transaction_count: 1`. Income can also produce `total_income` and `balance`. The optional Bases view `ai-accounting-ledger` can display a numeric property such as `total_expense` selected in its amount option. Generated Mermaid fences include diagrams such as `pie title 2026-05 支出分布` with a line like `"Office" : 420.00`. Use statement import or receipt review to populate the ledger and regenerate totals. Editing a chart does not enter a transaction.

Depending on settings and source type, saving can also update a monthly source archive or daily notes. The dashboard’s CSV download is named e.g. `transactions-2026-05.csv`. For example, an English-interface export begins with `Date,Description,Category,Amount,币种,汇率,基准金额,Payment method`.

## Safety

Confirm the account, dates, currencies, rates, duplicates and destinations before saving. Receipts and embedded images can be sent to the configured AI service. Statement amounts are parsed locally, but uncategorized descriptions, amounts and currencies can be sent for AI categorization before review. Check archive settings before scanning: an empty archive folder sends a processed inbox original to trash. Use single-note review when the original must remain in place. Do not delete notes, edit IDs or computed totals to suppress duplicates, or access API keys in `data.json` or secret storage.

## Check it worked

Open the account’s ledger for the transaction month. Locate the row by its date, amount, currency and stable ID, then compare its base amount and the updated `transaction_count` with the approved rows. If daily copying was requested, check the matching day as well. A saved draft in the dashboard still needs review before it counts as a ledger entry.
