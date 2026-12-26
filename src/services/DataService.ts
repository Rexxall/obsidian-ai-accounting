import { tableCells, recordId, renderTransaction, locateTransaction, validateTransaction, newRecordId, encodeCell, spent, earned, entryKind, splitDescription, renamedCategory, looksLikeLedger } from "./ledger";
import { App, TFile, TFolder, Notice } from 'obsidian';
import { tr } from '../i18n';
import { AccountingSettings } from '../settings';
import { defaultLedgerNames, monthOf, monthPath } from './ledgerFiles';
import { withCssClass } from './noteClass';
import { ledgerCurrency, rowCurrency } from './ledgerCurrency';
import type { FXService } from './FXService';

export interface TransactionRecord {
    id?: string;
    sourceRow?: string;
    sourceLine?: number;
    /** How many lines of the file were exactly this row when it was read; tells rows without an ID apart from a deleted twin. */
    sourceCopies?: number;
    sourcePath?: string;
    date: string;
    description: string;
    category: string;
    amount: number;
    currency: string;
    rate: number;
    baseAmount: number;
    /** Set when the row is in this other currency and there is no rate for its day: it is listed but counts as 0. */
    noRate?: string;
    paymentMethod?: string;
    userId?: string;
}

export interface MonthlyStats {
    month: string;
    /** Spending in the report currency. */
    total: number;
    /** Income in the report currency; not part of `total` or any breakdown below. */
    income: number;
    categories: Record<string, number>;
    secondaryCategories: Record<string, Record<string, number>>;
    dailyStats: Record<string, number>;
    paymentMethods: Record<string, number>;
    transactions: TransactionRecord[];
    userId?: string;
}

export class DataService {
    private fileCache: Map<string, { mtime: number, currency: string, data: MonthlyStats }> = new Map();

    constructor(private app: App, private settings: AccountingSettings, private fx?: FXService) { }

    /** The currency the ledger of a member's month is kept in: the report currency for a month not started yet. */
    async currencyOfMonth(yearMonth: string, userId?: string): Promise<string> {
        const folder = this.settings.users.find(u => u.id === userId)?.folder ?? this.settings.financeFolderPath;
        const file = this.app.vault.getAbstractFileByPath(await this.ledgerPathToWrite(folder, yearMonth));
        return file instanceof TFile ? ledgerCurrency(await this.app.vault.read(file), this.settings.baseCurrency) : this.settings.baseCurrency;
    }

    /** Restates the rows of a ledger kept in `ledger` in another currency, each at its own day's rate. */
    private async restate(records: TransactionRecord[], ledger: string, target: string) {
        const other = records.flatMap(record => {
            const from = rowCurrency(record, ledger);
            return from === target ? [] : [{ record, from }];
        });
        const rates = new Map<string, number | null>();
        for (const { record, from } of other) if (record.currency !== target) rates.set(`${from ?? record.currency}|${record.date}`, null);
        await Promise.all([...rates.keys()].map(async key => {
            const [from = '', date = ''] = key.split('|');
            rates.set(key, await this.fx?.rateForReading(from, target, date) ?? null);
        }));
        for (const { record, from } of other) {
            if (record.currency === target) { record.rate = 1; record.baseAmount = record.amount; continue; }
            const source = from ?? record.currency;
            const rate = rates.get(`${source}|${record.date}`) ?? null;
            if (rate === null) { record.noRate = source; record.baseAmount = 0; continue; }
            record.baseAmount = (from ? record.baseAmount : record.amount) * rate;
            record.rate = from ? record.rate * rate : rate;
        }
    }

    /** A row's rate and amount in the currency of the ledger it is written to. */
    private async inLedger(record: TransactionRecord, ledger: string): Promise<TransactionRecord> {
        if (ledger === this.settings.baseCurrency) return record;
        const rate = record.currency === ledger ? 1 : await this.fx?.getExchangeRate(record.currency, ledger, record.date);
        if (!rate) throw new Error(tr('No exchange rate available, possibly because you are offline.', '取不到汇率，可能没联网。'));
        return { ...record, rate, baseAmount: record.amount * rate };
    }

    /** An edited row for its ledger: with the same day and currency it keeps the rate it was written with. */
    private async editedInLedger(edited: TransactionRecord, old: TransactionRecord, ledger: string): Promise<TransactionRecord> {
        if (ledger === this.settings.baseCurrency && !old.noRate) return edited;
        const cells = tableCells(old.sourceRow ?? '');
        const [rate, baseAmount] = [parseFloat(cells[5] || '1'), parseFloat((cells[6] || '').replace(/,/g, ''))];
        if (edited.date !== old.date || edited.currency !== old.currency || !Number.isFinite(rate) || !Number.isFinite(baseAmount)) return this.inLedger(edited, ledger);
        return { ...edited, rate, baseAmount: edited.amount === old.amount ? baseAmount : edited.amount * rate };
    }

    private get ledgerPrefix(): string {
        return (this.settings.ledgerNames ?? defaultLedgerNames(false)).ledger;
    }

    /** The month a ledger file covers, or null when the file is not a monthly ledger. */
    ledgerMonth(file: TFile): string | null {
        return file.extension === 'md' ? monthOf(file.basename, this.ledgerPrefix) : null;
    }

    /** The ledger of a month in a folder: the existing file (new or old name) or the path to create. */
    ledgerPath(folderPath: string, yearMonth: string): string {
        return monthPath(folderPath, yearMonth, this.ledgerPrefix, path => this.app.vault.getAbstractFileByPath(path) instanceof TFile);
    }

    /** False for an ordinary monthly note that has the bare "2026-01" name of an old ledger. */
    async isLedger(file: TFile): Promise<boolean> {
        return monthOf(file.basename, '') === null || looksLikeLedger(await this.app.vault.read(file));
    }

    /** {@link ledgerPath}, but a new ledger beside an ordinary monthly note instead of that note. */
    private async ledgerPathToWrite(folderPath: string, yearMonth: string): Promise<string> {
        const path = this.ledgerPath(folderPath, yearMonth);
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile && !(await this.isLedger(file)) ? `${folderPath}/${this.ledgerPrefix}${yearMonth}.md` : path;
    }

    async getAllData(): Promise<MonthlyStats[]> {
        const stats: MonthlyStats[] = [];

        // Identify all folders to scan: default/legacy (financeFolderPath) AND defined users
        // Use a set to avoid duplicates if specific users map to the same folder
        const tasks: { folderPath: string, userId: string }[] = [];

        // 1. Scan configured users
        for (const user of this.settings.users) {
            tasks.push({ folderPath: user.folder, userId: user.id });
        }

        // 2. Scan legacy folder if not covered (optional, but good for safety)
        // If users array is empty, we must fallback to settings.financeFolderPath (handled by default user in DEFAULT_SETTINGS)

        // Two members set to the same folder: its ledgers belong to the first of them and are counted once.
        const scanned = new Set<string>();
        for (const task of tasks) {
            const key = (task.folderPath || '').replace(/\/+$/, '');
            if (scanned.has(key)) continue;
            scanned.add(key);
            const folder = this.app.vault.getAbstractFileByPath(task.folderPath);
            if (!(folder instanceof TFolder)) continue;

            const files = folder.children.filter((f): f is TFile => f instanceof TFile && this.ledgerMonth(f) !== null);
            files.sort((a, b) => (this.ledgerMonth(b) ?? '').localeCompare(this.ledgerMonth(a) ?? ''));

            for (const file of files) {
                const fileStats = await this.parseMonthlyFile(file, task.userId);
                stats.push(fileStats);
            }
        }

        return stats;
    }

    async getYearlyStats(year: string): Promise<MonthlyStats> {
        // NOTE: This aggregates EVERYTHING. Dashboard might want to filter first.
        const allStats = await this.getAllData();
        const yearStats = allStats.filter(s => s.month.startsWith(year));

        const yearly: MonthlyStats = {
            month: `${year} 全年`,
            total: 0,
            income: 0,
            categories: {},
            secondaryCategories: {},
            dailyStats: {},
            paymentMethods: {},
            transactions: []
        };

        for (const m of yearStats) {
            yearly.total += m.total;
            yearly.income += m.income;
            yearly.transactions.push(...m.transactions);

            for (const [cat, val] of Object.entries(m.categories)) {
                yearly.categories[cat] = (yearly.categories[cat] || 0) + val;
            }

            for (const [cat, secondaries] of Object.entries(m.secondaryCategories)) {
                if (!yearly.secondaryCategories[cat]) yearly.secondaryCategories[cat] = {};
                for (const [sec, val] of Object.entries(secondaries)) {
                    yearly.secondaryCategories[cat][sec] = (yearly.secondaryCategories[cat][sec] || 0) + val;
                }
            }

            for (const [date, val] of Object.entries(m.dailyStats)) {
                yearly.dailyStats[date] = (yearly.dailyStats[date] || 0) + val;
            }

            for (const [method, val] of Object.entries(m.paymentMethods)) {
                yearly.paymentMethods[method] = (yearly.paymentMethods[method] || 0) + val;
            }
        }
        return yearly;
    }



    /** A month's rows and totals, in the report currency unless another is asked for. */
    public async parseMonthlyFile(file: TFile, userId: string = 'default', currency: string = this.settings.baseCurrency): Promise<MonthlyStats> {
        // Check cache first
        const cache = this.fileCache.get(file.path);
        if (cache && cache.mtime === file.stat.mtime && cache.currency === currency) {
            // NOTE: If userId changes for a file, cache might be stale regarding userId, but typically folders don't change owners.
            // We can strictly update the cached userId just in case.
            cache.data.userId = userId;
            cache.data.transactions.forEach(t => t.userId = userId);
            return cache.data;
        }

        const mtime = file.stat.mtime;
        const content = await this.app.vault.read(file);
        const month = this.ledgerMonth(file) ?? file.basename;
        const transactions: TransactionRecord[] = [];
        const categories: Record<string, number> = {};
        const secondaryCategories: Record<string, Record<string, number>> = {};
        const dailyStats: Record<string, number> = {};
        const paymentMethods: Record<string, number> = {};
        let total = 0;
        let income = 0;

        // Row format: | Date | Description | Category | Original | Currency | Rate | Base | PaymentMethod |
        const rows = content.split('\n');
        const tableRows = rows.filter(row => row.trim().startsWith('|') && !row.includes('--|--') && !row.includes('| 日期 | 描述'));

        const copies = new Map<string, number>();
        for (const row of rows) copies.set(row, (copies.get(row) ?? 0) + 1);

        for (const [sourceLine, row] of rows.entries()) {
            if (!tableRows.includes(row)) continue;
            const cols = tableCells(row);
            if (cols.length >= 7) {
                const record: TransactionRecord = {
                    id: recordId(row),
                    sourceRow: row,
                    sourceLine,
                    sourceCopies: copies.get(row),
                    sourcePath: file.path,
                    date: cols[0] || '',
                    description: cols[1] || '',
                    category: cols[2] || '',
                    amount: parseFloat((cols[3] || '0').replace(/,/g, '')),
                    currency: cols[4] || '',
                    rate: parseFloat(cols[5] || '1'),
                    baseAmount: parseFloat((cols[6] || '0').replace(/,/g, '')),
                    paymentMethod: cols[7] || '未分类',
                    userId: userId
                };

                if (/^\d{4}-\d{2}-\d{2}$/.test(record.date) && Number.isFinite(record.amount) && Number.isFinite(spent(record))) transactions.push(record);
            }
        }
        await this.restate(transactions, ledgerCurrency(content, currency), currency);

        for (const record of transactions) {
            // Income is listed and totalled on its own; it stays out of spending and its breakdowns.
            if (entryKind(record) === 'income') { income += earned(record); continue; }
            total += spent(record);

            // Group by Date
            dailyStats[record.date] = (dailyStats[record.date] || 0) + spent(record);

            // Group by Primary and Secondary Category
            const parts = record.category.split(/[/>:：]/);
            const primary = (parts[0] || '其他支出').trim() || '其他支出';
            const secondary = (parts[1] || '一般').trim() || '一般';

            categories[primary] = (categories[primary] || 0) + spent(record);

            if (!secondaryCategories[primary]) secondaryCategories[primary] = {};
            secondaryCategories[primary][secondary] = (secondaryCategories[primary][secondary] || 0) + spent(record);

            // Group by Payment Method
            const method = record.paymentMethod || '未分类';
            paymentMethods[method] = (paymentMethods[method] || 0) + spent(record);
        }

        const stats: MonthlyStats = {
            month,
            total,
            income,
            categories,
            secondaryCategories,
            dailyStats,
            paymentMethods,
            transactions,
            userId
        };

        // Not kept while a rate is missing, so a rate entered later counts at once.
        if (!transactions.some(t => t.noRate)) this.fileCache.set(file.path, { mtime, currency, data: stats });

        return stats;
    }

    public async updateMonthlyFileVisuals(file: TFile) {
        let content = await this.app.vault.read(file);
        const originalContent = content;
        this.fileCache.delete(file.path);
        // The report inside a ledger is in the ledger's own currency, like its table.
        const currency = ledgerCurrency(content, this.settings.baseCurrency);
        const stats = await this.parseMonthlyFile(file, undefined, currency);
        this.fileCache.delete(file.path);
        if (await this.app.vault.read(file) !== originalContent) throw new Error(tr('The ledger changed. Refresh before updating the report.', '账本已变化，请刷新后更新报表。'));

        // Define Delimiters
        const startMarker = '%% BEGIN_AI_ANALYSIS %%';
        const endMarker = '%% END_AI_ANALYSIS %%';

        const analysisHeader = '## 📈 支出深度分析 (AI 自动生成)';
        const analysisBody = this.generateAnalysisSection(stats, currency);
        const fullAnalysisBlock = `\n${startMarker}\n${analysisHeader}\n${analysisBody}\n${endMarker}\n`;

        // Check for existing block
        const startIndex = content.indexOf(startMarker);
        const endIndex = content.indexOf(endMarker);

        if (startIndex !== -1 && endIndex !== -1 && endIndex > startIndex) {
            // Replace existing block
            content = content.slice(0, startIndex) + fullAnalysisBlock.trim() + content.slice(endIndex + endMarker.length);
        } else {
            // New block, insert before table or at end
            const tableStart = content.indexOf('\n| 日期 |');
            if (tableStart !== -1) {
                content = content.slice(0, tableStart) + '\n' + fullAnalysisBlock + content.slice(tableStart);
            } else {
                content += '\n' + fullAnalysisBlock;
            }
        }

        // Ensure table header exists
        const tableHeader = `| 日期 | 描述 | 分类 | 原始金额 | 币种 | 汇率 (${currency}) | 本币金额 (${currency}) | 支付方式 |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |`;

        if (!content.includes('| 日期 | 描述 |')) {
            // Find the end of AI analysis block
            const analysisEnd = content.indexOf(endMarker);
            if (analysisEnd !== -1) {
                const insertPos = analysisEnd + endMarker.length;
                content = content.slice(0, insertPos) + '\n\n' + tableHeader + '\n' + content.slice(insertPos);
            }
        }

        await this.app.vault.process(file, current => {
            if (current !== originalContent) throw new Error(tr('The ledger changed. Refresh before updating the report.', '账本已变化，请刷新后更新报表。'));
            return content;
        });
        this.fileCache.delete(file.path);
        await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
            fm.total_expense = Number(stats.total.toFixed(2));
            // Ledgers without income keep their properties as they were.
            if (stats.income !== 0 || 'total_income' in fm) {
                fm.total_income = Number(stats.income.toFixed(2));
                fm.balance = Number((stats.income - stats.total).toFixed(2));
            }
            fm.transaction_count = stats.transactions.length;
            withCssClass(fm, this.settings.noteCssClass);
        });
    }

    private generateAnalysisSection(stats: MonthlyStats, currency: string): string {
        const noRate = stats.transactions.filter(t => t.noRate).length;

        // 1. Summary Callout (Rich version)
        let section = `\n> [!stats] 财务简报\n> - **本月总支出**: \`${stats.total.toFixed(2)} ${currency}\`\n${stats.income !== 0 ? `> - **本月总收入**: \`${stats.income.toFixed(2)} ${currency}\`\n> - **本月结余**: \`${(stats.income - stats.total).toFixed(2)} ${currency}\`\n` : ''}> - **交易总笔数**: \`${stats.transactions.length}\` 笔\n> - **日均支出**: \`${(stats.total / (Object.keys(stats.dailyStats).length || 1)).toFixed(2)} ${currency}\`\n${noRate ? `> - **没有汇率、未计入**: \`${noRate}\` 笔\n` : ''}\n`;

        // 2. Mermaid Pie Chart
        section += `### 🍕 支出分类占比\n\n\`\`\`mermaid\npie title ${stats.month} 支出分布\n`;
        // A pie slice cannot be negative: categories where refunds outweigh spending are listed under the chart instead.
        const netRefunds: [string, number][] = [];
        for (const [cat, val] of Object.entries(stats.categories)) {
            if (val < 0) { netRefunds.push([cat, val]); continue; }
            if (val === 0) continue;
            const cleanCat = cat.replace(/["]/g, '');
            section += `    "${cleanCat}" : ${val.toFixed(2)}\n`;
        }
        section += `\`\`\`\n\n`;
        if (netRefunds.length) section += `> 退款多于支出、未画进饼图：${netRefunds.map(([cat, val]) => `${cat} \`${val.toFixed(2)} ${currency}\``).join('，')}\n\n`;

        // 3. Daily Trend Chart (Line Chart)
        const dailyEntries = Object.entries(stats.dailyStats).sort((a, b) => a[0].localeCompare(b[0]));
        if (dailyEntries.length > 1) {
            section += `### 📈 每日支出趋势\n\n\`\`\`mermaid\nxychart-beta\n    title "${stats.month} 每日支出"\n    x-axis [${dailyEntries.map(([d]) => '"' + (d.split('-')[2] || d) + '"').join(', ')}]\n    y-axis "金额 (${currency})" 0 --> ${Math.ceil(Math.max(...dailyEntries.map(([, v]) => v)) * 1.1)}\n    line [${dailyEntries.map(([, v]) => v.toFixed(2)).join(', ')}]\n\`\`\`\n\n`;
        }

        // 3.5 Payment Method Distribution
        if (Object.values(stats.paymentMethods).some(v => v > 0)) {
            section += `### 💳 支付方式分布\n\n\`\`\`mermaid\npie title ${stats.month} 支付方式占比\n`;
            for (const [method, val] of Object.entries(stats.paymentMethods)) {
                if (val <= 0) continue;
                const cleanMethod = method.replace(/["]/g, '');
                section += `    "${cleanMethod}" : ${val.toFixed(2)}\n`;
            }
            section += `\`\`\`\n\n`;
        }

        // 4. Category Details with progress bars
        section += `### 📑 详细分类统计\n\n`;
        const sortedCats = Object.entries(stats.categories).sort((a, b) => b[1] - a[1]);

        for (const [cat, val] of sortedCats) {
            const percentage = ((val / stats.total) * 100).toFixed(1);
            // Simple visual bar using basic Markdown/HTML
            section += `**${cat}**\n- 金额: \`${val.toFixed(2)} ${currency}\` (${percentage}%)\n`;

            // Secondary categories sub-list
            const secondaries = stats.secondaryCategories[cat];
            if (secondaries) {
                const secList = Object.entries(secondaries)
                    .sort((a, b) => b[1] - a[1])
                    .map(([s, v]) => `\`${s}\`: ${v.toFixed(2)}`)
                    .join(' | ');
                section += `  > [!info] 细分: ${secList}\n`;
            }
            section += `\n`;
        }

        return section;
    }
    public async appendBatchToMonthlyReport(yearMonth: string, transactions: TransactionRecord[], userId?: string,
        afterWrite?: (file: TFile, rows: string[]) => Promise<void>) {
        // Determine folder path
        let folderPath = this.settings.financeFolderPath;
        // Default to current user if not specified? Or strictly follow logic.
        // If userId is provided, look it up.
        if (userId) {
            const user = this.settings.users.find(u => u.id === userId);
            if (user) folderPath = user.folder;
        } else {
            // Fallback to current user if implicit?
            // For now, if undefined, use default path (legacy/global)
        }

        const filePath = await this.ledgerPathToWrite(folderPath, yearMonth);

        let file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) {
            // Ensure folder exists
            if (!this.app.vault.getAbstractFileByPath(folderPath)) {
                await this.app.vault.createFolder(folderPath);
            }

            const initialContent = `---\ntotal_expense: 0\nbase_currency: ${this.settings.baseCurrency}\ntransaction_count: 0\n---\n\n# 📊 ${yearMonth} 财务概览\n\n| 日期 | 描述 | 分类 | 原始金额 | 币种 | 汇率 (${this.settings.baseCurrency}) | 本币金额 (${this.settings.baseCurrency}) | 支付方式 |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
            file = await this.app.vault.create(filePath, initialContent);
        }

        if (file instanceof TFile) {
            const ledger = ledgerCurrency(await this.app.vault.read(file), this.settings.baseCurrency);
            const prepared: TransactionRecord[] = [];
            transactions.forEach(validateTransaction);
            for (const data of transactions) prepared.push({ ...await this.inLedger(data, ledger), id: data.id || newRecordId() });
            const rows: string[] = [];
            await this.app.vault.process(file, current => {
                rows.length = 0;
                const knownIds = new Set(current.split('\n').map(recordId).filter(Boolean));
                for (const data of prepared) {
                    if (knownIds.has(data.id)) continue;
                    if (data.date.slice(0, 7) !== yearMonth) throw new Error(tr('The date does not match the ledger month.', '交易日期与月份不一致。'));
                    rows.push(renderTransaction(data));
                    knownIds.add(data.id);
                }
                return rows.length ? current.trimEnd() + '\n' + rows.join('\n') + '\n' : current;
            });
            this.fileCache.delete(file.path);
            if (afterWrite) await afterWrite(file, rows);
            else await this.refreshReport(file);
        }
    }

    public async appendToDailyNote(date: string, transactions: TransactionRecord[], userId?: string) {
        if (!this.settings.dailyJournalEnabled) return;
        // The daily table lists spending; income stays in the monthly ledger.
        const spending = (transactions || []).filter(t => entryKind(t) !== 'income');
        if (spending.length === 0) return;
        const folderPath = this.settings.dailyJournalFolderPath;
        if (!folderPath) return;

        // Build filename from pattern
        const filename = this.buildDailyFilename(date);
        const filePath = `${folderPath}/${filename.endsWith('.md') ? filename : filename + '.md'}`;

        let file = this.app.vault.getAbstractFileByPath(filePath);
        if (!(file instanceof TFile)) {
            // Ensure folder exists
            if (!this.app.vault.getAbstractFileByPath(folderPath)) {
                await this.app.vault.createFolder(folderPath);
            }
            const initial = `# ${filename.replace(/\.md$/, '')}\n`;
            file = await this.app.vault.create(filePath, initial);
        }

        if (file instanceof TFile) {
            await this.app.vault.process(file, current => {
            let content = current;

            const currency = this.settings.baseCurrency;
            const tableHeaderLines: [string, string] = [
                `| 描述 | 原始金额 | 汇率 (${currency}) | 本币金额 (${currency}) | 支付方式 |`,
                `| :--- | :--- | :--- | :--- | :--- |`
            ];
            const tableHeaderStr = tableHeaderLines.join('\n');

            if (spending.length === 0) return current;

            // 1. Scan the entire file for existing transactions to build a deduplication set
            const existingKeys = new Set<string>();
            const rowScanRe = /^ *\|(.*)\|\s*$/gm;
            let rowMatch: RegExpExecArray | null;
            while ((rowMatch = rowScanRe.exec(content)) !== null) {
                const parts = (rowMatch[1] || '').split('|').map(s => s.trim());
                if (parts.length >= 5 && parts[0] !== '描述' && !(parts[0] || '').includes(':---')) {
                    const desc = (parts[0] || '').toLowerCase();
                    const amt = Number(parts[1] || '0').toFixed(2);
                    const method = (parts.length > 4 ? (parts[4] || '') : (parts[3] || '')).toLowerCase();
                    const key = `${desc}|${amt}|${method}`;
                    existingKeys.add(key);
                } else if (parts.length >= 8 && (parts[0] || '').match(/^\d{4}-\d{2}-\d{2}$/)) {
                    const desc = (parts[1] || '').toLowerCase();
                    const amt = Number(parts[3] || '0').toFixed(2);
                    const method = (parts[7] || '').toLowerCase();
                    const key = `${desc}|${amt}|${method}`;
                    existingKeys.add(key);
                }
            }

            // 2. Filter new transactions and prepare rows
            let newRows = "";
            let addedCount = 0;
            const pendingKeys = new Set<string>();

            for (const data of spending) {
                const desc = String(data.description || '');
                const amt = Number(data.amount).toFixed(2);
                const method = String(data.paymentMethod || '未分类');
                const key = data.id || `${desc.toLowerCase()}|${amt}|${method.toLowerCase()}`;

                if ((data.id ? content.includes(`<!-- aa:${data.id} -->`) : existingKeys.has(key)) || pendingKeys.has(key)) continue;

                const row = `| ${encodeCell(desc)} | ${amt} | ${Number(data.rate).toFixed(6)} | ${Number(data.baseAmount).toFixed(2)} | ${encodeCell(method)} |${data.id ? ` <!-- aa:${data.id} -->` : ""}\n`;
                newRows += row;
                
                pendingKeys.add(key);
                addedCount++;
            }

            if (addedCount === 0 || !newRows) return current;

            // 3. Structured Injection
            const anchorRe = new RegExp("^\\s*##\\s+Daily Expenses\\s*$", "m");
            const anchorMatch = anchorRe.exec(content);

            if (anchorMatch) {
                // "## Daily Expenses" heading exists
                const anchorEnd = anchorMatch.index + anchorMatch[0].length;
                const rest = content.slice(anchorEnd);
                
                // Find next heading or end of file indicating section end
                const nextHeadingMatch = /^\s*##\s+.*$/m.exec(rest);
                const sectionEnd = nextHeadingMatch ? anchorEnd + nextHeadingMatch.index : content.length;

                let before = content.slice(0, anchorEnd);
                let section = content.slice(anchorEnd, sectionEnd);
                let after = content.slice(sectionEnd);

                if (section.includes('| 描述 |') || section.includes('| Description |')) {
                    // Table exists under heading, append rows
                    section = section.trimEnd() + '\n' + newRows;
                } else {
                    // Heading exists but no table, create table
                    section = section.trimEnd() + '\n\n' + tableHeaderStr + '\n' + newRows + '\n';
                }

                content = before + section + after;
            } else {
                // "## Daily Expenses" heading does NOT exist
                // Check if the table header itself exists anywhere
                const headerIdx = content.indexOf(tableHeaderLines[0] || '');
                if (headerIdx !== -1) {
                    // Table header exists but no heading. Just append after the header line (and separator line)
                    const alignLineIdx = content.indexOf(tableHeaderLines[1] || '', headerIdx);
                    if (alignLineIdx !== -1) {
                        const insertPos = alignLineIdx + (tableHeaderLines[1] || '').length;
                        // Insert rows directly after table header
                        content = content.slice(0, insertPos) + '\n' + newRows + content.slice(insertPos);
                    } else {
                        // Malformed header, just append the whole table at the end safely
                        content = content.trimEnd() + `\n\n## Daily Expenses\n\n${tableHeaderStr}\n${newRows}`;
                    }
                } else {
                    // No heading, no table header. Append everything at the end.
                    content = content.trimEnd() + `\n\n## Daily Expenses\n\n${tableHeaderStr}\n${newRows}`;
                }
            }

            return content;
            });
        }
    }



    private buildDailyFilename(date: string): string {
        const [year, month, day] = date.split("-");
        const pattern = this.settings.dailyJournalFilePattern || 'YYYY-MM-DD';
        return pattern
            .replace(/YYYY/g, String(year))
            .replace(/MM/g, String(month))
            .replace(/DD/g, String(day));
    }

    public async splitTransaction(originalTx: TransactionRecord, newTransactions: { userId: string, amount: number }[]) {
        // 1. Locate original file
        // We need to find which file contains this transaction.
        // Since we don't store file path in TransactionRecord store it? Or search.
        // Better: Dashboard passes the file path (via stats?) or we search.
        // Current architecture: record has date. We can deduce YYYY-MM. folder? 
        // If multiple users, we need to know WHOSE transaction it is.
        // DashbaordView knows the 'userId' of the transaction (it's in the record).

        let folderPath = this.settings.financeFolderPath;
        if (originalTx.userId && originalTx.userId !== 'default') {
            const user = this.settings.users.find(u => u.id === originalTx.userId);
            if (user) folderPath = user.folder;
        }

        const yearMonth = originalTx.date.slice(0, 7); // YYYY-MM
        const filePath = this.ledgerPath(folderPath, yearMonth);
        const file = this.app.vault.getAbstractFileByPath(filePath);

        if (!(file instanceof TFile)) {
            console.error('Original file not found for split:', filePath);
            return;
        }

        if (originalTx.noRate) throw new Error(tr('Enter the exchange rate of this entry before splitting it.', '这笔还没有汇率，请先填汇率再分账。'));
        let expected = await this.app.vault.read(file);
        const sourceIndex = locateTransaction(expected.split('\n'), originalTx);

        // 3. Update Original Transaction
        // Calculate new amount for original user
        // Total - Sum(others)
        const totalSplitOut = newTransactions.reduce((acc, curr) => acc + curr.amount, 0);
        if (newTransactions.some(tx => !Number.isFinite(tx.amount) || tx.amount < 0) || totalSplitOut > originalTx.amount) {
            throw new Error(tr('The split amount is not valid or exceeds the transaction.', '分账金额无效或超过原交易金额。'));
        }
        const newOriginalAmount = originalTx.amount - totalSplitOut;

        // We need to re-calculate baseAmount.
        const rate = originalTx.rate;
        const newOriginalBase = newOriginalAmount * rate;

        const splitLine = renderTransaction({
            ...await this.editedInLedger({
                ...originalTx, amount: newOriginalAmount, baseAmount: newOriginalBase,
                description: splitDescription(originalTx.description)
            }, originalTx, ledgerCurrency(expected, this.settings.baseCurrency)),
            id: originalTx.id || newRecordId()
        });

        // Write the original last so a failed split never restores an old copy over a concurrent edit.
        const added: TransactionRecord[] = [];
        try {
            for (const newTx of newTransactions) {
                const userBase = newTx.amount * rate;
                const record: TransactionRecord = {
                    id: newRecordId(),
                    date: originalTx.date,
                    description: splitDescription(originalTx.description),
                    category: originalTx.category,
                    amount: newTx.amount,
                    currency: originalTx.currency,
                    baseAmount: userBase,
                    rate: rate,
                    paymentMethod: originalTx.paymentMethod
                };
                await this.appendBatchToMonthlyReport(yearMonth, [record], newTx.userId, async (target, [sourceRow]) => {
                    if (!sourceRow) throw new Error(tr('The share was not added. Refresh the ledger.', '分账未写入，请刷新账本。'));
                    added.push({ ...record, sourcePath: target.path, sourceRow });
                    // Allow only our own appends in a shared file. Refresh it once, after the original is written.
                    if (target.path === file.path) expected = expected.trimEnd() + '\n' + sourceRow + '\n';
                    else await this.updateMonthlyFileVisuals(target);
                });
            }
            await this.app.vault.process(file, current => {
                if (current !== expected) throw new Error(tr('The entry changed. Refresh before splitting.', '原账目已变化，请刷新后分账。'));
                const rows = current.split('\n');
                rows[sourceIndex] = splitLine;
                return rows.join('\n');
            });
            this.fileCache.delete(file.path);
        } catch (error) {
            await this.takeBack(added);
            throw error;
        }

        // 5. Trigger update for original file to fix charts/stats
        await this.updateMonthlyFileVisuals(file);
    }

    /** Removes the shares a split that failed had already written, and says so when one could not be removed. */
    private async takeBack(added: TransactionRecord[]) {
        for (const record of added) {
            let target: TFile;
            try {
                target = await this.removeTransactionRow(record);
            } catch {
                new Notice(tr(`Split failed. Check ${record.sourcePath} for a remaining share before retrying.`, `分账失败。重试前请核对 ${record.sourcePath} 中是否还留有分账记录。`), 10000);
                continue;
            }
            try {
                await this.updateMonthlyFileVisuals(target);
            } catch {
                new Notice(tr(`The share was removed, but the report for ${target.path} could not be refreshed.`, `分账记录已删除，但 ${target.path} 的报表刷新失败。`), 10000);
            }
        }
    }

    /** One even share per member; all of them are written or none. */
    public async appendSplit(yearMonth: string, share: TransactionRecord, userIds: string[]) {
        const added: TransactionRecord[] = [];
        const files = new Set<TFile>();
        try {
            for (const userId of userIds) {
                const record = { ...share, id: newRecordId() };
                await this.appendBatchToMonthlyReport(yearMonth, [record], userId, async (file, [sourceRow]) => {
                    added.push({ ...record, sourcePath: file.path, sourceRow });
                    files.add(file);
                });
            }
        } catch (error) {
            await this.takeBack(added);
            throw error;
        }
        for (const file of files) await this.refreshReport(file);
    }

    /** Updates a report after its entries were saved: a failure here must not read as if the entries were not. */
    private async refreshReport(file: TFile) {
        try {
            await this.updateMonthlyFileVisuals(file);
        } catch (error) {
            console.error('AI Accounting: could not refresh a report.', error);
            new Notice(tr(`The entry is saved, but the report in ${file.path} could not be refreshed.`, `账目已保存，但 ${file.path} 的报表刷新失败。`), 10000);
        }
    }

    public async updateTransaction(oldTx: TransactionRecord, newTx: TransactionRecord) {
        validateTransaction(newTx);
        if (oldTx.date.slice(0, 7) !== newTx.date.slice(0, 7)) {
            throw new Error(tr('Moving to another month touches two ledgers. Enter it in the new month first, then delete the old row.', '跨月移动需要迁移两份账本。请先在目标月份录入，再核对删除原记录。'));
        }
        const file = this.getLocationFile(oldTx);
        if (!file) throw new Error(tr('Ledger file not found.', '未找到原账本。'));
        const written = await this.editedInLedger(newTx, oldTx, ledgerCurrency(await this.app.vault.read(file), this.settings.baseCurrency));
        await this.app.vault.process(file, current => {
            const lines = current.split('\n');
            const index = locateTransaction(lines, oldTx);
            lines[index] = renderTransaction({ ...written, id: oldTx.id || newRecordId() });
            return lines.join('\n');
        });
        this.fileCache.delete(file.path);
        await this.updateMonthlyFileVisuals(file);
    }

    public async deleteTransaction(targetTx: TransactionRecord) {
        const file = await this.removeTransactionRow(targetTx);
        await this.updateMonthlyFileVisuals(file);
    }

    private async removeTransactionRow(targetTx: TransactionRecord) {
        const file = this.getLocationFile(targetTx);
        if (!file) throw new Error(tr('Ledger file not found.', '未找到原账本。'));
        await this.app.vault.process(file, current => {
            const lines = current.split('\n');
            lines.splice(locateTransaction(lines, targetTx), 1);
            return lines.join('\n');
        });
        this.fileCache.delete(file.path);
        return file;
    }

    public getLocationFile(tx: TransactionRecord): TFile | null {
        if (tx.sourcePath) {
            const source = this.app.vault.getAbstractFileByPath(tx.sourcePath);
            return source instanceof TFile ? source : null;
        }
        let folderPath = this.settings.financeFolderPath;
        if (tx.userId && tx.userId !== 'default') {
            const user = this.settings.users.find(u => u.id === tx.userId);
            if (user) folderPath = user.folder;
        }
        const yearMonth = tx.date.slice(0, 7);
        const filePath = this.ledgerPath(folderPath, yearMonth);
        const file = this.app.vault.getAbstractFileByPath(filePath);
        return (file instanceof TFile) ? file : null;
    }

    private getLineRegex(tx: TransactionRecord): RegExp {
        const escapedDesc = tx.description.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const amountStr = tx.amount.toFixed(2);
        // Loose match on date, desc, amount to identify row
        return new RegExp(`^\\|\\s*${tx.date}\\s*\\|\\s*${escapedDesc}\\s*\\|.*\\|\\s*${amountStr}\\s*\\|`, 'm');
    }

    public async updateCategoryBatch(oldCategory: string, newCategory: string, year?: string) {
        // Find all files that might contain this category
        // If year is provided, filter by year.
        // Use getAllData logic to find files? faster to just scan folders.
        const tasks: { folderPath: string, userId: string }[] = [];
        for (const user of this.settings.users) {
            tasks.push({ folderPath: user.folder, userId: user.id });
        }
        // Legacy/Default
        if (tasks.length === 0 || !tasks.find(t => t.folderPath === this.settings.financeFolderPath)) {
            tasks.push({ folderPath: this.settings.financeFolderPath, userId: 'default' });
        }

        const uniqueFiles = new Set<TFile>();

        // Two members set to the same folder: its ledgers belong to the first of them and are counted once.
        const scanned = new Set<string>();
        for (const task of tasks) {
            const key = (task.folderPath || '').replace(/\/+$/, '');
            if (scanned.has(key)) continue;
            scanned.add(key);
            const folder = this.app.vault.getAbstractFileByPath(task.folderPath);
            if (!(folder instanceof TFolder)) continue;

            const files = folder.children.filter((f): f is TFile => f instanceof TFile && this.ledgerMonth(f) !== null);
            files.forEach(f => {
                if (year && !(this.ledgerMonth(f) ?? '').startsWith(year)) return;
                uniqueFiles.add(f);
            });
        }

        let updateCount = 0;

        for (const file of uniqueFiles) {
            const content = await this.app.vault.read(file);
            let modified = false;

            // The rows the ledger reads, cell by cell; the rest of the line (other cells, the row's ID) stays as it is.
            const newLines = content.split('\n').map(line => {
                const cells = tableCells(line);
                if (cells.length < 7 || !/^\d{4}-\d{2}-\d{2}$/.test(cells[0] ?? '')) return line;
                const renamed = renamedCategory(cells[2] ?? '', oldCategory, newCategory);
                if (renamed === null) return line;
                const raw = line.split(/(?<!\\)\|/);
                raw[3] = ` ${encodeCell(renamed)} `;
                modified = true;
                updateCount++;
                return raw.join('|');
            });

            if (modified) {
                await this.app.vault.process(file, current => {
                    if (current !== content) throw new Error(tr('The ledger changed. Refresh before renaming the category.', '账本已变化，请刷新后重新分类。'));
                    return newLines.join('\n');
                });
                // Invalidate cache
                this.fileCache.delete(file.path);
                // Trigger visual update
                await this.updateMonthlyFileVisuals(file);
            }
        }

        if (updateCount > 0) {
            new Notice(tr(`Renamed "${oldCategory}" to "${newCategory}" in ${updateCount} transactions.`, `已把 ${updateCount} 笔交易的“${oldCategory}”改为“${newCategory}”。`));
        } else {
            new Notice(tr(`No transactions in "${oldCategory}".`, `“${oldCategory}”下没有交易。`));
        }
    }
}
