/**
 * The month in a few lines: how it compares with the month before, which categories moved most, the largest entries
 * and what the budget leaves. Worked out from the ledger on this device, in the report currency.
 */
import { spent } from './ledger';
import { primaryCategory as primary } from './planning';

interface Row { date: string; description: string; category: string; amount?: number; baseAmount: number }

export interface CategoryChange { category: string; now: number; before: number; delta: number }

export interface MonthReview {
    month: string;
    previous: string;
    total: number;
    /** Spending in the month before, up to the same day when the month on screen is still running. */
    before: number;
    /** Day of the month both totals run to, or null for whole months. */
    upToDay: number | null;
    delta: number;
    /** Change against the month before, in percent; null when there was nothing to compare with. */
    percent: number | null;
    changes: CategoryChange[];
    largest: Row[];
    /** Days left in the month, counting today, when the month is still running. */
    daysLeft: number | null;
}

export function previousMonth(month: string): string {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y ?? 1970, (m ?? 1) - 2, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function daysIn(month: string): number {
    const [y, m] = month.split('-').map(Number);
    return new Date(y ?? 1970, m ?? 1, 0).getDate();
}

export function reviewMonth(month: string, rows: Row[], today: string, top = 3): MonthReview {
    const previous = previousMonth(month);
    const running = today.startsWith(month);
    const day = running ? Number(today.slice(8, 10)) : null;
    // A running month is compared with the same days of the month before, not with all of it.
    const prevCut = day === null ? null : `${previous}-${String(Math.min(day, daysIn(previous))).padStart(2, '0')}`;
    const now = rows.filter(r => r.date.startsWith(month) && (day === null || r.date <= today));
    const prev = rows.filter(r => r.date.startsWith(previous) && (prevCut === null || r.date <= prevCut));

    const byCategory = (list: Row[]) => {
        const out = new Map<string, number>();
        for (const r of list) { const v = spent(r); if (v) out.set(primary(r.category), (out.get(primary(r.category)) ?? 0) + v); }
        return out;
    };
    const a = byCategory(now), b = byCategory(prev);
    const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
    const total = sum(a), before = sum(b);
    const changes = [...new Set([...a.keys(), ...b.keys()])]
        .map(category => ({ category, now: a.get(category) ?? 0, before: b.get(category) ?? 0, delta: (a.get(category) ?? 0) - (b.get(category) ?? 0) }))
        .filter(c => Math.abs(c.delta) >= 0.005)
        .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
        .slice(0, top);
    const largest = now.filter(r => spent(r) > 0).sort((x, y) => spent(y) - spent(x)).slice(0, top);
    const round = (n: number) => Math.round(n * 100) / 100;
    return {
        month, previous,
        total: round(total), before: round(before), upToDay: day,
        delta: round(total - before),
        percent: before > 0 ? Math.round(((total - before) / before) * 100) : null,
        changes: changes.map(c => ({ ...c, now: round(c.now), before: round(c.before), delta: round(c.delta) })),
        largest,
        daysLeft: day === null ? null : daysIn(month) - day + 1
    };
}
