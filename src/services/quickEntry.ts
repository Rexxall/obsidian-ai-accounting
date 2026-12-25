/**
 * One line in, one entry out: "昨天 便利店午饭 680円 PayPay" becomes a date, an amount and currency, a payment method,
 * a category and a description. Read on this device with plain rules and your own ledger; nothing is sent anywhere.
 */
import { fromHistory, Memory } from './categorize';
import { entryKind } from './ledger';

export interface QuickContext {
    /** Today on this device, YYYY-MM-DD. */
    today: string;
    /** Currency when the line names none. */
    currency: string;
    /** Payment methods already in the ledger, most used first. */
    methods: string[];
    /** Categories already in the ledger. */
    categories: string[];
    memory: Memory;
}

export interface QuickEntry {
    date: string;
    amount: number | null;
    currency: string;
    description: string;
    category: string;
    paymentMethod: string;
    kind: 'expense' | 'refund';
    /** Where the category came from: the same shop in your ledger, a word in the line, or nowhere. */
    categoryFrom: 'history' | 'word' | 'none';
    /** Which parts were written in the line (the rest are defaults). */
    said: { date: boolean; currency: boolean; method: boolean };
}

const CURRENCY_WORDS: [RegExp, string][] = [
    [/^(?:jpy|円|日元|日円|yen)$/i, 'JPY'],
    [/^(?:cny|rmb|元|块|块钱|人民币)$/i, 'CNY'],
    [/^(?:usd|美元|刀|dollars?)$/i, 'USD'],
    [/^(?:eur|欧元|euros?)$/i, 'EUR'],
    [/^(?:hkd|港币|港元)$/i, 'HKD'],
    [/^(?:gbp|英镑|pounds?)$/i, 'GBP'],
    [/^(?:krw|韩元|원)$/i, 'KRW'],
    [/^(?:twd|台币|新台币)$/i, 'TWD']
];
const SYMBOLS: Record<string, string> = { '$': 'USD', 'US$': 'USD', '€': 'EUR', '£': 'GBP', 'HK$': 'HKD', '₩': 'KRW', 'NT$': 'TWD' };

/** Common ways to pay, with the words people type for them; a method already in the ledger wins over these. */
const METHOD_WORDS: [RegExp, string, string][] = [
    // [pattern, Chinese name, English name]
    [/现金|現金|cash/i, '现金', 'Cash'],
    [/支付宝|alipay/i, '支付宝', 'Alipay'],
    [/微信|wechat/i, '微信支付', 'WeChat Pay'],
    [/paypay/i, 'PayPay', 'PayPay'],
    [/suica/i, 'Suica', 'Suica'],
    [/pasmo/i, 'PASMO', 'PASMO'],
    [/icoca/i, 'ICOCA', 'ICOCA'],
    [/apple\s?pay/i, 'Apple Pay', 'Apple Pay'],
    [/waon/i, 'WAON', 'WAON'],
    [/nanaco/i, 'nanaco', 'nanaco'],
    [/信用卡|クレジット(?:カード)?|クレカ|credit\s?card/i, '信用卡', 'Credit card'],
    [/借记卡|银行卡|デビット|debit\s?card/i, '银行卡', 'Debit card']
];

/** Words that point at a category when the shop is new to the ledger. Written as the AI prompt files them. */
const CATEGORY_WORDS: [RegExp, string][] = [
    [/早饭|早餐|朝食|朝ご?飯|breakfast/i, '餐饮美食 / 早餐'],
    [/午饭|午餐|中饭|昼食|昼ご?飯|ランチ|lunch/i, '餐饮美食 / 午餐'],
    [/晚饭|晚餐|夕食|夕飯|晩ご?飯|ディナー|dinner/i, '餐饮美食 / 晚餐'],
    [/咖啡|拿铁|奶茶|饮料|コーヒー|カフェ|ラテ|coffee|latte|cafe|café|tea\b/i, '餐饮美食 / 饮品'],
    [/零食|点心|面包|パン|ベーカリー|おやつ|snack|bakery|croissant|クロワッサン/i, '餐饮美食 / 零食'],
    [/超市|买菜|スーパー|grocer|supermarket/i, '餐饮美食 / 买菜'],
    [/外卖|出前|uber\s?eats|delivery/i, '餐饮美食 / 外卖'],
    [/地铁|公交|电车|巴士|電車|バス|地下鉄|train|bus|metro|subway/i, '交通出行 / 公共交通'],
    [/打车|出租|タクシー|taxi|uber|didi|滴滴/i, '交通出行 / 打车'],
    [/新干线|新幹線|机票|航空|飞机|shinkansen|flight/i, '交通出行 / 长途交通'],
    [/书|書店|本屋|文庫|book/i, '休闲娱乐 / 书籍'],
    [/电影|映画|movie|cinema/i, '休闲娱乐 / 电影'],
    [/药|薬|ドラッグ|医院|病院|clinic|pharmacy|drug/i, '医疗保健 / 药品'],
    [/房租|家賃|rent\b/i, '居家生活 / 房租'],
    [/电费|水费|燃气|電気|ガス|水道|utilit/i, '居家生活 / 水电燃气'],
    [/话费|流量|携帯|スマホ代|phone\s?bill|mobile/i, '居家生活 / 通讯'],
    [/衣服|鞋|服|ユニクロ|clothes|shoes/i, '购物消费 / 服饰'],
    [/日用|纸巾|洗发|ティッシュ|洗剤|toiletr/i, '购物消费 / 日用品']
];

// "refund" as a word: "nonrefundable" is not one.
// "AMAZON_REFUND" is one too: an underscore separates words here.
const REFUND = /退款|退货|返金|返品|(?<![a-z])refund(?:ed|s)?(?![a-z])/i;
const FILLER = /^(?:花了|花|用了|付了|买了|买|spent|paid|for|on|at|で|に|を|の)$/i;

function pad(n: number): string { return String(n).padStart(2, '0'); }

function addDays(day: string, delta: number): string {
    const [y, m, d] = day.split('-').map(Number);
    const date = new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + delta);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function validDay(y: number, m: number, d: number): string | null {
    const date = new Date(y, m - 1, d);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** A date written without a year that would fall after today means last year (a receipt from December typed in January). */
function withYear(today: string, m: number, d: number): string | null {
    const year = Number(today.slice(0, 4));
    const day = validDay(year, m, d);
    if (day && day > today) return validDay(year - 1, m, d);
    return day;
}

/** A day of the month on its own is the latest such day: this month, or the last month that has it. */
function latestDay(today: string, d: number): string | null {
    let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    for (let back = 0; back < 12; back++) {
        const day = validDay(y, m, d);
        if (day && day <= today) return day;
        m -= 1;
        if (m === 0) { m = 12; y -= 1; }
    }
    return null;
}

function readDate(token: string, today: string): string | null {
    const t = token.toLowerCase();
    if (/^(?:今天|今日|きょう|today)$/.test(t)) return today;
    if (/^(?:昨天|昨日|きのう|yesterday)$/.test(t)) return addDays(today, -1);
    if (/^(?:前天|一昨日|おととい)$/.test(t)) return addDays(today, -2);
    if (/^(?:大前天)$/.test(t)) return addDays(today, -3);
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
    if (m) return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
    m = /^(\d{1,2})[/月](\d{1,2})[日号號]?$/.exec(t);
    if (m) return withYear(today, Number(m[1]), Number(m[2]));
    m = /^(\d{1,2})[日号號]$/.exec(t);
    if (m) return latestDay(today, Number(m[1]));
    return null;
}

function currencyWord(word: string): string | null {
    for (const [pattern, code] of CURRENCY_WORDS) if (pattern.test(word)) return code;
    return null;
}

interface AmountHit { amount: number; currency: string | null }

/** "680円", "¥680", "$4.50", "1,540", "12.5 usd", "3k". Null when the token is not an amount. */
function readAmount(token: string, next: string | undefined, yen: string): { hit: AmountHit; usedNext: boolean } | null {
    const m = /^(US\$|HK\$|NT\$|[$€£₩¥￥])?([0-9][0-9,]*(?:\.[0-9]+)?)(k|千|万)?([^\d.,]*)$/i.exec(token.normalize('NFKC'));
    if (!m) return null;
    const [, symbol, digits, scale, suffix] = m;
    let amount = Number((digits ?? '').replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) return null;
    if (scale === 'k' || scale === 'K' || scale === '千') amount *= 1000;
    if (scale === '万') amount *= 10000;
    let currency: string | null = null;
    if (symbol === '¥' || symbol === '￥') currency = yen;
    else if (symbol) currency = SYMBOLS[symbol.toUpperCase()] ?? null;
    if (suffix) {
        const code = currencyWord(suffix);
        if (!code) return null; // "2個", "7-11": a number inside a word, not an amount
        currency = code;
    }
    if (!currency && next) {
        const code = currencyWord(next);
        if (code) return { hit: { amount, currency: code }, usedNext: true };
    }
    return { hit: { amount, currency }, usedNext: false };
}

/** A category already in the ledger whose own name (either part) appears in the line. */
function fromKnownCategories(text: string, categories: string[]): string | null {
    const lower = text.toLowerCase();
    let best: { category: string; length: number } | null = null;
    for (const category of categories) {
        for (const part of category.split('/').map(p => p.trim()).reverse()) {
            if (part.length >= 2 && lower.includes(part.toLowerCase()) && (!best || part.length > best.length)) best = { category, length: part.length };
        }
    }
    return best?.category ?? null;
}

export function parseQuickEntry(line: string, ctx: QuickContext, english = false): QuickEntry {
    // Split on spaces, and also where an amount touches words ("午饭680円", "PayPay680").
    let unclear = false;
    const tokens = line.normalize('NFKC')
        // A letter right before a number starts a new word, except 月 in "12月5日" (and dates' own - / .).
        // "12,50 EUR": a decimal comma only in a number of its own right before a currency, so "12/5,20 EUR", "12月5,20 EUR"
        // and "PS5,20 EUR" keep their date or name and the amount 20.
        // A lower-case word may touch it ("coffee12,50 EUR"); a model name or a CJK word ("PS5", "买2") keeps its number.
        // A currency symbol before it counts too ("€12,50"), and any currency word after it ("12,50 euros", "12,50 块").
        .replace(/(^|[^\d.,/-])(\d+),(\d{1,2})(?!\d)(?=\s*([^\s\d.,]*))/gu,
            (whole, before: string, int: string, dec: string, after: string, at: number, all: string) => {
                const symbolBefore = /[€£$¥￥₩]/.test(before);
                const currencyAfter = !!after && (!!currencyWord(after) || /^[€£$¥￥円元]/.test(after));
                if (!symbolBefore && !currencyAfter) return whole;
                const free = before === '' || /\s/.test(before) || symbolBefore || (/[a-z]/.test(before) && !/[A-Z]/.test(all.charAt(at - 1)));
                return free ? `${before}${int}.${dec}` : whole;
            })
        // A number of its own with commas that is not clear ("1,280,5", "12,50" without a currency) is asked for, not
        // read from its last digits; it stays out of the words too.
        .replace(/(^|\s)[$€£₩¥￥]?(\d+(?:,\d+)+(?:\.\d+)?)(?![\d.,/-])/g, (whole, before: string, number: string) => {
            if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(number)) return whole;
            unclear = true;
            return before;
        })
        .replace(/(\p{L})((?:US\$|HK\$|NT\$|[$€£₩¥￥])?\d)/gu, (whole, letter: string, num: string, at: number, all: string) =>
            // Keep 月 in "12月5日" and currency prefixes like "us$50", but split "bus$50" at the dollar sign.
            letter === '月' || (num.startsWith('$') && /(?<![a-z])(?:US|HK|NT)$/i.test(all.slice(Math.max(0, at - 2), at + 1))) ? whole : `${letter} ${num}`)
        // A comma inside "1,540" is a thousands separator, anywhere else it separates words.
        .split(/[\s，、。]+|,(?!\d{3}(?!\d))/).filter(Boolean);
    const yen = ctx.currency === 'CNY' ? 'CNY' : 'JPY';
    let date: string | null = null;
    let amount: AmountHit | null = null;
    let method = '';
    const rest: string[] = [];
    const lowerMethods = ctx.methods.map(m => ({ name: m, lower: m.toLowerCase() })).sort((a, b) => b.lower.length - a.lower.length);

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i] ?? '';
        if (!date) {
            const d = readDate(token, ctx.today);
            if (d) { date = d; continue; }
        }
        const a = readAmount(token, tokens[i + 1], yen);
        if (a) {
            // The last amount wins: "2 croissants ¥480" is 480. One with a currency beats one without.
            if (!amount || a.hit.currency || !amount.currency) {
                if (amount) rest.push(String(amount.amount));
                amount = a.hit;
            } else rest.push(token);
            if (a.usedNext) i++;
            continue;
        }
        if (!method) {
            const lower = token.toLowerCase();
            const known = lowerMethods.find(m => m.lower === lower) ?? lowerMethods.find(m => lower.length >= 2 && m.lower.includes(lower) && m.lower.length - lower.length <= 2);
            if (known) { method = known.name; continue; }
            const word = METHOD_WORDS.find(([pattern]) => pattern.test(token) && token.replace(pattern, '').length === 0);
            if (word) {
                // Spell it as the ledger already does ("PayPay卡" when that is what you use), else the common name.
                const [pattern, zh, en] = word;
                method = ctx.methods.find(m => pattern.test(m)) ?? (english ? en : zh);
                continue;
            }
        }
        if (FILLER.test(token)) continue;
        rest.push(token);
    }

    const description = rest.join(' ').trim();
    const refund = REFUND.test(description);
    let category = '';
    let categoryFrom: QuickEntry['categoryFrom'] = 'none';
    const cleaned = description.replace(REFUND, '').trim();
    // One line is spending; a shop once filed as income (pay from that company) does not make lunch there pay.
    const recalled = cleaned ? fromHistory(cleaned, ctx.memory) : null;
    const remembered = recalled && entryKind({ category: recalled }) !== 'income' ? recalled : null;
    if (remembered) { category = remembered; categoryFrom = 'history'; }
    else {
        // Only spending categories by name: a line about lunch at ACME is not pay from "Income / ACME".
        const known = fromKnownCategories(cleaned, ctx.categories.filter(name => entryKind({ category: name }) !== 'income'));
        const word = known ? null : CATEGORY_WORDS.find(([pattern]) => pattern.test(cleaned));
        if (known) { category = known; categoryFrom = 'word'; }
        else if (word) { category = word[1]; categoryFrom = 'word'; }
    }

    return {
        date: date ?? ctx.today,
        amount: amount && (!unclear || amount.currency) ? Math.round(amount.amount * 100) / 100 : null,
        currency: amount?.currency ?? ctx.currency,
        description,
        category,
        paymentMethod: method,
        kind: refund ? 'refund' : 'expense',
        categoryFrom,
        said: { date: !!date, currency: !!amount?.currency, method: !!method }
    };
}

/** Payment methods in the ledger, most used first; blanks and the "uncategorised" filler left out. */
export function knownMethods(rows: { paymentMethod?: string }[]): string[] {
    const counts = new Map<string, number>();
    for (const row of rows) {
        const name = (row.paymentMethod ?? '').trim();
        if (!name || name === '未分类' || name === 'Uncategorized') continue;
        counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}
