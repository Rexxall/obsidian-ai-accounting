/** Dates on this device's calendar. `toISOString` would give the UTC date, a day off for hours each day east or west of UTC. */
export function localDate(d: Date = new Date()): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** First and last day (YYYY-MM-DD, both included) of the Monday-to-Sunday week holding `d`. */
export function weekOf(d: Date = new Date()): { start: string, end: string } {
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    return { start: localDate(start), end: localDate(end) };
}
