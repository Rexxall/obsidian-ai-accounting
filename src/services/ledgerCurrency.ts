/**
 * Each monthly ledger keeps its amounts in the report currency it was started in, written as `base_currency` in its
 * properties. After the report currency changes, older ledgers stay as they are and are converted when read.
 */

const CODE = /^[A-Z]{3}$/;

/** The currency a ledger's 本币金额 column is in; `fallback` for a file that does not say. */
export function ledgerCurrency(content: string, fallback: string): string {
    const properties = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? '';
    return /^base_currency:\s*["']?([A-Z]{3})["']?\s*$/m.exec(properties)?.[1]
        ?? /\|\s*本币金额 \(([A-Z]{3})\)\s*\|/.exec(content)?.[1]
        ?? fallback;
}

/**
 * The currency one row's 本币金额 is in. Up to 0.11.2 a row added to an older month after a switch was written in the
 * new currency; where the row itself shows that, the ledger's currency does not apply. Null when it is in a currency
 * the row does not name, so only its original amount can be used.
 */
export function rowCurrency(row: { amount: number; currency: string; rate: number; baseAmount: number }, ledger: string): string | null {
    if (!CODE.test(row.currency)) return ledger;
    const unconverted = row.rate === 1 && Math.abs(row.baseAmount - row.amount) < 0.005;
    if (row.currency !== ledger) return unconverted ? row.currency : ledger;
    return row.rate === 1 || !Number.isFinite(row.rate) || Math.abs(row.amount * row.rate - row.baseAmount) > 0.01 + Math.abs(row.amount) * 1e-6 ? ledger : null;
}
