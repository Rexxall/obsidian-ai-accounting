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
export function locateTransaction(lines: string[], tx: {id?: string; sourceRow?: string; sourceLine?: number}): number {
    if (tx.id) {
        const matches = lines.map((line, i) => recordId(line) === tx.id ? i : -1).filter(i => i >= 0);
        if (matches.length !== 1) throw new Error(tr('The transaction is missing or its ID repeats. Refresh the ledger.', '交易不存在或标识重复，请刷新账本。'));
        const index = matches[0]!;
        if (tx.sourceRow && lines[index] !== tx.sourceRow) throw new Error(tr('This transaction changed in the meantime. Refresh and try again.', '这笔交易已被修改，请刷新后重试。'));
        return index;
    }
    if (tx.sourceLine !== undefined && lines[tx.sourceLine] === tx.sourceRow) return tx.sourceLine;
    const matches = lines.map((line, i) => line === tx.sourceRow ? i : -1).filter(i => i >= 0);
    if (matches.length !== 1) throw new Error(tr('The old row moved and cannot be found for sure. Refresh and try again.', '旧交易的位置已变化，无法唯一确认，请刷新后重试。'));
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
export function withDraftIds<T extends { id?: string }>(rows: T[], hash: string): T[] {
    const stem = hash.slice(0, 32);
    return rows.map((row, index) => (row.id ? row : { ...row, id: `${stem}-${index}` }));
}
