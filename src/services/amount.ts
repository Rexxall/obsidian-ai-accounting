import { tr } from '../i18n';

/** What to show beside an amount that cannot be read for sure. */
export function amountHint(): string {
    return tr('This amount is not clear. Write it like 1280.50.', '这个金额认不准，请写成 1280.50 这样。');
}

const plain = (text: string) => text.normalize('NFKC').trim().replace(/^[−▲△]/, '-');

/**
 * An amount as a person types or pastes it: `1280.5`, `1,280.50`, `12,50`, `1.280,50`. Null when it is empty, not a
 * number, or could be read two ways (`1,280,5`, `1.280`), so the box asks instead of saving a guess.
 */
export function readAmountInput(text: string): number | null {
    const [, sign = '', t = ''] = /^(-?)([\d.,]+)$/.exec(plain(text)) ?? [];
    let digits: string | null = null;
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(t)) digits = null;
    else if (/^(?:\d+\.?\d*|\.\d+)$/.test(t)) digits = t;
    else if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/.test(t)) digits = t.replace(/,/g, '');
    else if (/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+),\d{1,2}$/.test(t)) digits = t.replace(/\./g, '').replace(',', '.');
    if (digits === null) return null;
    const value = Number(digits);
    if (!Number.isFinite(value)) return null;
    return sign && value ? -value : value;
}

/** An exchange rate as typed: a comma counts as a decimal comma unless it could group thousands (`1,234`). */
export function readRateInput(text: string): number | null {
    const t = plain(text);
    if (!/^(?:\d+(?:[.,]\d*)?|\.\d+)$/.test(t) || /^[1-9]\d{0,2},\d{3}$/.test(t)) return null;
    const value = Number(t.replace(',', '.'));
    return value > 0 && Number.isFinite(value) ? value : null;
}
