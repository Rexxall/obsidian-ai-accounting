/**
 * Reading bank and payment-app statements (CSV) into rows, entirely on this device: dates and amounts come from the
 * file itself and never from an AI service. Alipay, WeChat Pay, Japanese bank and card exports and plain
 * Date / Description / Amount files are recognised by their column names.
 */

export interface StatementRow {
    date: string;
    description: string;
    /** Spending is positive, a refund negative. */
    amount: number;
    currency: string;
    paymentMethod: string;
    /** The statement's own category (Alipay has one), passed on as a hint. */
    hint: string;
    /** Place in the file before a Flip can reorder spending and income. */
    sourceIndex?: number;
    /** The mixed columns leave the direction uncertain. Keep this row on the device. */
    localOnly?: boolean;
}

export interface Statement {
    rows: StatementRow[];
    /** How many income rows there were. */
    income: number;
    /** Income is positive, reversals negative. The import decides whether these rows are entered. */
    incomeRows: StatementRow[];
    /** Rows that were closed, failed, or had no date or amount. */
    skipped: number;
    /** Which kind of file it looked like, for the review title. */
    source: 'alipay' | 'wechat' | 'bank' | 'card' | 'generic';
    /**
     * For a file with one signed amount column: what told which sign is spending. 'balance' (the running balance moves
     * with the amounts), 'card' (a card statement's 利用金額), 'words' (the side refunds and pay are on) or 'negatives'
     * (more negative rows than positive: a guess). Absent when the file says it in its own columns.
     */
    signFrom?: 'balance' | 'card' | 'words' | 'negatives' | 'labels';
    /** One signed amount column, so the review can offer to read it the other way round. */
    signed?: boolean;
    /** True when the rows were read with the signs turned round, as asked for. */
    flipped?: boolean;
}

export interface ReadOptions {
    /** Read a signed amount column the other way round from what the file seemed to say. */
    flip?: boolean;
}

/**
 * UTF-8 first; Alipay and older WeChat exports are GB18030, Japanese banks and cards Shift_JIS. Shift_JIS bytes often
 * pass for GB18030 (as nonsense characters), so of the two the one whose text has a statement's column names is taken.
 */
export function decodeStatement(bytes: ArrayBuffer | Uint8Array): string {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const read = (encoding: string): string | null => {
        try {
            return new TextDecoder(encoding, { fatal: true }).decode(data).replace(/^\uFEFF/, '');
        } catch {
            return null;
        }
    };
    const utf8 = read('utf-8');
    if (utf8 !== null) return utf8;
    const texts = ['gb18030', 'shift_jis'].map(read).filter((text): text is string => text !== null);
    const known = texts.find(text => findHeader(parseCsv(text)) !== -1) ?? texts[0];
    if (known !== undefined) return known;
    return new TextDecoder('utf-8').decode(data).replace(/^\uFEFF/, '');
}

/** RFC 4180 CSV: quoted fields with commas, doubled quotes and line breaks; tab-separated files too. */
export function parseCsv(text: string): string[][] {
    const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
    const sep = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? '\t' : ',';
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') quoted = false;
            else field += ch;
        } else if (ch === '"' && field.trim() === '') { quoted = true; field = ''; }
        else if (ch === sep) { row.push(field.trim()); field = ''; }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field.trim());
            rows.push(row);
            row = [];
            field = '';
        } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field.trim()); rows.push(row); }
    return rows.filter(r => r.some(cell => cell !== ''));
}

const COLUMNS = {
    date: ['交易时间', '交易创建时间', '交易日期', '记账日期', '入账日期', '日期', '年月日', '取引日', '利用日', 'ご利用日', '日付', '取扱日', 'date', 'transaction date', 'posted date', 'posting date'],
    counterparty: ['交易对方', 'payee', 'merchant', 'counterparty'],
    item: ['商品说明', '商品', '摘要', '内容', 'お取り扱い内容', 'お取引内容', '取引内容', '利用店名・商品名', 'ご利用店名', '利用店名', 'ご利用先', 'description', 'details', 'memo'],
    amount: ['金额', '金额(元)', '金额（元）', '交易金额', '金額', '取引金額', 'お取引金額', '利用金額', 'ご利用金額', 'ご利用金額（円）', '支払総額', 'amount'],
    debit: ['支出', '支出金额', 'お引出し', 'お引き出し', '出金', '出金金額', '引出額', '支払金額', 'debit', 'withdrawal', 'withdrawals'],
    credit: ['收入', '收入金额', 'お預入れ', 'お預け入れ', '入金', '入金金額', '預入額', 'credit', 'deposit', 'deposits'],
    direction: ['收/支', '收支', '收/支/其他', '入出金区分', '取引区分', '入出区分', '借贷', '借/贷', 'type', 'debit/credit', 'cr/dr', 'transaction type'],
    currency: ['币种', '币种代码', '通貨', 'currency'],
    method: ['收/付款方式', '支付方式', '支払方法', '支払い方法', 'payment method', 'account'],
    status: ['交易状态', '当前状态', 'status'],
    hint: ['交易分类', 'category'],
    balance: ['余额', '账户余额', '可用余额', '残高', '差引残高', 'balance', 'running balance']
};
/** Order numbers of Alipay and WeChat: the wallet's own, then the shop's. */
const ORDER = ['交易订单号', '交易号', '交易单号'];
const SHOP_ORDER = ['商家订单号', '商户订单号', '商户单号'];
type Column = keyof typeof COLUMNS;

const clean = (cell: string) => cell.replace(/\s+/g, '').toLowerCase();

/** Index of each known column in a header row; -1 when absent. */
export function mapColumns(header: string[]): Record<Column, number> {
    const cells = header.map(clean);
    const map = {} as Record<Column, number>;
    for (const key of Object.keys(COLUMNS) as Column[]) {
        const names = COLUMNS[key].map(clean);
        map[key] = cells.findIndex(cell => names.includes(cell));
    }
    // A label column (取引区分, Transaction Type) beside separate withdrawal and deposit columns adds nothing: the columns say it.
    if (map.direction !== -1 && map.debit !== -1 && (map.amount === -1 || map.credit !== -1)) map.direction = -1;
    // "支出" and "收入" are amount columns in bank files but values of 收/支 in Alipay and WeChat.
    if (map.direction !== -1) { map.debit = -1; map.credit = -1; }
    return map;
}

/** The header is the first row with a date column and some amount column; Alipay and WeChat put a preamble above it. */
function findHeader(rows: string[][]): number {
    return rows.findIndex(row => {
        const map = mapColumns(row);
        return map.date !== -1 && (map.amount !== -1 || map.debit !== -1);
    });
}

/** `2026/11/03 12:30:11`, `2026-11-3`, `2026年11月3日`, `20261103`, `26/11/03` → `2026-11-03`; otherwise ''. */
export function normalizeDate(text: string): string {
    const t = text.trim();
    let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})(?:\D|$)/.exec(t);
    if (!m) {
        const short = /^(\d{2})[/.](\d{1,2})[/.](\d{1,2})(?:\D|$)/.exec(t);
        if (short) m = ['', `20${short[1]}`, short[2], short[3]] as unknown as RegExpExecArray;
    }
    if (!m) return '';
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(y, mo - 1, d);
    if (date.getMonth() !== mo - 1 || date.getDate() !== d) return '';
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** `¥1,234.50`, `-1,500`, `(35.00)`, `１２００円` → number; '' or text → null. */
export function parseAmount(text: string): number | null {
    let t = text.normalize('NFKC').trim();
    if (!t || t === '-' || t === '/') return null;
    const negative = /^\(.*\)$/.test(t) || /^[-−▲△]/.test(t);
    // A comma with one or two digits after it, last in the number, is a decimal comma ("12,50", "1.234,56");
    // otherwise commas group thousands ("1,540").
    const digits = t.replace(/[^\d.,]/g, '');
    if (/,\d{1,2}$/.test(digits)) t = digits.replace(/\./g, '').replace(',', '.');
    t = t.replace(/[^\d.]/g, '');
    if (!t || !/\d/.test(t)) return null;
    const value = Number(t);
    if (!Number.isFinite(value)) return null;
    return negative ? -value : value;
}

function sourceOf(header: string[], map: Record<Column, number>): Statement['source'] {
    const cells = header.map(clean);
    if (cells.includes('交易分类') || cells.includes('收/付款方式')) return 'alipay';
    if (cells.includes('金额(元)') || cells.includes('当前状态')) return 'wechat';
    if (map.debit !== -1 && map.credit !== -1) return 'bank';
    // A card statement names when and where a charge was made (利用日, 利用店名, 利用金額); 利用者 alone is just the account holder.
    if (cells.some(cell => /利用(日|店|先|金額|額|明細)/.test(cell))) return 'card';
    return 'generic';
}

/** A direction cell that says money went out, or came in. Alipay's 不计收支 says neither: a transfer. */
const OUT = /支出|expense|^debit$|^dr$|出金|支払|引出|振込出金/i;
const IN = /收入|income|^credit$|^cr$|入金|預入|振込入金/i;
/** A type value that names a move between your own accounts. */
// The whole value, so "Transfer fee" (a charge) is not one.
const TRANSFER_WORD = /^\s*(?:(?:internal|own|account)\s+)?transfers?\s*$|^\s*(?:振替|转账|轉帳)\s*$/i;
/** A type value that is only a direction, nothing else: the only kind that may say which sign a signed file uses. */
const PLAIN_DIRECTION = /^\s*(?:debit|dr|credit|cr|出金|入金|支出|收入|支払|入出金)\s*$/i;
/** Neither in nor out: Alipay's 不计收支. */
const NEITHER = /不计收支|不計收支/;

/** Within a cent: statement amounts and balances are written to two places. */
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * Which way a single signed amount column runs, from what the file shows rather than from a count. Mature importers do
 * not guess here: Actual Budget has a "Flip amount" switch, beancount's csvbase an `Amount(negate=True)` column, the
 * Firefly III importer an "amount negated" role or a separate debit/credit indicator column. A card statement (利用金額) lists
 * charges; where a file has a running balance the sign can be read off it; then the side refunds and pay are on; only
 * then negatives as spending, as 0.10.1 did, which the review can flip.
 */
export function signOf(amounts: (number | null)[], balances: (number | null)[], texts: string[], card: boolean, dates: string[] = []): { spendingIsNegative: boolean, from: NonNullable<Statement['signFrom']> } | null {
    const nonzero = amounts.filter((a): a is number => a !== null && a !== 0);
    // The dates say which way the file runs; only when they do not (all one day) are both readings counted.
    const known = dates.filter(Boolean);
    const first = known[0] ?? '', last = known[known.length - 1] ?? '';
    const oldestFirst = first < last, newestFirst = first > last;
    // The balance after each row: positive amounts that raise it are money in, so spending is negative.
    let inflow = 0, outflow = 0;
    for (let i = 1; i < amounts.length; i++) {
        const [b0, b1, a0, a1] = [balances[i - 1], balances[i], amounts[i - 1], amounts[i]];
        if (b0 == null || b1 == null) continue;
        // Oldest first: this row moved the balance from the last one. Newest first: the last row moved it from this one.
        if (!newestFirst && a1 != null && a1 !== 0) { if (same(b1 - b0, a1)) inflow++; else if (same(b1 - b0, -a1)) outflow++; }
        if (!oldestFirst && a0 != null && a0 !== 0) { if (same(b0 - b1, a0)) inflow++; else if (same(b0 - b1, -a0)) outflow++; }
    }
    // 利用金額 on a card statement is what was charged; its negatives are refunds. Checked before the balance, which on
    // a card is the amount owed and rises with spending.
    if (card) return { spendingIsNegative: false, from: 'card' };
    if (inflow !== outflow && Math.max(inflow, outflow) >= 2) return { spendingIsNegative: inflow > outflow, from: 'balance' };
    // No balance to go by and no negatives: a list of charges, the plain reading.
    if (!nonzero.some(a => a < 0)) return null;
    // Refunds and pay sit on the side money comes in on.
    const inSigns = amounts.map((a, i) => (a && MONEY_IN.test(texts[i] ?? '') ? Math.sign(a) : 0)).filter(Boolean);
    const up = inSigns.filter(x => x > 0).length, down = inSigns.filter(x => x < 0).length;
    if (up !== down) return { spendingIsNegative: up > down, from: 'words' };
    // Nothing else to go on: negatives are spending, as 0.10.1 read every such file. A count would be right for a card
    // export with a few unmarked refunds but wrong for a bank file with more deposits than withdrawals, which 0.10.1 read
    // correctly; the review's Flip covers the card.
    return { spendingIsNegative: true, from: 'negatives' };
}

/** Words of money coming in: a refund, pay, interest. */
// Interest is left out: "LOAN INTEREST" is paid, not received.
const MONEY_IN = /退款|返金|返品|(?<![a-z])refund(?:ed|s)?(?![a-z])|給料|給与|賞与|工资|薪资|薪水|salary|payroll|paycheck/i;

/** A bank's own type for money going out: "Payroll service fee" bought as a Purchase is not pay. */
const SPENDING_TYPE = /purchase|payment|fee|charge|withdrawal|debit/i;

/** For expense and income rows, whether the balance moved with the amount's sign (true), against it (false) or unclear. */
function balanceByType(rows: { type: string; amount: number | null; balance: number | null; date: string }[]): Partial<Record<string, boolean>> {
    const dates = rows.map(row => row.date).filter(Boolean);
    const first = dates[0] ?? '', last = dates[dates.length - 1] ?? '';
    const votes = new Map<string, Set<boolean>>();
    if (first !== last) for (const [i, row] of rows.entries()) {
        const before = rows[first < last ? i - 1 : i + 1]?.balance;
        if (before == null || row.balance === null || !row.amount || !row.type) continue;
        const move = row.balance - before;
        if (same(move, row.amount) || same(move, -row.amount)) votes.set(row.type, (votes.get(row.type) ?? new Set()).add(same(move, row.amount)));
    }
    return Object.fromEntries([...votes].filter(([, seen]) => seen.size === 1).map(([type, seen]) => [type, seen.has(true)]));
}

/** Type values that are money paid in, for a file where no amount has a minus to go by. */
const PAID_IN_TYPE = /^(?:(?:direct|payroll|mobile|cash|atm|check|cheque|wire|ach)\s+)?(?:deposit|credit)$|^(?:payroll|salary)$/i;
/** Charges that only mention pay: "Payroll service fee", 工资卡手续费. */
const PAY_CHARGE = /(?<![a-z])(?:fees?|charges?|services?)(?![a-z])|手续费|手数料|服务费|扣款|还款|工资卡/i;

const SKIP_STATUS = /关闭|失败|取消|撤销|closed|failed|cancel/i;
const REFUND = /退款|返金|返品|(?<![a-z])refund(?:ed|s)?(?![a-z])/i;

export function readStatement(text: string, defaultCurrency: string, defaultMethod = '', options: ReadOptions = {}): Statement {
    const rows = parseCsv(text);
    const headerIndex = findHeader(rows);
    const empty: Statement = { rows: [], income: 0, incomeRows: [], skipped: 0, source: 'generic' };
    if (headerIndex === -1) return empty;
    const header = rows[headerIndex] ?? [];
    const map = mapColumns(header);
    const source = sourceOf(header, map);
    // Japanese banks and cards write in yen without a currency column.
    // 金額 alone is also Traditional Chinese, so it does not count; 残高 and 取引 are Japanese only.
    const japanese = header.some(name => /[ぁ-んァ-ヶ]|利用|円|残高|取引/.test(name));
    const cell = (row: string[], key: Column) => (map[key] === -1 ? '' : row[map[key]] ?? '');
    const body = rows.slice(headerIndex + 1).filter(row => row.length > 1 && !/^[-—=]+$/.test(row[0] ?? ''));

    // A direction cell that says neither way (Card payment, ATM, 振込) leaves the row to its sign, as 0.10.1 read files
    // with such a column. Alipay and WeChat mark moves between your own accounts that way: those stay transfers.
    const wallet = source === 'alipay' || source === 'wechat';
    // With both layouts in one file, only rows with two blank cells use Type and Amount.
    const names = header.map(clean);
    const typeIndex = names.findIndex(name => COLUMNS.direction.map(clean).includes(name));
    const mixed = source === 'bank' && /^(?:transaction)?type$/.test(names[typeIndex] ?? '')
        && names[map.amount] === 'amount' && names[map.debit] === 'debit' && names[map.credit] === 'credit';
    if (mixed) map.direction = typeIndex;
    const useAmount = (row: string[]) => map.debit === -1 || (mixed && !cell(row, 'debit') && !cell(row, 'credit'));
    const amountRows = map.debit === -1 ? body : body.filter(useAmount);
    // Under a Type column, a value that names a transfer is one; any other value (Purchase, Direct deposit) follows
    // its sign, as 0.11.0 read it. Alipay's and WeChat's own columns keep "neither way is a transfer".
    // A row with no readable date, or closed or cancelled, is dropped later, so it has no say here.
    const live = (row: string[]) => !SKIP_STATUS.test(cell(row, 'status')) && !!normalizeDate(cell(row, 'date'));
    const generic = (source === 'generic' || mixed) && names[map.amount] === 'amount';
    const statusRefund = (row: string[]) => generic && /^refund(?:ed|s)?$/i.test(cell(row, 'status'));
    const explicit = (row: string[]) => generic && /^(?:income|expense)$/i.test(cell(row, 'direction'));
    // Transfers count here too: a file that writes a transfer out as negative writes money out as negative.
    const anyNegative = amountRows.filter(live).some(row => (parseAmount(cell(row, 'amount')) ?? 0) < 0);
    const bySign = (row: string[]) => {
        const dir = cell(row, 'direction');
        if (wallet || NEITHER.test(dir)) return false;
        // A file with negative amounts writes its direction in the sign, as 0.10.1 read it: a type such as
        // "ATM Deposit", 一括支払 or ATM入金 never turns a row around or drops a refund's sign.
        if (anyNegative && map.amount !== -1) return !TRANSFER_WORD.test(dir);
        if (IN.test(dir) || OUT.test(dir)) return false;
        // A transfer between your own accounts never goes to the AI or the ledger as spending, whatever the column is called.
        return !TRANSFER_WORD.test(dir);
    };
    // One signed amount column: spending written as negative (bank style) or as positive (card style, negatives are
    // refunds). A card export with one refund must not turn every charge into income, nor a bank file with more
    // deposits than withdrawals turn every deposit into spending. See signOf. Closed or cancelled rows are dropped
    // later, so they do not get a say here.
    const signedRows = map.amount === -1 ? [] : (map.direction === -1 ? amountRows : amountRows.filter(bySign)).filter(live);
    // Only unmarked amounts vote on the usual sign for each type. A tie leaves the type unchanged.
    const typeSigns = new Map<string, number>();
    if (generic && !japanese && /^(?:transaction)?type$/.test(names[map.direction] ?? '')) {
        for (const row of signedRows) {
            if (!explicit(row) || statusRefund(row) || REFUND.test(`${cell(row, 'counterparty')} ${cell(row, 'item')}`)) continue;
            const type = cell(row, 'direction').toLowerCase();
            const value = parseAmount(cell(row, 'amount'));
            if (value) typeSigns.set(type, (typeSigns.get(type) ?? 0) + Math.sign(value));
        }
    }
    // Only an unambiguous debit or credit can establish how this file signs Amount.
    const columnSigns = new Set<boolean>();
    if (mixed && signedRows.length) {
        for (const row of body) {
            if (useAmount(row) || !live(row)) continue;
            const value = parseAmount(cell(row, 'amount'));
            const debit = parseAmount(cell(row, 'debit'));
            const credit = parseAmount(cell(row, 'credit'));
            if (!value || !!debit === !!credit) continue;
            columnSigns.add(debit ? value < 0 : value > 0);
            if (columnSigns.size > 1) break;
        }
    }
    const fromColumns = columnSigns.size === 1 ? { spendingIsNegative: columnSigns.has(true), from: 'labels' as const } : null;
    const signed = mixed
        ? !fromColumns && signedRows.some(row => !explicit(row) && !statusRefund(row) && !!parseAmount(cell(row, 'amount')))
        : map.amount !== -1 && map.debit === -1 && (map.direction === -1 || body.some(row => bySign(row) && !explicit(row)));
    // Rows whose type does say which way show how the file writes spending; in a file with negative amounts only a
    // type that is a plain direction (Debit, Credit, 出金, 入金) counts, not "ATM Deposit" or 一括支払.
    const labelled = map.direction === -1 ? [] : amountRows.filter(row => live(row) && (anyNegative ? PLAIN_DIRECTION.test(cell(row, 'direction')) : !bySign(row))).flatMap(row => {
        const value = parseAmount(cell(row, 'amount'));
        if (!value) return [];
        const dir = cell(row, 'direction');
        // Income written positive tells nothing when no amount is negative: such a file writes everything positive.
        if (IN.test(dir) && value > 0 && !anyNegative) return [];
        return OUT.test(dir) ? [value < 0] : IN.test(dir) ? [value > 0] : [];
    });
    const fromLabels = labelled.length && labelled.every(x => x === labelled[0]) ? { spendingIsNegative: labelled[0]!, from: 'labels' as const } : null;
    const sign = !signed && !mixed ? null : fromColumns ?? fromLabels ?? signOf(
        signedRows.map(row => parseAmount(cell(row, 'amount'))),
        signedRows.map(row => parseAmount(cell(row, 'balance'))),
        signedRows.map(row => statusRefund(row) ? 'refund' : `${cell(row, 'counterparty')} ${cell(row, 'item')}`),
        source === 'card',
        signedRows.map(row => normalizeDate(cell(row, 'date')) ?? '')
    );
    // A matching debit or credit outweighs a count of reversals. So does the balance, but only for the type whose own
    // rows moved it: a file can write spending without a minus while its income reversals carry one.
    const followsAmount = fromColumns ? { expense: fromColumns.spendingIsNegative, income: fromColumns.spendingIsNegative }
        : typeSigns.size && map.balance !== -1 ? balanceByType(signedRows.map(row => ({
            type: explicit(row) && !statusRefund(row) ? cell(row, 'direction').toLowerCase() : '',
            amount: parseAmount(cell(row, 'amount')), balance: parseAmount(cell(row, 'balance')), date: normalizeDate(cell(row, 'date')) ?? ''
        }))) : {};
    if (typeSigns.has('expense') && followsAmount.expense !== undefined) typeSigns.set('expense', followsAmount.expense ? -1 : 1);
    if (typeSigns.has('income') && followsAmount.income !== undefined) typeSigns.set('income', followsAmount.income ? 1 : -1);
    // A few labelled rows say nothing sure about the others in a mixed file, so those stay on the device.
    const uncertain = mixed && !fromColumns && sign?.from !== 'balance';
    const flip = signed && !!options.flip;
    const spendingIsNegative = (sign?.spendingIsNegative ?? false) !== flip;

    // Purchases closed by a full refund are dropped, so their refund is dropped with them. A refund carries the shop's
    // order number, or the purchase's own number with a suffix ("2026…88_1").
    const cellOf = (row: string[], column: string[]) => {
        const value = row[names.findIndex(name => column.includes(name))] ?? '';
        return /[\p{L}\p{N}]/u.test(value) ? value : '';
    };
    const closed = wallet ? body.filter(row => OUT.test(cell(row, 'direction')) && SKIP_STATUS.test(cell(row, 'status'))) : [];
    const refundOfClosed = (row: string[]) => closed.some(sale => {
        const [order, shop, saleOrder, saleShop] = [cellOf(row, ORDER), cellOf(row, SHOP_ORDER), cellOf(sale, ORDER), cellOf(sale, SHOP_ORDER)];
        // Without any number to go by, the same shop and the whole amount are what a full refund shows.
        if (!order && !shop) return cell(row, 'counterparty') === cell(sale, 'counterparty') && Math.abs(parseAmount(cell(row, 'amount')) ?? 0) === Math.abs(parseAmount(cell(sale, 'amount')) ?? 0);
        return (!!shop && shop === saleShop) || (!!saleOrder && order.startsWith(saleOrder) && /^(?:[_*-]|$)/.test(order.slice(saleOrder.length)));
    });
    const refundInColumns = (row: string[]) => REFUND.test(`${cell(row, 'status')} ${row[typeIndex] ?? ''} ${cell(row, 'counterparty')} ${cell(row, 'item')}`);
    // Which sign a Debit or Credit column normally has; the other one takes an entry back. Refunds have no say.
    const usualSign = (key: 'debit' | 'credit') => body.filter(row => live(row) && !refundInColumns(row)).reduce((sum, row) => sum + Math.sign(parseAmount(cell(row, key)) ?? 0), 0) < 0 ? -1 : 1;
    const [debitSign, creditSign] = [usualSign('debit'), usualSign('credit')];

    const out: Statement = { rows: [], income: 0, incomeRows: [], skipped: 0, source };
    if (signed) out.signed = true;
    if (signed && sign) out.signFrom = sign.from;
    if (flip) out.flipped = true;
    for (const [sourceIndex, row] of body.entries()) {
        const date = normalizeDate(cell(row, 'date'));
        if (!date || SKIP_STATUS.test(cell(row, 'status'))) { out.skipped++; continue; }
        let amount: number | null;
        let transfer = false;
        let income = false;
        let localOnly = false;
        if (useAmount(row) && map.direction !== -1 && !bySign(row)) {
            const value = parseAmount(cell(row, 'amount'));
            const dir = cell(row, 'direction');
            if (value === null) { out.skipped++; continue; }
            transfer = TRANSFER_WORD.test(dir);
            const back = REFUND.test(`${cell(row, 'status')} ${cell(row, 'item')} ${cell(row, 'hint')}`);
            if (wallet && back && !OUT.test(dir) && refundOfClosed(row)) { out.skipped++; continue; }
            if (statusRefund(row)) amount = -Math.abs(value);
            else if (IN.test(dir)) {
                // A refund shows up as income with the word in the status, item or category; anything else is income.
                if (back) amount = -Math.abs(value);
                else { amount = Math.abs(value); income = true; }
            } else if (wallet && back && NEITHER.test(dir)) {
                // Alipay marks refunds of a purchase as neither way too.
                amount = -Math.abs(value);
            } else {
                amount = Math.abs(value);
                // WeChat and Alipay mark moves between your own accounts as neither income nor spending.
                transfer = !OUT.test(dir);
            }
        } else if (!useAmount(row)) {
            const debit = parseAmount(cell(row, 'debit'));
            const credit = parseAmount(cell(row, 'credit'));
            if (typeIndex !== -1 && TRANSFER_WORD.test(row[typeIndex] ?? '')) transfer = true;
            const back = !transfer && refundInColumns(row);
            if (debit) amount = Math.sign(debit) !== debitSign || (back && debit < 0) ? -Math.abs(debit) : Math.abs(debit);
            else if (credit) {
                amount = Math.sign(credit) === creditSign ? Math.abs(credit) : -Math.abs(credit);
                // Money back for a purchase comes off spending; anything else paid in is income.
                if (back) amount = -amount;
                else income = true;
            }
            else { out.skipped++; continue; }
        } else {
            const value = parseAmount(cell(row, 'amount'));
            if (value === null) { out.skipped++; continue; }
            const text = `${cell(row, 'counterparty')} ${cell(row, 'item')}`;
            const refund = REFUND.test(text);
            const type = cell(row, 'direction').toLowerCase();
            localOnly = uncertain && !explicit(row) && !statusRefund(row) && !refund && !PLAIN_DIRECTION.test(type);
            if (value * (typeSigns.get(type) ?? 0) < 0) {
                income = type === 'income';
                amount = -Math.abs(value);
            } else if (statusRefund(row)) amount = -Math.abs(value);
            else if (explicit(row)) {
                income = !refund && IN.test(cell(row, 'direction'));
                amount = refund ? -Math.abs(value) : Math.abs(value);
            } else if (localOnly && (/^direct\s+deposit$/.test(type) || MONEY_IN.test(text) && !SPENDING_TYPE.test(type))) {
                income = true;
                amount = Math.abs(value);
            } else if (!mixed && !sign && value > 0 && !refund && (PAID_IN_TYPE.test(type) || (MONEY_IN.test(text) && !SPENDING_TYPE.test(type) && !PAY_CHARGE.test(text)))) {
                // No minus and no balance in the whole file: pay and deposits are told by their words.
                income = !flip;
                amount = value;
            } else if (spendingIsNegative) {
                if (value > 0 && !refund) { amount = value; income = true; }
                else amount = -value;
            } else amount = value;
        }
        if (!amount) { out.skipped++; continue; }
        if (income) out.income++;
        const description = [cell(row, 'counterparty'), cell(row, 'item')].filter(part => part && part !== '/').join(' · ');
        const currency = cell(row, 'currency').toUpperCase();
        (income ? out.incomeRows : out.rows).push({
            ...(signed ? { sourceIndex } : {}),
            ...(localOnly ? { localOnly } : {}),
            date,
            description: description || cell(row, 'hint') || '—',
            amount: Math.round(amount * 100) / 100,
            currency: /^[A-Z]{3}$/.test(currency) ? currency : source === 'alipay' || source === 'wechat' ? 'CNY' : japanese ? 'JPY' : defaultCurrency,
            // A card statement's 支払方法 is the repayment plan (1回払い), not the card.
            paymentMethod: (source === 'card' ? '' : cell(row, 'method').replace(/^\/$/, '')) || (source === 'alipay' ? '支付宝' : source === 'wechat' ? '微信支付' : defaultMethod),
            hint: transfer ? '转账' : cell(row, 'hint')
        });
    }
    return out;
}
