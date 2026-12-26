import { tr } from '../i18n';

/** Lossless table cells and explicit record identity; never deduplicate by amount. */
export function encodeCell(value: unknown): string {
    return (typeof value === 'string' || typeof value === 'number' ? String(value) : '').replace(/&/g, '&amp;').replace(/\|/g, '&#124;')
        .replace(/\r?\n/g, '&#10;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
export function decodeCell(value: string): string {
    return value.replace(/&#124;/g, '|').replace(/&#10;/g, '\n')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
export function recordId(row: string): string | undefined {
    return /<!-- aa:([a-zA-Z0-9_-]+) -->/.exec(row)?.[1];
}
export function tableCells(row: string): string[] {
    const plain = row.replace(/\s*<!-- aa:[a-zA-Z0-9_-]+ -->\s*$/, '').trim();
    if (!plain.startsWith('|') || !plain.endsWith('|')) return [];
    return plain.slice(1, -1).split(/(?<!\\)\|/).map(c => decodeCell(c.trim().replace(/\\\|/g, '|')));
}
/**
 * Whether a note is a ledger this plugin keeps: its properties, its report, its table header or one of its rows.
 * An empty note counts, since nothing in it can be harmed. Tells an old ledger "2026-01" from a monthly note of that name.
 */
export function looksLikeLedger(content: string): boolean {
    if (!content.trim()) return true;
    const properties = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? '';
    if (/^(?:base_currency|total_expense|transaction_count):/m.test(properties)) return true;
    if (content.includes('%% BEGIN_AI_ANALYSIS %%') || content.includes('| 日期 | 描述 | 分类 |')) return true;
    return content.split('\n').some(line => {
        const cells = tableCells(line);
        return cells.length >= 7 && validDate(cells[0] ?? '') && Number.isFinite(parseFloat(cells[3] ?? '')) && /^[A-Z]{3}$/.test(cells[4] ?? '');
    });
}
export function newRecordId(): string { return crypto.randomUUID(); }
export function validDate(date: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(`${date}T12:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
export function validateTransaction(tx: {date: string; amount: number; currency: string; rate?: number; baseAmount?: number}): void {
    if (!validDate(tx.date)) throw new Error(tr('Enter a valid date (YYYY-MM-DD).', '请填写有效日期（YYYY-MM-DD）。'));
    // Refunds are negative.
    if (!Number.isFinite(tx.amount)) throw new Error(tr('The amount must be a number.', '金额必须是有效数字。'));
    if (!/^[A-Z]{3}$/.test(tx.currency)) throw new Error(tr('Use a three-letter currency code, such as JPY or CNY.', '请使用三位币种代码，例如 JPY、CNY。'));
    if (tx.rate !== undefined && (!Number.isFinite(tx.rate) || tx.rate <= 0)) throw new Error(tr('The exchange rate must be above zero.', '汇率必须大于零。'));
    if (tx.baseAmount !== undefined && !Number.isFinite(tx.baseAmount)) throw new Error(tr('The amount in the report currency is not valid.', '本币金额无效。'));
}
export function renderTransaction(tx: { id?: string; date: string; description: string; category: string; amount: number; currency: string; rate: number; baseAmount: number; paymentMethod?: string }): string {
    validateTransaction(tx);
    const id = tx.id || newRecordId();
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error(tr('The transaction ID is not valid.', '交易标识无效。'));
    return `| ${[tx.date, tx.description, tx.category, tx.amount.toFixed(2), tx.currency,
        tx.rate.toFixed(6), tx.baseAmount.toFixed(2), tx.paymentMethod || '未分类'].map(encodeCell).join(' | ')} | <!-- aa:${id} -->`;
}
/** After one of several identical rows without an ID was rewritten, the other records read with it stand for one row fewer. */
export function rowChanged(rows: {sourcePath?: string; sourceRow?: string; sourceCopies?: number}[], changed: {sourcePath?: string; sourceRow?: string}): void {
    for (const row of rows) if (row !== changed && row.sourceCopies !== undefined && row.sourcePath === changed.sourcePath && row.sourceRow === changed.sourceRow) row.sourceCopies--;
}
export function locateTransaction(lines: string[], tx: {id?: string; sourceRow?: string; sourceLine?: number; sourceCopies?: number}): number {
    if (tx.id) {
        const matches = lines.map((line, i) => recordId(line) === tx.id ? i : -1).filter(i => i >= 0);
        if (matches.length !== 1) throw new Error(tr('The transaction is missing or its ID repeats. Refresh the ledger.', '交易不存在或标识重复，请刷新账本。'));
        const index = matches[0]!;
        if (tx.sourceRow && lines[index] !== tx.sourceRow) throw new Error(tr('This transaction changed in the meantime. Refresh and try again.', '这笔交易已被修改，请刷新后重试。'));
        return index;
    }
    const matches = lines.map((line, i) => line === tx.sourceRow ? i : -1).filter(i => i >= 0);
    // One of several identical rows is gone: the row now at this line may be another entry.
    const sameCopies = tx.sourceCopies === undefined || tx.sourceCopies === matches.length;
    if (sameCopies && tx.sourceLine !== undefined && lines[tx.sourceLine] === tx.sourceRow) return tx.sourceLine;
    if (!sameCopies || matches.length !== 1) throw new Error(tr('The old row moved and cannot be found for sure. Refresh and try again.', '旧交易的位置已变化，无法唯一确认，请刷新后重试。'));
    return matches[0]!;
}

export type EntryKind = 'expense' | 'refund' | 'transfer' | 'income';

/** Top-level category of money received. */
export const INCOME_CATEGORY = '收入';
/** Income categories offered until the settings say otherwise. */
export const DEFAULT_INCOME_CATEGORIES = ['工资', '兼职', '奖学金与资助', '转账收入', '利息与理财', '报销', '其他收入'];

const TOP = (names: string) => new RegExp(`^\\s*(?:${names})\\s*(?:$|[/>:：])`, 'i');
const TRANSFER_TOP = TOP('转账|transfers?');
const INCOME_TOP = TOP('收入|income');

/**
 * Transfers have the top-level category 转账 (or Transfer) and are not spending; income has 收入 (or Income) and is
 * counted on its own; refunds are negative amounts of spending.
 */
export function entryKind(tx: { amount?: number; category: string }): EntryKind {
    if (TRANSFER_TOP.test(tx.category || '')) return 'transfer';
    if (INCOME_TOP.test(tx.category || '')) return 'income';
    return Number(tx.amount) < 0 ? 'refund' : 'expense';
}

/** What a row adds to spending: transfers and income add nothing, refunds subtract. */
export function spent(tx: { amount?: number; category: string; baseAmount: number }): number {
    const kind = entryKind(tx);
    return kind === 'transfer' || kind === 'income' ? 0 : tx.baseAmount;
}

/** What a row adds to income, in the report currency. */
export function earned(tx: { amount?: number; category: string; baseAmount: number }): number {
    return entryKind(tx) === 'income' ? tx.baseAmount : 0;
}

/** "收入 / 工资" for a bare name; a name that already starts with 收入 is kept. */
export function incomeCategory(name: string): string {
    const text = name.trim();
    if (INCOME_TOP.test(text)) return text;
    return `${INCOME_CATEGORY} / ${text || DEFAULT_INCOME_CATEGORIES[DEFAULT_INCOME_CATEGORIES.length - 1]}`;
}

/** Income categories from the settings text, one per line; the defaults when it is empty. */
export function incomeCategories(text: string | undefined): string[] {
    const names = (text ?? '').split('\n').map(line => line.trim().replace(/^(?:收入|income)\s*[/>:：]\s*/i, '')).filter(Boolean);
    return [...new Set(names.length ? names : DEFAULT_INCOME_CATEGORIES)];
}

const INCOME_GUESSES: [RegExp, string][] = [
    [/工资|薪资|薪水|給料|給与|賞与|ボーナス|salary|payroll|wage/i, '工资'],
    [/兼职|バイト|アルバイト|part[- ]?time/i, '兼职'],
    [/奖学金|助学金|奨学金|給付金|助成|grant|scholarship|stipend/i, '奖学金与资助'],
    [/报销|立替|経費精算|reimburse/i, '报销'],
    [/利息|利子|分红|收益|余额宝|配当|interest|dividend/i, '利息与理财'],
    [/红包|转账|转入|振込|仕送り|transfer/i, '转账收入']
];

/** A first guess at the income category of a statement row, from its description; 其他收入 when nothing fits. */
export function guessIncomeCategory(text: string, names: string[] = DEFAULT_INCOME_CATEGORIES): string {
    const hit = INCOME_GUESSES.find(([pattern, name]) => pattern.test(text) && names.includes(name));
    return incomeCategory(hit?.[1] ?? names[names.length - 1] ?? '');
}

/**
 * Draft rows with an ID from their place in the draft, so entering some rows now and the rest later never gives two
 * rows the same ID (which would make the second one look already entered). Rows that already have an ID keep it.
 */
export function withDraftIds<T extends { id?: string }>(rows: T[], hash: string, suffix = ''): T[] {
    const stem = hash.slice(0, 32) + suffix;
    return rows.map((row, index) => (row.id ? row : { ...row, id: `${stem}-${index}` }));
}

type Row = { id?: string; date: string; description?: string; amount: number; currency: string; paymentMethod?: string };

/** The card or account a row names; '' when it names none. */
function accountOf(row: Row): string {
    const name = (row.paymentMethod ?? '').trim();
    return name === '未分类' || name === 'Uncategorized' ? '' : name;
}

/**
 * The category after renaming `from` to `to`, or null when it is not in `from`. Levels are compared as the charts
 * group them: "餐饮/午餐", "餐饮 / 午餐" and "餐饮：午餐" are the same, an empty category is 其他支出 and one without
 * a second level is 一般. Deeper levels stay as they were typed.
 */
export function renamedCategory(category: string, from: string, to: string): string | null {
    const levels = [...category.matchAll(/[^/>:：]+/g)].map(m => ({ name: m[0].trim(), end: m.index + m[0].trimEnd().length }));
    const names = [levels[0]?.name || '其他支出', levels[1]?.name || '一般', ...levels.slice(2).map(level => level.name)];
    const wanted = from.split(/[/>:：]/).map(name => name.trim());
    if (!wanted[0] || wanted.some((name, i) => name !== names[i])) return null;
    const last = levels[wanted.length - 1];
    return to.trim() + (last ? category.slice(last.end) : '');
}

/** A short stable id for an imported statement row, so the same statement line gets the same id. */
export function statementRowId(row: Row): string {
    let hash = 2166136261;
    for (const ch of `${row.date}|${row.description}|${row.amount}|${row.currency}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
    return hash.toString(36);
}

/**
 * Rows of a draft to enter. A row whose number is already used by a different entry in the ledger (0.10.1
 * numbered rows by their order among the chosen ones, this version by their place in the draft) gets an id from
 * its content instead, the same on every try, so it is not taken for that other entry. Possible repeats are not
 * dropped here: the review shows them, left out, for the person to decide.
 */
export function draftRowsToSave<T extends Row>(rows: T[], existing: Row[], stem: string): T[] {
    const taken = new Set(existing.map(tx => tx.id).filter((id): id is string => !!id));
    return rows.map(row => {
        // A row the review showed as already entered and the person kept anyway is entered too, under an id of its
        // own; an id already in the ledger would make the ledger skip it while the notice says it was entered.
        if (!row.id || !taken.has(row.id)) { if (row.id) taken.add(row.id); return row; }
        const base = `${stem}-${statementRowId(row)}`;
        let id = base;
        for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
        taken.add(id);
        return { ...row, id };
    });
}

/**
 * Whether a row may already be in this member's ledger: the same day and the same size, either sign (an earlier
 * version may have read a refund the other way round), and the same currency unless the description matches too
 * (an earlier version may have guessed another currency). Only a hint: the review leaves such rows out by default.
 */
export function maybeEntered(row: Row, tx: Row): boolean {
    // A row without a readable amount matches nothing (NaN would otherwise sit within any distance test).
    if (!Number.isFinite(Number(row.amount)) || !Number.isFinite(Number(tx.amount))) return false;
    if (tx.date !== row.date || Math.abs(Math.abs(tx.amount) - Math.abs(Number(row.amount))) >= 0.005) return false;
    // A refund on one card is not the same-day purchase on another.
    if (Number(tx.amount) * Number(row.amount) < 0 && accountOf(tx) && accountOf(row) && accountOf(tx) !== accountOf(row)) return false;
    return tx.currency === row.currency || (!!row.description && (tx.description ?? '') === row.description);
}

/**
 * The entry saved under this row's own id is this row, perhaps with a corrected amount: same day and same
 * description. Re-reading the source then gives the same row again, which the review shows as entered.
 */
export function sameEntry(row: Row, tx: Row): boolean {
    return !!row.id && tx.id === row.id && tx.date === row.date && (tx.description ?? '') === (row.description ?? '');
}

/**
 * An entry an earlier reading of a statement saved with the other sign (0.11.0 read some refunds as spending):
 * a statement entry of the same day, text, currency, size and card, saved as spending where the row is a refund.
 * When only one of them names a card they may be two entries, so nothing is rewritten.
 */
export function flippedTwin(row: Row & { category?: string }, tx: Row & { category?: string }): boolean {
    const a = Number(row.amount);
    return !!tx.id?.startsWith('csv-') && Number.isFinite(a) && entryKind({ amount: a, category: row.category ?? '' }) === 'refund'
        && tx.amount > 0 && entryKind({ amount: tx.amount, category: tx.category ?? '' }) === 'expense'
        && accountOf(tx) === accountOf(row)
        && tx.date === row.date && (tx.description ?? '') === (row.description ?? '') && tx.currency === row.currency && Math.abs(tx.amount + a) < 0.005;
}

/**
 * The entries the rows correct, by row index. A row that is already in the ledger as it is (the purchase before a
 * same-day return, or a refund that was entered right) takes that entry first, so it is never corrected; each entry
 * is corrected by one row at most.
 */
export function matchTwins<T extends Row & { category?: string }>(rows: Row[], ledger: T[]): Map<number, T> {
    const same = (row: Row, tx: Row) => tx.date === row.date && (tx.description ?? '') === (row.description ?? '') && tx.currency === row.currency
        && Math.abs(Number(tx.amount) - Number(row.amount)) < 0.005
        && (accountOf(tx) === accountOf(row) || !accountOf(tx) || !accountOf(row));
    const taken = new Set<T>();
    // An entry on the row's own card first; one that names no card only for a row left without.
    const unmatched = rows.filter(row => {
        const tx = ledger.find(t => !taken.has(t) && same(row, t) && accountOf(t) === accountOf(row));
        if (tx) taken.add(tx);
        return !tx;
    });
    for (const row of unmatched) {
        const tx = ledger.find(t => !taken.has(t) && same(row, t));
        if (tx) taken.add(tx);
    }
    // A refund already in the ledger the right way leaves nothing to correct.
    const twins = new Map<number, T>();
    rows.forEach((row, i) => {
        if (ledger.some(t => same(row, t))) return;
        const tx = ledger.find(t => !taken.has(t) && flippedTwin(row, t));
        if (tx) { taken.add(tx); twins.set(i, tx); }
    });
    return twins;
}

/**
 * Statement ids for rows about to be saved: a repeated identical line (two bus fares) gets -2, -3… so each is kept.
 * An id the ledger already has is skipped over too: a row the review showed as maybe entered and you ticked in is
 * entered, not dropped behind an earlier entry's id.
 */
export function statementIds(rows: Row[], taken: ReadonlySet<string> = new Set()): string[] {
    const used = new Set(taken);
    return rows.map(row => {
        const id = `csv-${statementRowId(row)}`;
        let next = id;
        for (let n = 2; used.has(next); n++) next = `${id}-${n}`;
        used.add(next);
        return next;
    });
}

/** An entry split evenly between members: "Lunch (AA)", or "AA" when it had no description. */
export function isSplitEntry(description: string): boolean {
    return description.includes('(AA)') || description.trim() === 'AA';
}

/** The description an evenly split entry gets. */
export function splitDescription(description: string): string {
    const text = description.trim();
    if (!text) return 'AA';
    return isSplitEntry(text) ? text : `${text} (AA)`;
}

/** What a statement row is called across a Flip: its date, text and size, whichever way its sign is read. */
export function flipKey(row: { date: string; description?: string; amount: number; currency?: string }): string {
    return `${row.date}|${row.description ?? ''}|${Math.abs(Number(row.amount)).toFixed(2)}|${row.currency ?? ''}`;
}

type Edited = { date: string; description?: string; category: string; amount: number; currency: string; paymentMethod?: string; removed?: boolean };

/** What the person changed on one statement row in a review; collected across Flips. */
export type RowChange = { date?: string; description?: string; currency?: string; paymentMethod?: string; category?: string; categoryIncome?: boolean; size?: number; removed?: boolean };

/**
 * A Flip can move a row between spending and income, but never changes its place in the file.
 * For rows without that place, use the date, text, size and currency, plus a count for identical lines.
 */
export function rowKeys(rows: { date: string; description?: string; amount: number; currency?: string; sourceIndex?: number }[], isIncome: (index: number) => boolean = () => false, flipped = false): string[] {
    const seen = new Map<string, number>();
    return rows.map((row, i) => {
        if (row.sourceIndex !== undefined) return String(row.sourceIndex);
        // Money out or in, as the statement reads the first way round: a Flip turns both, so this stays the same and
        // keeps a charge and a same-size return on one day apart.
        const way = (isIncome(i) ? -1 : Math.sign(Number(row.amount)) || 1) * (flipped ? -1 : 1);
        const key = `${flipKey(row)}|${way > 0 ? 'out' : 'in'}`;
        const n = seen.get(key) ?? 0;
        seen.set(key, n + 1);
        return `${key}#${n}`;
    });
}

/** Adds what changed between the rows as a review showed them and as they were left, to the changes so far. */
export function noteChanges(changes: Map<string, RowChange>, keys: string[], shown: Edited[], edited: Edited[], isIncome: (index: number) => boolean): Map<string, RowChange> {
    const out = new Map(changes);
    keys.forEach((key, i) => {
        const before = shown[i];
        const after = edited[i];
        if (!before || !after) return;
        const change: RowChange = { ...(out.get(key) ?? {}) };
        for (const field of ['date', 'description', 'currency', 'paymentMethod'] as const) {
            if ((after[field] ?? '') !== (before[field] ?? '')) change[field] = after[field] ?? '';
        }
        if (after.category !== before.category) { change.category = after.category; change.categoryIncome = isIncome(i); }
        if (Math.abs(Number(after.amount)) !== Math.abs(Number(before.amount))) change.size = Math.abs(Number(after.amount));
        if (!!after.removed !== !!before.removed) change.removed = !!after.removed;
        if (Object.keys(change).length) out.set(key, change);
    });
    return out;
}

/**
 * The changes put on the rows of a new reading, by name, so a row keeps them however often it is flipped and
 * wherever it lands. A category goes along only where the row stays spending or stays income; a corrected
 * amount keeps its size and takes the new sign. Returns which rows the person put in or left out.
 */
export function applyChanges<T extends Edited>(fresh: T[], keys: string[], changes: Map<string, RowChange>, isIncome: (index: number) => boolean): { rows: T[]; removed: Map<number, boolean> } {
    const removed = new Map<number, boolean>();
    const rows = fresh.map((row, i) => {
        const change = changes.get(keys[i] ?? '');
        if (!change) return row;
        const next = { ...row };
        for (const field of ['date', 'description', 'currency', 'paymentMethod'] as const) {
            if (change[field] !== undefined) (next as Edited)[field] = change[field];
        }
        // A chosen category stays when it still fits the row: an income category on income, any other on the rest.
        if (change.category !== undefined && (change.category === '' || (entryKind({ category: change.category }) === 'income') === isIncome(i))) next.category = change.category;
        if (change.size !== undefined) next.amount = Math.sign(Number(row.amount) || 1) * change.size;
        if (change.removed !== undefined) removed.set(i, change.removed);
        return next;
    });
    return { rows, removed };
}
