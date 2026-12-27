import { ItemView, WorkspaceLeaf, Notice, setIcon } from 'obsidian';
import { Chart, registerables } from 'chart.js';
import { RangeSelect } from './RangeSelect';
import { dailySeries, monthlySeries } from './services/rangeCompare';
import { DataService, MonthlyStats, TransactionRecord } from './services/DataService';
import AccountingPlugin from './main';
import { amountHint, readAmountInput } from './services/amount';
import { RenameCategoryModal } from './modals/RenameCategoryModal';
import { EditTransactionModal } from './modals/EditTransactionModal';
import { budgetUsage, parseBudgets } from './services/planning';
import { openDatePicker, openPopover } from './popover';
import { spent, earned, entryKind, incomeCategory, incomeCategories, isSplitEntry, splitDescription, rowChanged } from './services/ledger';

/** Expenses and refunds; income and transfers are listed but not spending. */
const isSpending = (tx: TransactionRecord) => { const kind = entryKind(tx); return kind === 'expense' || kind === 'refund'; };
import { TransactionData } from './services/AIService';
import { isZh, tr } from './i18n';
import { entryDateFor, localDate, weekOf } from './services/dates';
import { QuickContext, QuickEntry, knownMethods, parseQuickEntry } from './services/quickEntry';
import { learn } from './services/categorize';
import { reviewMonth } from './services/review';

type QuickField = 'date' | 'amount' | 'currency' | 'category' | 'method' | 'description';

/** Sample rows carry IDs with this prefix, so they can be removed together. */
const DEMO_PREFIX = 'demo-sample-';

Chart.register(...registerables);


export const VIEW_TYPE_DASHBOARD = 'ai-accounting-dashboard';

enum PanelTab {
    Transactions = 'transactions',
    Charts = 'charts'
}
// 新增：图表视图范围类型
type ChartScope = 'day' | 'month' | 'year';

interface RenderContext {
    rawStats: MonthlyStats | null;
    navRawStats: MonthlyStats | null;
    navLabel: string;
    yyyy: string;
    yyyy_mm: string;
    yyyy_mm_dd: string;
}

/** True for a key that belongs to an IME candidate, including Safari's Enter that confirms one (keyCode 229, isComposing false). */
function isImeKey(e: KeyboardEvent): boolean {
    return e.isComposing || e.key === 'Process' || Reflect.get(e, 'keyCode') === 229;
}

export class DashboardView extends ItemView {
    plugin: AccountingPlugin;
    dataService: DataService;
    allStats: MonthlyStats[] = [];
    displayCurrency: string;
    /** The report currency when the ledger was last read. */
    private reportCurrency: string;

    // Unified State
    currentDate: Date = new Date();
    chartScope: ChartScope = 'month';
    /** Trend chart: one bar per day of the viewed month, or per month. */
    trendUnit: 'day' | 'month' = 'month';
    /** The two bars picked on the trend chart, kept across redraws. */
    trendRange: { unit: 'day' | 'month'; a: string; b: string | null } | null = null;
    currentTab: PanelTab = PanelTab.Transactions;

    // Filters
    private searchQuery: string = '';
    private selectedCats: Set<string> = new Set();
    private selectedPMs: Set<string> = new Set();
    private selectedUserId: string = 'all';
    /** The entry panel stays open across re-renders, so one entry can follow another. */
    private quickOpen = false;
    private focusLineAfterRender = false;
    /** With the one-line entry on: whether the line or the full form is shown. Not saved; the setting decides on open. */
    private lineFirst = true;

    // Sorting
    sortColumn: string = 'date';
    sortDirection: 'asc' | 'desc' = 'desc';
    navSortColumn: 'period' | 'amount' = 'period';
    navSortDirection: 'asc' | 'desc' = 'desc';

    // Internal State
    selectedPrimaryCategory: string | null = null; // For drill-down in Charts
    private analysisOpen = false; // "By period" panel in the ledger tab
    selectedDailyCategory: string | null = null; // Primary category in Transactions tab
    selectedSecondaryCategory: string | null = null; // Secondary category in Transactions tab

    constructor(leaf: WorkspaceLeaf, plugin: AccountingPlugin) {
        super(leaf);
        this.plugin = plugin;
        this.dataService = new DataService(this.app, this.plugin.settings, this.plugin.fxService);
        this.displayCurrency = this.reportCurrency = this.plugin.settings.baseCurrency;
    }

    getViewType() {
        return VIEW_TYPE_DASHBOARD;
    }

    getDisplayText() {
        return tr('Ledger', '账本');
    }

    getIcon() {
        return 'pie-chart';
    }

    async onOpen() {
        await this.refreshData();
        await this.render();
        // Charts read theme colours when drawn; redraw when the theme changes.
        this.registerEvent(this.app.workspace.on('css-change', () => void this.render()));
        // 绑定快捷键
        this.registerDomEvent(this.containerEl, 'keydown', (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            const isInputFocused = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
            if (!isInputFocused) {
                if (e.key === '/') {
                    const el = this.containerEl.querySelector('#aa-search') as HTMLInputElement;
                    if (el) { el.focus(); e.preventDefault(); }
                } else if (e.key.toLowerCase() === 'n') {
                    const el = this.containerEl.querySelector('#aa-quick-date') as HTMLInputElement;
                    if (el) { el.focus(); e.preventDefault(); }
                } else if (e.key.toLowerCase() === 'f') {
                    const el = this.containerEl.querySelector('#aa-filters') as HTMLElement;
                    if (el) { el.click(); e.preventDefault(); }
                } else if (e.key === 'Escape') {
                    this.clearAllFilters();
                    void this.render();
                }
            }
        });
    }

    /** False until the ledger has been read once; until then the empty states would be wrong. */
    private loaded = false;

    async refreshData() {
        // A page showing the report currency follows it when it changes in settings.
        const report = this.plugin.settings.baseCurrency;
        if (this.displayCurrency === this.reportCurrency) this.displayCurrency = report;
        this.reportCurrency = report;
        this.allStats = await this.dataService.getAllData();
        this.loaded = true;
    }

    async refresh() {
        await this.refreshData();
        await this.render();
    }

    private aggregateStats(statsList: MonthlyStats[], label: string): MonthlyStats {
        const aggregated: MonthlyStats = {
            month: label,
            total: 0,
            income: 0,
            categories: {},
            secondaryCategories: {},
            dailyStats: {},
            paymentMethods: {},
            transactions: [],
            userId: 'aggregated'
        };

        for (const s of statsList) {
            aggregated.total += s.total;
            aggregated.income += s.income;
            aggregated.transactions.push(...s.transactions);

            for (const [k, v] of Object.entries(s.categories)) aggregated.categories[k] = (aggregated.categories[k] || 0) + v;
            for (const [k, v] of Object.entries(s.dailyStats)) aggregated.dailyStats[k] = (aggregated.dailyStats[k] || 0) + v;
            for (const [k, v] of Object.entries(s.paymentMethods)) aggregated.paymentMethods[k] = (aggregated.paymentMethods[k] || 0) + v;

            for (const [prim, secs] of Object.entries(s.secondaryCategories)) {
                if (!aggregated.secondaryCategories[prim]) aggregated.secondaryCategories[prim] = {};
                for (const [sec, v] of Object.entries(secs)) {
                    aggregated.secondaryCategories[prim][sec] = (aggregated.secondaryCategories[prim][sec] || 0) + v;
                }
            }
        }
        return aggregated;
    }

    private async getConvertedStats(stats: MonthlyStats): Promise<MonthlyStats> {
        if (this.displayCurrency === this.plugin.settings.baseCurrency) return stats;

        const base = this.plugin.settings.baseCurrency;
        const target = this.displayCurrency;

        const converted: MonthlyStats = {
            ...stats,
            total: 0,
            income: 0,
            categories: {},
            secondaryCategories: {},
            dailyStats: {},
            paymentMethods: {},
            transactions: stats.transactions
        };

        // Convert individual transactions to build accurate aggregated stats
        for (const record of stats.transactions) {
            if (entryKind(record) === 'income') {
                converted.income += await this.plugin.fxService.convert(earned(record), base, target, record.date);
                continue;
            }
            const convertedAmount = await this.plugin.fxService.convert(spent(record), base, target, record.date);
            converted.total += convertedAmount;

            const parts = record.category.split(/[/>:：]/);
            const primary = (parts[0] || '其他支出').trim() || '其他支出';
            converted.categories[primary] = (converted.categories[primary] || 0) + convertedAmount;

            const secondary = (parts[1] || '一般').trim() || '一般';
            if (!converted.secondaryCategories[primary]) converted.secondaryCategories[primary] = {};
            converted.secondaryCategories[primary][secondary] = (converted.secondaryCategories[primary][secondary] || 0) + convertedAmount;

            converted.dailyStats[record.date] = (converted.dailyStats[record.date] || 0) + convertedAmount;

            const pm = record.paymentMethod || '未分类';
            converted.paymentMethods[pm] = (converted.paymentMethods[pm] || 0) + convertedAmount;
        }

        return converted;
    }

    private getCurrentContext(): RenderContext {
        // 1. Prepare data based on Unified Scope
        let rawStats: MonthlyStats | null = null;
        let navRawStats: MonthlyStats | null = null; // For Navigation List
        let navLabel = '';

        const year = this.currentDate.getFullYear();
        const month = this.currentDate.getMonth() + 1;
        const day = this.currentDate.getDate();
        const yyyy = year.toString();
        const mm = month.toString().padStart(2, '0');
        const dd = day.toString().padStart(2, '0');
        const yyyy_mm = `${yyyy}-${mm}`;
        const yyyy_mm_dd = `${yyyy}-${mm}-${dd}`;

        // Filter by user first
        let relevantStats = this.allStats;
        if (this.selectedUserId !== 'all') {
            relevantStats = this.allStats.filter(s => s.userId === this.selectedUserId || (!s.userId && this.selectedUserId === 'default'));
        }

        if (relevantStats.length > 0) {
            if (this.chartScope === 'year') {
                const yearStats = relevantStats.filter(s => s.month.startsWith(yyyy));
                rawStats = this.aggregateStats(yearStats, tr(`${yyyy}`, `${yyyy} 年度`));
                navLabel = tr(`${yyyy}`, `${yyyy} 年度`);
                navRawStats = this.mergeAllMonths();
            } else if (this.chartScope === 'month') {
                const monthStats = relevantStats.filter(s => s.month === yyyy_mm);
                if (monthStats.length > 0) {
                    rawStats = this.aggregateStats(monthStats, yyyy_mm);
                }
                navLabel = `${yyyy}-${mm}`;
                const yearStats = relevantStats.filter(s => s.month.startsWith(yyyy));
                navRawStats = this.aggregateStats(yearStats, tr(`${yyyy}`, `${yyyy} 年度`));
            } else { // day
                const monthStats = relevantStats.filter(s => s.month === yyyy_mm);
                if (monthStats.length > 0) {
                    const allTx = monthStats.flatMap(s => s.transactions);
                    const dayTx = allTx.filter(t => t.date === yyyy_mm_dd);
                    rawStats = this.buildStatsFromTransactions(dayTx, yyyy_mm_dd);
                    navRawStats = this.aggregateStats(monthStats, yyyy_mm);
                }
                navLabel = `${yyyy}-${mm}-${dd}`;
            }
        }
        return { rawStats, navRawStats, navLabel, yyyy, yyyy_mm, yyyy_mm_dd };
    }

    private async render() {
        let container = this.contentEl.querySelector('.ai-accounting-dashboard-container') as HTMLElement;
        if (!container) {
            // Initial render or if cleared
            this.contentEl.empty(); // Preserve the native ItemView header.
            container = this.contentEl.createDiv({ cls: 'ai-accounting-dashboard-container' });
        }
        this.contentEl.addClass('aa-view-content');
        container.addClass('ap', 'ap-view');
        container.toggleClass('ap-signed', this.plugin.settings.serifNumbers);

        // We generally shouldn't empty container unless we reconstruct everything.
        // But for tab switching or date change, we often do.
        // Let's stick to full re-render logic for render() but check child count for partialness?
        // Actually, render() is usually called for full updates.
        container.empty();

        const ctx = this.getCurrentContext();

        // 2. Render Header
        this.renderHeader(container, ctx);

        // 3. Render Grid
        const gridContainer = container.createDiv({ cls: 'dashboard-grid' });
        await this.renderGrid(gridContainer, ctx);
        this.settleCharts();
        if (this.focusLineAfterRender) {
            this.focusLineAfterRender = false;
            container.querySelector<HTMLInputElement>('.aa-line-input')?.focus();
        }
    }

    /**
     * Charts are created card by card, so the first card briefly fills the whole row and its chart
     * keeps that width after the other cards arrive. Once the layout is final, resize the charts in
     * this view and free the ones the last render detached.
     */
    private settleCharts() {
        window.requestAnimationFrame(() => {
            for (const chart of Object.values(Chart.instances)) {
                if (!chart.canvas?.isConnected) chart.destroy();
                else if (this.contentEl.contains(chart.canvas)) chart.resize();
            }
        });
    }

    async onClose() {
        for (const chart of Object.values(Chart.instances)) {
            if (!chart.canvas?.isConnected || this.contentEl.contains(chart.canvas)) chart.destroy();
        }
    }

    private async refreshGridOnly() {
        const container = this.contentEl.querySelector('.ai-accounting-dashboard-container') as HTMLElement;
        if (!container) {
            console.error('Dashboard container not found!');
            return;
        }
        const grid = container.querySelector('.dashboard-grid') as HTMLElement;
        if (grid) {
            grid.empty();
            const ctx = this.getCurrentContext();
            await this.renderGrid(grid, ctx);
            this.settleCharts();
        } else {
            console.error('Dashboard grid not found!');
        }
    }

    private renderHeader(container: HTMLElement, ctx: RenderContext) {
        const head = container.createDiv({ cls: 'ap-head aa-head' });
        // The period is the page's title: step back or forward, or click it to pick another.
        const period = head.createDiv({ cls: 'aa-period' });
        const prevBtn = period.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Previous', '上一段') } });
        setIcon(prevBtn, 'chevron-left');
        prevBtn.onclick = async () => { this.adjustDate(-1); await this.render(); };
        const periodBtn = period.createEl('h1', { cls: 'ap-title' }).createEl('button', { cls: 'aa-period-pill', text: this.formatPeriodTitle(ctx), attr: { 'aria-description': tr('Choose period', '选择时间'), 'aria-haspopup': 'dialog' } });
        setIcon(periodBtn.createSpan(), 'chevron-down');
        periodBtn.onclick = () => this.openPeriodPicker(periodBtn);
        const nextBtn = period.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Next', '下一段') } });
        setIcon(nextBtn, 'chevron-right');
        nextBtn.onclick = async () => { this.adjustDate(1); await this.render(); };

        const actions = head.createDiv({ cls: 'ap-head-actions' });
        const refreshBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Refresh', '刷新') } });
        setIcon(refreshBtn, 'refresh-cw');
        refreshBtn.onclick = () => this.refresh();
        const exportBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Export CSV', '导出 CSV') } });
        setIcon(exportBtn, 'download');
        exportBtn.onclick = () => { if (ctx.rawStats) this.exportData(ctx.rawStats); };
        const settingsBtn = actions.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Plugin settings', '插件设置') } });
        setIcon(settingsBtn, 'settings');
        settingsBtn.onclick = () => {
            const settings = (this.app as typeof this.app & { setting?: { open(): void; openTabById(id: string): void } }).setting;
            settings?.open();
            settings?.openTabById(this.plugin.manifest.id);
        };
        // An empty ledger has one strong next step, Load samples; Add stays a plain button until there are rows.
        const ledgerEmpty = this.allStats.every(s => s.transactions.length === 0);
        const quickAddBtn = actions.createEl('button', { text: tr('Add', '记一笔'), cls: ledgerEmpty ? '' : 'mod-cta', attr: { 'aria-label': tr('Quick entry', '快速录入') } });
        quickAddBtn.onclick = () => {
            const qf = container.querySelector('.quick-form-wrapper');
            if (!this.plugin.settings.oneLineEntry) {
                // The field-by-field form, as it has always opened.
                if (qf) qf.classList.toggle('is-hidden');
                (qf?.querySelector('.aa-amount-input') as HTMLInputElement | null)?.focus();
                return;
            }
            if (!qf) return;
            this.quickOpen = qf.classList.toggle('is-hidden') === false;
            qf.querySelector<HTMLInputElement>(this.lineFirst ? '.aa-line-input' : '.aa-amount-input')?.focus();
        };

        // Filled by renderGrid, so it follows the search and the filters below it.
        container.createDiv({ cls: 'aa-summary' });
        this.renderDrafts(container);

        const toolbar = container.createDiv({ cls: 'aa-toolbar' });
        const tabs = toolbar.createDiv({ cls: 'ap-seg' });
        [PanelTab.Transactions, PanelTab.Charts].forEach(key => {
            const btn = tabs.createEl('button', { text: key === PanelTab.Transactions ? tr('Transactions', '明细') : tr('Charts', '分析'), cls: this.currentTab === key ? 'is-active' : '' });
            btn.onclick = () => { this.currentTab = key; void this.render(); };
        });

        const spacer = toolbar.createDiv({ cls: 'ap-grow' });
        if (this.currentTab === PanelTab.Transactions) {
            const search = spacer.createDiv({ cls: 'ap-search aa-search' });
            setIcon(search.createSpan(), 'search');
            const searchInput = search.createEl('input', { type: 'text', attr: { id: 'aa-search', placeholder: tr('Search merchant or note (/)', '搜索商户或备注（/）'), 'aria-label': tr('Search', '搜索') } });
            searchInput.value = this.searchQuery;
            searchInput.oninput = () => {
                this.searchQuery = searchInput.value || '';
                void this.refreshGridOnly();
            };
        }

        // Scope, currency, member, category and payment method all live behind one button.
        const active = this.activeFilterCount();
        const filterBtn = toolbar.createEl('button', { cls: `ap-pill-select aa-filter-btn${active ? ' is-active' : ''}`, attr: { id: 'aa-filters', 'aria-haspopup': 'dialog' } });
        setIcon(filterBtn.createSpan(), 'sliders-horizontal');
        filterBtn.appendText(tr('Filters', '筛选'));
        if (active) filterBtn.createSpan({ cls: 'ap-pill-count', text: String(active) });
        filterBtn.onclick = () => this.openFilters(filterBtn, ctx);

        this.renderQuickForm(container);
        this.renderDemoLine(container);
    }

    /** AI drafts waiting for review, and entries that have no rate yet. */
    private renderDrafts(container: HTMLElement) {
        const drafts = this.plugin.settings.drafts;
        if (drafts.length > 0) {
            const box = container.createDiv({ cls: 'ap-notice aa-drafts' });
            box.createDiv({ cls: 'aa-drafts-title', text: tr(`${drafts.length} AI draft(s) to review`, `${drafts.length} 份 AI 草稿待确认`) });
            for (const draft of drafts) {
                const row = box.createDiv({ cls: 'aa-draft-row' });
                row.createSpan({ cls: 'ap-grow', text: tr(`${draft.source} · ${draft.rows.length} row(s)`, `${draft.source} · ${draft.rows.length} 笔`) });
                row.createEl('button', { text: tr('Review', '核对'), cls: 'mod-cta' }).onclick = () => void this.plugin.reviewDraft(draft);
            }
        }
        const noRate = this.allStats.flatMap(s => s.transactions).filter(t => t.noRate);
        if (noRate.length > 0) {
            const box = container.createDiv({ cls: 'ap-notice aa-demo-banner' });
            box.createSpan({ cls: 'ap-grow', text: tr(`${noRate.length} earlier entries in ${[...new Set(noRate.map(t => t.noRate))].join(', ')} have no rate to ${this.plugin.settings.baseCurrency} and are left out of the totals.`, `以前的 ${noRate.length} 笔（${[...new Set(noRate.map(t => t.noRate))].join('、')}）没有换成 ${this.plugin.settings.baseCurrency} 的汇率，没算进合计。`) });
            box.createEl('button', { text: tr('Enter rate', '填汇率') }).onclick = () => void this.plugin.enterMissingRates(noRate);
        }
    }

    /** One quiet line while the sample rows are there, with the way out of them. */
    private renderDemoLine(container: HTMLElement) {
        const demo = this.allStats.flatMap(s => s.transactions).filter(t => t.id?.startsWith(DEMO_PREFIX));
        if (demo.length > 0) {
            const box = container.createDiv({ cls: 'aa-demo-line' });
            // The rows carry the marker of the language they were loaded in; name the one that is there.
            const marker = demo.some(t => (t.description || '').includes('【示例】')) ? '【示例】' : '[Sample]';
            box.createSpan({ text: tr(`${demo.length} sample rows, marked ${marker}`, `${demo.length} 笔示例，标着${marker}`) });
            const remove = box.createEl('button', { cls: 'aa-text-btn', text: tr('Remove samples', '删除示例') });
            remove.onclick = async () => {
                remove.disabled = true;
                for (const tx of demo) await this.plugin.dataService.deleteTransaction(tx);
                new Notice(tr('Sample rows removed.', '示例账目已删除。'));
                await this.refresh();
            };
        }
    }

    /** Three anonymous rows in this month: a purchase, a fare and a refund. */
    private async loadSamples() {
        // Samples are for an empty ledger only; read it again to be sure.
        await this.refreshData();
        if (this.allStats.some(st => st.transactions.length > 0)) { await this.render(); return; }
        const jpy = this.plugin.settings.defaultInputCurrency === 'JPY';
        const currency = jpy ? 'JPY' : this.plugin.settings.defaultInputCurrency || 'CNY';
        const scale = jpy ? 1 : 0.05;
        const now = new Date();
        const day = (d: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, now.getDate())).padStart(2, '0')}`;
        const sample = tr('[Sample]', '【示例】');
        const rows: TransactionData[] = [
            { id: `${DEMO_PREFIX}1`, date: day(1), description: `${sample} ${tr('Convenience store lunch', '便利店午饭')}`, category: '餐饮美食 / 午餐', amount: Math.round(680 * scale * 100) / 100, currency, paymentMethod: tr('Cash', '现金') },
            { id: `${DEMO_PREFIX}2`, date: day(2), description: `${sample} ${tr('Train pass top-up', '交通卡充值')}`, category: '交通出行 / 公共交通', amount: Math.round(3000 * scale * 100) / 100, currency, paymentMethod: tr('IC card', '交通卡') },
            { id: `${DEMO_PREFIX}3`, date: day(3), description: `${sample} ${tr('Supermarket return', '超市退货')}`, category: '购物消费 / 日用品', amount: -Math.round(450 * scale * 100) / 100, currency, paymentMethod: tr('Credit card', '信用卡') }
        ];
        const userId = this.plugin.settings.currentUser || this.plugin.settings.users[0]?.id || 'default';
        try {
            if (!(await this.plugin.saveTransactions(rows, userId, row => row.id || ''))) return;
        } catch (error) {
            new Notice((error as Error).message, 7000);
            return;
        }
        this.currentDate = new Date();
        this.chartScope = 'month';
        await this.refresh();
    }

    private formatPeriodTitle(ctx: RenderContext): string {
        const [y, m, d] = ctx.yyyy_mm_dd.split('-').map(part => parseInt(part, 10));
        if (this.chartScope === 'year') return tr(`${y}`, `${y} 年`);
        if (this.chartScope === 'month') return isZh() ? `${y} 年 ${m} 月` : new Date(y ?? 1970, (m ?? 1) - 1, 1).toLocaleDateString('en', { year: 'numeric', month: 'long' });
        return isZh() ? `${y} 年 ${m} 月 ${d} 日` : new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).toLocaleDateString('en', { year: 'numeric', month: 'long', day: 'numeric' });
    }

    /** Whether today is in the period on screen. */
    private showsNow(): boolean {
        return localDate().startsWith(this.viewedPeriod());
    }

    /** A search or a filter is on, so the figures cover only the matching rows. */
    private isNarrowed(): boolean {
        return !!this.searchQuery.trim() || this.activeFilterCount() > 0;
    }

    private spentLabel(): string {
        if (this.isNarrowed()) return tr('Spent in matches', '匹配支出');
        if (!this.showsNow()) return tr('Spent', '支出');
        return this.chartScope === 'year' ? tr('Spent this year', '今年支出') : this.chartScope === 'month' ? tr('Spent this month', '本月支出') : tr('Spent today', '今日支出');
    }

    /** Filters that narrow the ledger; the time scope and display currency are not counted. */
    private activeFilterCount(): number {
        return this.selectedCats.size + this.selectedPMs.size + (this.selectedUserId !== 'all' ? 1 : 0);
    }

    private openPeriodPicker(anchor: HTMLElement) {
        if (this.chartScope === 'day') {
            const c = this.currentDate;
            const value = `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, '0')}-${String(c.getDate()).padStart(2, '0')}`;
            openDatePicker(anchor, value, date => {
                const [y, m, d] = date.split('-').map(Number);
                this.currentDate = new Date(y!, m! - 1, d);
                this.adjustDate(0);
                void this.render();
            });
            return;
        }
        openPopover(anchor, 'aa-period-pop', (el, close) => {
            const pick = (date: Date) => { this.currentDate = date; close(); this.adjustDate(0); void this.render(); };
            const today = new Date();
            const fill = (year: number, month: number) => {
                el.empty();
                const head = el.createDiv({ cls: 'ap-popover-head' });
                const back = head.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Previous page', '上一页') } });
                setIcon(back, 'chevron-left');
                const label = this.chartScope === 'month' ? tr(`${year}`, `${year} 年`) : tr(`${year - 11} – ${year}`, `${year - 11} – ${year} 年`);
                head.createSpan({ text: label });
                const forward = head.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Next page', '下一页') } });
                setIcon(forward, 'chevron-right');
                if (this.chartScope === 'month') {
                    back.onclick = () => fill(year - 1, month);
                    forward.onclick = () => fill(year + 1, month);
                    const grid = el.createDiv({ cls: 'ap-month-grid' });
                    for (let m = 0; m < 12; m++) {
                        const btn = grid.createEl('button', { text: isZh() ? `${m + 1} 月` : new Date(2000, m, 1).toLocaleDateString('en', { month: 'short' }) });
                        btn.toggleClass('is-selected', year === this.currentDate.getFullYear() && m === this.currentDate.getMonth());
                        btn.toggleClass('is-today', year === today.getFullYear() && m === today.getMonth());
                        btn.onclick = () => pick(new Date(year, m, 1));
                    }
                } else if (this.chartScope === 'year') {
                    back.onclick = () => fill(year - 12, month);
                    forward.onclick = () => fill(year + 12, month);
                    const grid = el.createDiv({ cls: 'ap-month-grid' });
                    for (let y = year - 11; y <= year; y++) {
                        const btn = grid.createEl('button', { text: String(y) });
                        btn.toggleClass('is-selected', y === this.currentDate.getFullYear());
                        btn.toggleClass('is-today', y === today.getFullYear());
                        btn.onclick = () => pick(new Date(y, 0, 1));
                    }
                }
            };
            const start = this.chartScope === 'year' ? Math.max(this.currentDate.getFullYear(), today.getFullYear()) : this.currentDate.getFullYear();
            fill(start, this.currentDate.getMonth());
        });
    }

    private openFilters(anchor: HTMLElement, ctx: RenderContext) {
        const categories = new Set<string>();
        const methods = new Set<string>();
        ctx.rawStats?.transactions.forEach((t: TransactionRecord) => {
            const cat = (t.category.split(/[/>:：]/)[0] || '其他').trim();
            if (cat) categories.add(cat);
            methods.add(t.paymentMethod || '未分类');
        });
        openPopover(anchor, 'aa-filter-pop', el => {
            const fill = () => {
                el.empty();
                const section = (title: string) => {
                    const box = el.createDiv({ cls: 'aa-filter-section' });
                    box.createDiv({ cls: 'ap-cap', text: title });
                    return box.createDiv({ cls: 'aa-chips' });
                };
                const chip = (parent: HTMLElement, text: string, selected: boolean, onClick: () => void) => {
                    const btn = parent.createEl('button', { cls: `aa-chip${selected ? ' is-selected' : ''}`, text, attr: { 'aria-pressed': String(selected) } });
                    btn.onclick = () => { onClick(); fill(); void this.render(); };
                };

                const scope = el.createDiv({ cls: 'ap-seg aa-filter-scope' });
                ([['day', tr('Day', '日')], ['month', tr('Month', '月')], ['year', tr('Year', '年')]] as const).forEach(([key, label]) => {
                    const btn = scope.createEl('button', { text: label, cls: this.chartScope === key ? 'is-active' : '' });
                    btn.onclick = () => {
                        this.chartScope = key;
                        this.selectedPrimaryCategory = null;
                        this.selectedDailyCategory = null;
                        fill();
                        void this.render();
                    };
                });

                const currencies = section(tr('Display currency', '显示币种'));
                ['CNY', 'JPY', 'USD', 'EUR', 'HKD', 'GBP'].forEach(cur => chip(currencies, cur, cur === this.displayCurrency, () => { this.displayCurrency = cur; }));

                if (this.plugin.settings.users.length > 1) {
                    const users = section(tr('Members', '成员'));
                    chip(users, tr('All', '全部'), this.selectedUserId === 'all', () => { this.selectedUserId = 'all'; this.selectedPrimaryCategory = null; });
                    this.plugin.settings.users.forEach(u => chip(users, u.name, this.selectedUserId === u.id, () => { this.selectedUserId = u.id; this.selectedPrimaryCategory = null; }));
                }
                const toggle = (set: Set<string>, value: string) => { if (set.has(value)) set.delete(value); else set.add(value); };
                if (categories.size) {
                    const cats = section(tr('Category', '分类'));
                    [...categories].sort().forEach(cat => chip(cats, cat, this.selectedCats.has(cat), () => toggle(this.selectedCats, cat)));
                }
                if (methods.size) {
                    const pms = section(tr('Payment method', '支付方式'));
                    [...methods].sort().forEach(pm => chip(pms, pm, this.selectedPMs.has(pm), () => toggle(this.selectedPMs, pm)));
                }
                if (this.activeFilterCount() > 0) {
                    const foot = el.createDiv({ cls: 'aa-filter-foot' });
                    const clear = foot.createEl('button', { text: tr('Clear filters', '清除筛选') });
                    clear.onclick = () => {
                        this.selectedCats.clear();
                        this.selectedPMs.clear();
                        this.selectedUserId = 'all';
                        fill();
                        void this.render();
                    };
                }
            };
            fill();
        });
    }

    private renderQuickForm(container: HTMLElement) {
        // Off by default: then "Add" opens the field-by-field form alone, and closes on the next render, as before.
        const oneLine = this.plugin.settings.oneLineEntry;
        const quickFormWrapper = container.createDiv({ cls: `quick-form-wrapper${oneLine ? ' aa-has-line' : ''}${oneLine && this.quickOpen ? '' : ' is-hidden'}` });
        const fillForm = oneLine ? this.renderLineEntry(quickFormWrapper) : null;
        const qForm = quickFormWrapper.createDiv({ cls: `quick-form-inline${oneLine && this.lineFirst ? ' is-hidden' : ''}` });
        // Spending or money received; income is filed under "收入 / <category>" and paid into an account.
        let kind: 'expense' | 'income' = 'expense';
        const kindSeg = qForm.createDiv({ cls: 'ap-seg aa-quick-kind', attr: { role: 'radiogroup', 'aria-label': tr('Type', '类型') } });
        const kindButtons = ([['expense', tr('Expense', '支出')], ['income', tr('Income', '收入')]] as const).map(([key, label]) => {
            const btn = kindSeg.createEl('button', { text: label, attr: { role: 'radio' } });
            btn.onclick = () => { kind = key; applyKind(); };
            return { key, btn };
        });
        const dateInput = qForm.createEl('input', { type: 'date', attr: { id: 'aa-quick-date', 'aria-label': tr('Date', '交易日期') } });
        const today = new Date();
        dateInput.value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const amountInput = qForm.createEl('input', { type: 'text', cls: 'aa-amount-input', attr: { placeholder: tr('Amount', '金额'), inputmode: 'decimal' } });
        const currInput = qForm.createEl('select');
        ['CNY', 'JPY', 'USD', 'EUR', 'HKD', 'GBP'].forEach(c => { const o = currInput.createEl('option', { text: c, value: c }); if (c === this.plugin.settings.defaultInputCurrency) o.selected = true; });
        const catInput = qForm.createEl('input', { type: 'text', attr: { placeholder: tr('Category', '分类') } });
        const incomeSelect = qForm.createEl('select', { cls: 'aa-quick-income-cat', attr: { 'aria-label': tr('Income category', '收入分类') } });
        incomeCategories(this.plugin.settings.incomeCategoriesText).forEach(name => incomeSelect.createEl('option', { text: name, value: name }));
        const pmInput = qForm.createEl('input', { type: 'text', attr: { placeholder: tr('Payment method', '支付方式') } });
        const descInput = qForm.createEl('input', { type: 'text', attr: { placeholder: tr('Description', '描述') } });
        const isSplitInput = qForm.createDiv({ cls: 'quick-add-toggle' });
        const splitCheckbox = isSplitInput.createEl('input', { type: 'checkbox', attr: { id: 'aa-split' } });
        isSplitInput.createEl('label', { text: tr('Split evenly', '平摊分账'), attr: { for: 'aa-split' } });
        const applyKind = () => {
            const income = kind === 'income';
            kindButtons.forEach(({ key, btn }) => { btn.toggleClass('is-active', key === kind); btn.setAttribute('aria-checked', String(key === kind)); });
            catInput.toggleClass('is-hidden', income);
            incomeSelect.toggleClass('is-hidden', !income);
            isSplitInput.toggleClass('is-hidden', income);
            pmInput.placeholder = income ? tr('Into account', '入账账户') : tr('Payment method', '支付方式');
            descInput.placeholder = income ? tr('From', '来源') : tr('Description', '描述');
        };
        applyKind();

        const addBtn = qForm.createEl('button', { text: tr('Add', '添加'), cls: 'mod-cta' });
        addBtn.onclick = async () => {
            const date = dateInput.value || localDate();
            const amount = readAmountInput(amountInput.value);
            const currency = currInput.value || this.plugin.settings.defaultInputCurrency;
            if (!amount || amount <= 0) {
                new Notice(amount === null && amountInput.value.trim() ? amountHint() : tr('Enter a valid amount.', '请输入有效金额'));
                return;
            }
            const splitWith = kind === 'expense' && splitCheckbox.checked ? this.plugin.settings.users.map(u => u.id) : [];
            const category = kind === 'income' ? incomeCategory(incomeSelect.value) : catInput.value || '其他';
            const description = splitWith.length ? splitDescription(descInput.value) : descInput.value || '';
            addBtn.disabled = true;
            const entered = await this.enter({ date, description, category, amount, currency, paymentMethod: pmInput.value || '未分类' }, splitWith);
            addBtn.disabled = false;
            if (!entered) return;
            new Notice(splitWith.length ? tr(`Added a split entry for ${splitWith.length} members.`, `已为 ${splitWith.length} 位成员添加 AA 账单`) : tr('Added.', '已添加'));

            amountInput.value = ''; descInput.value = '';
            if (oneLine) this.quickOpen = true;
            await this.refresh();
        };

        // The one-line entry hands what it read to these fields when the reader wants to fix one by hand.
        if (fillForm) fillForm.to = (entry, focus) => {
            kind = 'expense'; applyKind();
            dateInput.value = entry.date;
            amountInput.value = entry.amount === null ? '' : String(entry.kind === 'refund' ? -entry.amount : entry.amount);
            if (!Array.from(currInput.options).some(o => o.value === entry.currency)) currInput.createEl('option', { text: entry.currency, value: entry.currency });
            currInput.value = entry.currency;
            catInput.value = entry.category;
            pmInput.value = entry.paymentMethod;
            descInput.value = entry.description;
            qForm.removeClass('is-hidden');
            this.lineFirst = false;
            quickFormWrapper.querySelector('.aa-line-more')?.setText(tr('One line', '一句话'));
            const target = { date: dateInput, amount: amountInput, currency: currInput, category: catInput, method: pmInput, description: descInput }[focus];
            target.focus();
        };
    }

    /**
     * One line, read on this device as it is typed: "昨天 便利店午饭 680円 PayPay". Below it the entry is printed like a
     * line on a receipt; Enter enters it and keeps the line open for the next one. Clicking a part opens the full form
     * with everything filled in and that field focused.
     */
    private renderLineEntry(wrapper: HTMLElement): { to: (entry: QuickEntry, focus: QuickField) => void } {
        const filler: { to: (entry: QuickEntry, focus: QuickField) => void } = { to: () => {} };
        const line = wrapper.createDiv({ cls: 'aa-line-entry' });
        const row = line.createDiv({ cls: 'aa-line-row' });
        const input = row.createEl('input', {
            type: 'text',
            cls: 'aa-line-input',
            attr: {
                placeholder: tr('yesterday lunch 680 yen PayPay', '昨天 便利店午饭 680円 PayPay'),
                'aria-label': tr('Write the entry in one line', '一句话记一笔'),
                autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done'
            }
        });
        const more = row.createEl('button', { cls: 'aa-link-btn aa-line-more', text: this.lineFirst ? tr('Each field', '逐项填写') : tr('One line', '一句话') });
        const slip = line.createDiv({ cls: 'aa-slip is-empty', attr: { 'aria-live': 'polite' } });

        const rows = this.allStats.flatMap(st => st.transactions);
        let context: QuickContext | null = null;
        const ctx = (): QuickContext => {
            // Built on first keystroke, not on every render: it reads the whole ledger once.
            if (!context) {
                const memory = learn(rows.map(tx => ({ description: tx.description, category: tx.category })));
                context = { today: localDate(), currency: this.plugin.settings.defaultInputCurrency || 'CNY', methods: knownMethods(rows), categories: memory.categories, memory };
            }
            return context;
        };

        let current: QuickEntry | null = null;
        const part = (parent: HTMLElement, cls: string, text: string, focus: QuickField, missing = false) => {
            const btn = parent.createEl('button', { cls: `aa-slip-part ${cls}${missing ? ' is-missing' : ''}`, text });
            btn.onclick = () => { if (current) filler.to(current, focus); };
            return btn;
        };
        const draw = () => {
            slip.empty();
            const text = input.value.trim();
            slip.toggleClass('is-empty', !text);
            if (!text) { current = null; return; }
            const e = current = parseQuickEntry(text, ctx(), !isZh());
            const top = slip.createDiv({ cls: 'aa-slip-top' });
            part(top, 'aa-slip-date', `${e.date.slice(5, 7)}/${e.date.slice(8, 10)}`, 'date');
            part(top, 'aa-slip-desc', e.description || tr('No description', '没写内容'), 'description', !e.description);
            const amount = e.amount === null ? tr('Amount?', '金额？') : `${e.kind === 'refund' ? '−' : ''}${this.formatAmount(e.amount)} ${e.currency}`;
            part(top, 'aa-slip-amt', amount, 'amount', e.amount === null);
            const tags = slip.createDiv({ cls: 'aa-slip-tags' });
            const cat = part(tags, 'aa-slip-tag', e.category || tr('Category?', '分类？'), 'category', !e.category);
            if (e.categoryFrom === 'history') cat.createSpan({ cls: 'aa-slip-why', text: tr('as before', '照以前') });
            if (e.kind === 'refund') tags.createSpan({ cls: 'aa-slip-tag is-refund', text: tr('Refund', '退款') });
            part(tags, 'aa-slip-tag', e.paymentMethod || tr('Paid with?', '怎么付的？'), 'method', !e.paymentMethod);
        };
        input.addEventListener('input', draw);
        input.addEventListener('keydown', (e: KeyboardEvent) => {
            if (isImeKey(e)) return;
            if (e.key === 'Escape') { input.value = ''; draw(); return; }
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (!current) return;
            if (current.amount === null) { slip.querySelector('.aa-slip-amt')?.addClass('is-shake'); return; }
            void this.enterLine(current, input);
        });
        more.onclick = () => {
            const form = wrapper.querySelector('.quick-form-inline');
            const showForm = form?.hasClass('is-hidden') ?? false;
            form?.toggleClass('is-hidden', !showForm);
            more.setText(showForm ? tr('One line', '一句话') : tr('Each field', '逐项填写'));
            this.lineFirst = !showForm;
            if (showForm && current) filler.to(current, current.amount === null ? 'amount' : 'category');
            else if (!showForm) input.focus();
        };
        return filler;
    }

    /** Enters what the line read; the line stays open and empty for the next entry. */
    private async enterLine(entry: QuickEntry, input: HTMLInputElement) {
        if (entry.amount === null) return;
        input.disabled = true;
        const amount = entry.kind === 'refund' ? -entry.amount : entry.amount;
        const entered = await this.enter({
            date: entry.date, description: entry.description, category: entry.category || '其他', amount, currency: entry.currency,
            paymentMethod: entry.paymentMethod || '未分类'
        });
        if (!entered) { input.disabled = false; return; }
        new Notice(tr(`Entered: ${entry.description || entry.category || ''} ${this.formatAmount(amount)} ${entry.currency}`, `已入账：${entry.description || entry.category || ''} ${this.formatAmount(amount)} ${entry.currency}`));
        this.quickOpen = true;
        this.focusLineAfterRender = true;
        // Show the month the entry went into, so it can be seen at once.
        const [y, m] = entry.date.split('-').map(Number);
        if (this.chartScope === 'month' && y && m) this.currentDate = new Date(y, m - 1, 1);
        await this.refresh();
    }

    private async renderGrid(dashboardGrid: HTMLElement, ctx: RenderContext) {
        const { rawStats, navRawStats, navLabel } = ctx;
        if (!this.loaded) {
            dashboardGrid.createDiv({ cls: 'ap-card aa-empty-state' }).createEl('p', { cls: 'ap-sub', text: tr('Reading the ledger…', '正在读取账本…') });
            return;
        }
        if (this.allStats.length === 0 || !rawStats) {
            this.contentEl.querySelector('.aa-summary')?.empty();
            // One next step per state: an empty ledger gets samples, an empty period goes to the latest month with rows.
            const empty = dashboardGrid.createDiv({ cls: 'ap-card aa-empty-state' });
            if (this.allStats.every(s => s.transactions.length === 0)) {
                empty.createEl('h2', { cls: 'ap-title', text: tr('No entries yet', '还没有账目') });
                empty.createEl('p', { cls: 'ap-sub', text: tr('See what the ledger looks like with three sample rows (marked as samples, removable in one click). To record your own, use "Add" above; to read receipts with AI, add a service in settings.', '先载入三笔示例看看效果（标着示例，一键就能删）。记自己的账点上方“记一笔”；想用 AI 识别票据，到设置里加一个 AI 服务。') });
                const load = empty.createEl('button', { text: tr('Load samples', '载入示例'), cls: 'mod-cta' });
                load.onclick = () => {
                    // Converting the samples needs an exchange rate, which can take a moment.
                    load.disabled = true;
                    load.setText(tr('Loading…', '正在载入…'));
                    void this.loadSamples();
                };
            } else {
                const latest = this.allStats.filter(s => s.transactions.length > 0).map(s => s.month).sort().pop();
                empty.createEl('h2', { cls: 'ap-title', text: tr('Nothing in this period', '这段时间没有记录') });
                empty.createEl('p', { cls: 'ap-sub', text: latest ? tr(`The latest entries are in ${latest}.`, `最近的记录在 ${latest}。`) : '' });
                if (latest) empty.createEl('button', { text: tr(`Go to ${latest}`, `去 ${latest}`), cls: 'mod-cta' }).onclick = () => {
                    const [y, m] = latest.split('-').map(Number);
                    this.currentDate = new Date(y ?? new Date().getFullYear(), (m ?? 1) - 1, 1);
                    this.chartScope = 'month';
                    void this.render();
                };
            }
            return;
        }

        // Apply filters
        const statsForDisplay = rawStats ? this.getFilteredTransactions(rawStats) : this.buildStatsFromTransactions([], navLabel);
        const displayStats = await this.getConvertedStats(statsForDisplay);

        let navDisplayStats = displayStats;
        if (navRawStats) {
            const filteredNav = this.getFilteredTransactions(navRawStats);
            navDisplayStats = await this.getConvertedStats(filteredNav);
        }

        // Today / this week (whole ledger)
        const todayStr = localDate();
        const baseCur = this.plugin.settings.baseCurrency;
        const targetCur = this.displayCurrency;
        const allTx = this.allStats.flatMap(s => s.transactions);
        const todayTx = allTx.filter(t => t.date === todayStr);
        const week = weekOf();
        const weekTx = allTx.filter(t => t.date >= week.start && t.date <= week.end);
        const [todayTotal, weekTotal] = await Promise.all([
            Promise.all(todayTx.map(t => this.plugin.fxService.convert(spent(t), baseCur, targetCur, t.date))).then(arr => arr.reduce((a, b) => a + b, 0)),
            Promise.all(weekTx.map(t => this.plugin.fxService.convert(spent(t), baseCur, targetCur, t.date))).then(arr => arr.reduce((a, b) => a + b, 0))
        ]);

        // Money back is already taken off the total; here it is also shown on its own.
        const refunds = (await Promise.all(displayStats.transactions.filter(t => !t.noRate && spent(t) < 0)
            .map(t => this.plugin.fxService.convert(-spent(t), baseCur, targetCur, t.date)))).reduce((a, b) => a + b, 0);
        const summary = this.contentEl.querySelector<HTMLElement>('.aa-summary');
        if (summary) {
            summary.empty();
            const total = this.createMetricCard(summary, this.spentLabel(), this.formatAmount(displayStats.total), targetCur, 'is-main');
            total.valEl.addClass('ap-sig-num');
            total.labelEl.id = 'aa-dynamic-total-label';
            total.valEl.id = 'aa-dynamic-total-val';
            // Today and this week cover the whole ledger, so they stay out of a searched, filtered or other period.
            if (this.showsNow() && !this.isNarrowed()) {
                total.card.createDiv({ cls: 'aa-metric-note', text: tr(`Today ${this.formatAmount(todayTotal)} · This week ${this.formatAmount(weekTotal)}`, `今日 ${this.formatAmount(todayTotal)} · 本周 ${this.formatAmount(weekTotal)}`) });
            }
            // Income and what is left, once the ledger records any income at all.
            if (allTx.some(t => entryKind(t) === 'income')) {
                const income = this.createMetricCard(summary, tr('Income', '收入'), this.formatAmount(displayStats.income), targetCur, 'is-income');
                // What is left over only means something for the whole period.
                if (!this.isNarrowed()) income.card.createDiv({ cls: 'aa-metric-note', text: tr(`Left over ${this.formatAmount(displayStats.income - displayStats.total)}`, `结余 ${this.formatAmount(displayStats.income - displayStats.total)}`) });
            }
            if (refunds > 0) this.createMetricCard(summary, tr('Refunds', '退款'), this.formatAmount(refunds), targetCur);
            const count = this.createMetricCard(summary, tr('Entries', '笔数'), displayStats.transactions.length.toString());
            count.labelEl.id = 'aa-dynamic-count-label';
            count.valEl.id = 'aa-dynamic-count-val';
        }

        if (this.currentTab === PanelTab.Transactions) {
            // The ledger is the main column; where the money went sits beside it, or below in a narrow pane.
            const layout = dashboardGrid.createDiv({ cls: 'aa-ledger-layout' });
            const main = layout.createDiv({ cls: 'aa-ledger-main' });
            const aside = layout.createDiv({ cls: 'aa-ledger-aside' });

            const where = aside.createDiv({ cls: 'ap-card is-flat aa-where' });
            where.createDiv({ cls: 'ap-label', text: tr('Where it went', '花在哪') });
            // Every category stays listed while one is selected, so the reader can switch straight to another.
            const whereStats = this.selectedCats.size > 0 && rawStats ? await this.getConvertedStats(this.getFilteredTransactions(rawStats, true)) : displayStats;
            const cats = Object.entries(whereStats.categories).filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]);
            const colors = this.seriesColors();
            if (cats.length === 0) where.createDiv({ cls: 'ap-cap', text: tr('No data yet', '暂无数据') });
            cats.forEach(([cat, val], index) => {
                const row = where.createDiv({ cls: `ap-line aa-where-row${this.selectedCats.has(cat) ? ' is-active' : ''}` });
                row.createSpan({ cls: 'ap-dot' }).setCssProps({ background: colors[index % colors.length] || '' });
                row.createSpan({ cls: 'ap-grow', text: cat });
                row.createSpan({ cls: 'ap-amt', text: this.formatAmount(val) });
                row.onclick = () => {
                    const active = this.selectedCats.has(cat);
                    this.selectedCats.clear();
                    if (!active) this.selectedCats.add(cat);
                    // The pie under "By period" drills into the same category.
                    this.selectedDailyCategory = active ? null : cat;
                    this.selectedSecondaryCategory = null;
                    void this.render();
                };
            });

            this.renderBudget(aside, allTx);
            void this.renderTransactionDetailView(main, aside, displayStats, navDisplayStats);
        } else if (this.currentTab === PanelTab.Charts) {
            if (this.chartScope === 'month') this.renderMonthReview(dashboardGrid, ctx.yyyy_mm);
            const charts = dashboardGrid.createDiv({ cls: 'aa-charts' });

            const chartCard = charts.createDiv({ cls: 'ap-card aa-chart-card' });
            const chartHead = chartCard.createDiv({ cls: 'aa-card-head' });
            chartHead.createDiv({ cls: 'ap-label', text: this.selectedPrimaryCategory ? tr(`${this.selectedPrimaryCategory} · subcategories`, `${this.selectedPrimaryCategory} · 子分类`) : tr('Spending by category', '支出分类') });
            if (this.selectedPrimaryCategory) {
                const backBtn = chartHead.createEl('button', { text: tr('← Back to categories', '← 返回主分类'), cls: 'aa-link-btn' });
                backBtn.onclick = () => { this.selectedPrimaryCategory = null; void this.render(); };
            }
            const canvas = chartCard.createDiv({ cls: 'aa-chart' }).createEl('canvas');
            chartCard.createDiv({ cls: 'ap-cap', text: tr('Click a category for its subcategories; ⌥ or ⌘ click to rename it.', '点分类看子分类；按住 ⌥ 或 ⌘ 点击可以重命名分类。') });

            const trendCard = charts.createDiv({ cls: 'ap-card aa-chart-card aa-trend-card' });
            const trendHead = trendCard.createDiv({ cls: 'aa-card-head' });
            trendHead.createDiv({ cls: 'ap-label', text: tr('Trend', '趋势') });
            const unitSeg = trendHead.createDiv({ cls: 'ap-seg aa-trend-unit', attr: { role: 'group', 'aria-label': tr('Bar per', '每根柱子') } });
            ([['day', tr('By day', '按日')], ['month', tr('By month', '按月')]] as const).forEach(([key, label]) => {
                const btn = unitSeg.createEl('button', { text: label, cls: this.trendUnit === key ? 'is-active' : '', attr: { 'aria-pressed': String(this.trendUnit === key) } });
                btn.onclick = () => {
                    if (this.trendUnit === key) return;
                    this.trendUnit = key;
                    void this.render();
                };
            });
            const trendWrap = trendCard.createDiv({ cls: 'aa-chart' });
            const paymentCard = charts.createDiv({ cls: 'ap-card aa-chart-card' });
            paymentCard.createDiv({ cls: 'ap-label', text: tr('Payment method', '支付方式') });
            const paymentCanvas = paymentCard.createDiv({ cls: 'aa-chart' }).createEl('canvas');

            let drawContribution: (() => void) | null = null;
            if (this.selectedUserId === 'all' && this.plugin.settings.users.length > 1) {
                const contribCard = charts.createDiv({ cls: 'ap-card aa-chart-card' });
                contribCard.createDiv({ cls: 'ap-label', text: tr('Members', '成员') });
                const contribCanvas = contribCard.createDiv({ cls: 'aa-chart' }).createEl('canvas');
                drawContribution = () => this.renderContributionChart(contribCanvas, rawStats);
            }

            // Draw only after every card is in the grid: a chart sizes itself to its card when created,
            // and the first card fills the whole row until the others arrive.
            this.renderCategoryChart(canvas, displayStats);
            void this.renderTrendChart(trendCard, trendWrap, this.allStats);
            this.renderPaymentMethodChart(paymentCanvas, displayStats);
            drawContribution?.();
        }
    }


    /**
     * The month in a few lines, as a receipt's footer reads: one sentence against the month before (the same days of it
     * while this month is still running), the categories that moved most, the largest entries and what the budget leaves.
     */
    private renderMonthReview(parent: HTMLElement, month: string) {
        const rows = this.allStats
            .filter(s => this.selectedUserId === 'all' || s.userId === this.selectedUserId || (!s.userId && this.selectedUserId === 'default'))
            .flatMap(s => s.transactions);
        const today = localDate();
        const review = reviewMonth(month, rows, today);
        if (review.total === 0 && review.before === 0) return;
        const cur = this.plugin.settings.baseCurrency;
        const fmt = (n: number) => this.formatAmount(n);
        const monthName = (m: string) => tr(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleString('en', { month: 'long' }), `${Number(m.slice(5, 7))} 月`);

        const card = parent.createDiv({ cls: 'ap-card aa-review' });
        card.createDiv({ cls: 'ap-label', text: review.upToDay ? tr(`${monthName(month)} so far`, `${monthName(month)}到今天`) : tr(`${monthName(month)} in review`, `${monthName(month)}回顾`) });
        const head = card.createDiv({ cls: 'aa-review-head' });
        const against = review.upToDay
            ? tr(`the same ${review.upToDay} days of ${monthName(review.previous)}`, `${monthName(review.previous)}同期（前 ${review.upToDay} 天）`)
            : monthName(review.previous);
        if (review.percent === null) {
            head.createSpan({ cls: 'aa-review-line', text: tr(`Nothing to compare with in ${monthName(review.previous)} yet.`, `${monthName(review.previous)}还没有可比的记录。`) });
        } else {
            const more = review.delta > 0;
            // A percentage only while it reads as one; rent paid on the 5th against the 10th makes "2755%", so then the amount.
            const pct = Math.abs(review.percent);
            const by = pct <= 100 ? `${pct}%` : `${fmt(Math.abs(review.delta))} ${cur}`;
            const text = review.delta === 0
                ? tr(`The same as ${against}`, `和 ${against}持平`)
                : more ? tr(`${by} more than ${against}`, `比 ${against}多 ${by}`) : tr(`${by} less than ${against}`, `比 ${against}少 ${by}`);
            head.createSpan({ cls: 'aa-review-line', text });
            head.createSpan({ cls: 'aa-review-delta', text: tr(`${fmt(review.before)} → ${fmt(review.total)} ${cur}`, `${fmt(review.before)} → ${fmt(review.total)} ${cur}`) });
        }

        const cols = card.createDiv({ cls: 'aa-review-cols' });
        if (review.changes.length) {
            const col = cols.createDiv({ cls: 'aa-review-col' });
            col.createDiv({ cls: 'aa-review-cap', text: tr('Moved most', '变化最大') });
            for (const c of review.changes) {
                const line = col.createDiv({ cls: 'ap-line aa-review-row is-link', attr: { role: 'button', tabindex: '0' } });
                line.createSpan({ cls: 'ap-grow aa-review-desc', text: c.category });
                line.createSpan({ cls: `aa-review-amt ${c.delta > 0 ? 'is-up' : 'is-down'}`, text: `${c.delta > 0 ? '↑' : '↓'} ${fmt(Math.abs(c.delta))}` });
                const open = () => { this.selectedPrimaryCategory = c.category; void this.render(); };
                line.onclick = open;
                line.onkeydown = (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } };
            }
        }
        if (review.largest.length) {
            const col = cols.createDiv({ cls: 'aa-review-col' });
            col.createDiv({ cls: 'aa-review-cap', text: tr('Largest', '最大几笔') });
            for (const tx of review.largest) {
                const line = col.createDiv({ cls: 'ap-line aa-review-row' });
                line.createSpan({ cls: 'aa-review-date', text: `${tx.date.slice(5, 7)}/${tx.date.slice(8, 10)}` });
                line.createSpan({ cls: 'ap-grow aa-review-desc', text: tx.description || tx.category });
                line.createSpan({ cls: 'aa-review-amt', text: fmt(spent(tx)) });
            }
        }
        const budget = parseBudgets(this.plugin.settings.budgetText).total;
        if (budget && review.daysLeft) {
            const left = budget - budgetUsage(rows, month, { total: budget, categories: {} }).total!.spent;
            card.createDiv({
                cls: `aa-review-foot${left < 0 ? ' is-over' : ''}`,
                text: left >= 0
                    ? tr(`Budget: ${fmt(left)} ${cur} left, about ${fmt(left / review.daysLeft)} a day for ${review.daysLeft} days.`, `预算还剩 ${fmt(left)} ${cur}，剩下 ${review.daysLeft} 天，每天约 ${fmt(left / review.daysLeft)}。`)
                    : tr(`Budget: ${fmt(-left)} ${cur} over.`, `预算已超出 ${fmt(-left)} ${cur}。`)
            });
        }
    }

    /** The member a new entry goes to: the one shown, or the current one while all are shown. */
    private entryUserId(): string {
        return this.selectedUserId !== 'all' ? this.selectedUserId : this.plugin.settings.currentUser;
    }

    /**
     * Enters one amount for the member shown when it was entered, or an even share for each member of a split. False
     * when no rate was given or nothing was saved, so the form keeps what was typed.
     */
    private async enter(entry: { date: string; description: string; category: string; amount: number; currency: string; paymentMethod: string }, splitWith: string[] = []): Promise<boolean> {
        // Read before waiting for a rate: another member can be picked meanwhile.
        const userId = this.entryUserId();
        const month = entry.date.slice(0, 7);
        const fx = await this.rateFor(entry.amount, entry.currency, entry.date, splitWith.length ? splitWith : [userId]);
        if (!fx) return false;
        try {
            if (splitWith.length) {
                const n = splitWith.length;
                await this.plugin.dataService.appendSplit(month, { ...entry, amount: entry.amount / n, baseAmount: fx.baseAmount / n, rate: fx.rate }, splitWith);
            } else await this.plugin.dataService.appendBatchToMonthlyReport(month, [{ ...entry, ...fx }], userId);
            return true;
        } catch (error) {
            new Notice((error as Error).message, 7000);
            return false;
        }
    }

    /** Amount in the report currency and the rate used, or null when no rate was fetched or entered. */
    private async rateFor(amount: number, currency: string, date: string, userIds: string[]): Promise<{ baseAmount: number, rate: number } | null> {
        if (!(await this.plugin.ensureRates([{ currency, date }], userIds))) return null;
        try {
            const rate = await this.plugin.fxService.getExchangeRate(currency, this.plugin.settings.baseCurrency, date);
            return { baseAmount: amount * rate, rate };
        } catch (error) {
            new Notice((error as Error).message, 7000);
            return null;
        }
    }

    /** The day, month or year on screen, as ledger dates start: the list and new entries always follow it. */
    private viewedPeriod(): string {
        return localDate(this.currentDate).slice(0, this.chartScope === 'day' ? 10 : this.chartScope === 'month' ? 7 : 4);
    }

    private adjustDate(delta: number) {
        if (this.chartScope === 'day') {
            this.currentDate.setDate(this.currentDate.getDate() + delta);
        } else {
            // The 31st of a shorter month is its last day, not a day of the month after.
            const day = this.currentDate.getDate();
            const [y, m] = [this.currentDate.getFullYear(), this.currentDate.getMonth() + delta * (this.chartScope === 'year' ? 12 : 1)];
            this.currentDate = new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
        }
        this.selectedPrimaryCategory = null;
        this.selectedDailyCategory = null;
    }

    private exportData(stats: MonthlyStats) {
        const header = [tr('Date', '日期'), tr('Description', '描述'), tr('Category', '分类'), tr('Amount', '金额'), tr('Currency', '币种'), tr('Rate', '汇率'), tr('Base amount', '基准金额'), tr('Payment method', '支付方式')];
        const rows = stats.transactions.map(t => [t.date, t.description, t.category, t.amount.toFixed(2), t.currency, t.noRate ? '' : (t.rate || 1).toString(), t.noRate ? '' : t.baseAmount.toFixed(2), t.paymentMethod || '未分类']);
        const csv = [header.join(','), ...rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = this.containerEl.ownerDocument.body.createEl('a', { href: url, attr: { download: `transactions-${stats.month}.csv` } });
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    // 辅助：创建指标卡片
    private createMetricCard(parent: HTMLElement, label: string, value: string, suffix: string = '', cls: string = '') {
        const card = parent.createDiv({ cls: `aa-metric ${cls}`.trim() });
        const labelEl = card.createDiv({ text: label, cls: 'ap-label' });
        const valContainer = card.createDiv({ cls: 'aa-metric-value' });
        const valEl = valContainer.createSpan({ text: value, cls: 'ap-stat-value' });
        if (suffix) valContainer.createSpan({ text: suffix, cls: 'ap-stat-unit' });
        return { card, labelEl, valEl };
    }

    // 辅助：合并所有月份为一个数据集，便于跨月过滤
    private mergeAllMonths(): MonthlyStats {
        const tx = this.allStats.flatMap(s => s.transactions);
        return this.buildStatsFromTransactions(tx, 'ALL');
    }

    // 辅助：根据交易列表构建一个最小 MonthlyStats（其余字段后续由 getConvertedStats 计算）
    private buildStatsFromTransactions(transactions: TransactionRecord[], label: string): MonthlyStats {
        return {
            month: label,
            total: 0,
            income: 0,
            categories: {},
            secondaryCategories: {},
            dailyStats: {},
            paymentMethods: {},
            transactions
        };
    }

    private async renderTransactionDetailView(parent: HTMLElement, aside: HTMLElement, stats: MonthlyStats, navStats: MonthlyStats) {
        // 1. The ledger itself
        const detailsCard = parent.createDiv({ cls: 'aa-ledger' });

        const analysis = aside.createEl('details', { cls: 'ap-card is-flat aa-analysis' });
        // Every click in here re-renders the view; keep the panel as the reader left it.
        analysis.open = this.analysisOpen;
        analysis.addEventListener('toggle', () => { this.analysisOpen = analysis.open; });
        analysis.createEl('summary', { cls: 'ap-label', text: tr('By period · categories', '按周期看 · 分类细分') });
        const rightPanel = analysis.createDiv('aa-analysis-body');

        // --- Scope-aware navigation ---
        const navCard = rightPanel.createDiv({ cls: 'aa-nav-card' });
        const navTitle = this.chartScope === 'day' ? tr('Daily spending', '每日开支') :
            this.chartScope === 'month' ? tr('Monthly spending', '月度开支') : tr('Yearly spending', '年度开支');
        navCard.createDiv({ cls: 'ap-cap', text: navTitle });

        const navTable = navCard.createEl('table', { cls: 'aa-table is-compact' });
        const navThead = navTable.createEl('thead');
        const navHeaderRow = navThead.createEl('tr');

        const createNavSortHeader = (text: string, col: 'period' | 'amount') => {
            const th = navHeaderRow.createEl('th', { text, cls: 'is-sortable' });
            if (this.navSortColumn === col) {
                th.innerText += this.navSortDirection === 'asc' ? ' ▲' : ' ▼';
            }
            th.onclick = () => {
                if (this.navSortColumn === col) {
                    this.navSortDirection = this.navSortDirection === 'asc' ? 'desc' : 'asc';
                } else {
                    this.navSortColumn = col;
                    this.navSortDirection = col === 'period' ? 'desc' : 'desc'; // Default to desc for both
                }
                void this.render();
            };
            return th;
        };

        createNavSortHeader(tr('Period', '周期'), 'period');
        createNavSortHeader(tr('Amount', '金额'), 'amount');

        const navTbody = navTable.createEl('tbody');

        let sortedItems: string[] = [];
        let itemAmounts: Record<string, number> = {};

        if (this.chartScope === 'day') {
            const daily: Record<string, number> = navStats.dailyStats || {};
            sortedItems = Object.keys(daily);
            itemAmounts = daily;
        } else if (this.chartScope === 'month') {
            const daily: Record<string, number> = navStats.dailyStats || {};
            Object.keys(daily).forEach(day => {
                const m = day.slice(0, 7);
                itemAmounts[m] = (itemAmounts[m] || 0) + (daily[day] || 0);
            });
            sortedItems = Object.keys(itemAmounts);
        } else {
            const daily: Record<string, number> = navStats.dailyStats || {};
            Object.keys(daily).forEach(day => {
                const y = day.slice(0, 4);
                itemAmounts[y] = (itemAmounts[y] || 0) + (daily[day] || 0);
            });
            sortedItems = Object.keys(itemAmounts);
        }

        // Apply Navigation Sorting
        sortedItems.sort((a, b) => {
            let res = 0;
            if (this.navSortColumn === 'period') {
                res = a.localeCompare(b);
            } else {
                res = (itemAmounts[a] || 0) - (itemAmounts[b] || 0);
            }
            return this.navSortDirection === 'asc' ? res : -res;
        });

        // Determine active selection
        const activeKey = this.viewedPeriod();

        sortedItems.forEach(key => {
            const amount = itemAmounts[key] || 0;
            const row = navTbody.createEl('tr', { cls: `is-clickable${key === activeKey ? ' is-selected' : ''}` });
            row.createEl('td', { text: key, cls: 'ap-num' });
            row.createEl('td', { text: `${this.formatAmount(amount)} ${this.displayCurrency}`, cls: 'ap-num is-right' });

            row.onclick = () => {
                if (this.chartScope === 'day') {
                    const [y = 0, m = 1, d = 1] = key.split('-').map(Number);
                    this.currentDate = new Date(y, m - 1, d);
                } else if (this.chartScope === 'month') {
                    const parts = key.split('-');
                    const y = parseInt(parts[0] || '0');
                    const m = parseInt(parts[1] || '1');
                    this.currentDate = new Date(y, m - 1, 1);
                } else {
                    this.currentDate = new Date(parseInt(key), 0, 1);
                }
                this.selectedDailyCategory = null;
                void this.render();
            };
        });

        // --- SUB-CHART (Right Panel) ---
        const chartCard = rightPanel.createDiv({ cls: 'aa-nav-chart' });
        const displayDate = activeKey;

        if (this.selectedSecondaryCategory && this.selectedDailyCategory) {
            chartCard.createDiv({ cls: 'ap-cap', text: `${displayDate} · ${this.selectedDailyCategory} › ${this.selectedSecondaryCategory}` });
            const backBtn = chartCard.createEl('button', { text: tr(`← Back to ${this.selectedDailyCategory}`, `← 返回 ${this.selectedDailyCategory}`), cls: 'aa-link-btn' });
            backBtn.onclick = () => {
                this.selectedSecondaryCategory = null;
                void this.render();
            };
        } else if (this.selectedDailyCategory) {
            chartCard.createDiv({ cls: 'ap-cap', text: `${displayDate} · ${this.selectedDailyCategory}` });
            const backBtn = chartCard.createEl('button', { text: tr('← Back to all categories', '← 返回全部分类'), cls: 'aa-link-btn' });
            backBtn.onclick = () => {
                // Drop the matching "Where it went" selection too; a multi-category filter set elsewhere stays.
                if (this.selectedCats.size === 1 && this.selectedDailyCategory && this.selectedCats.has(this.selectedDailyCategory)) this.selectedCats.clear();
                this.selectedDailyCategory = null;
                this.selectedSecondaryCategory = null;
                void this.render();
            };
        } else {
            chartCard.createDiv({ cls: 'ap-cap', text: displayDate ? tr(`${displayDate} by category`, `${displayDate} 分类统计`) : tr('Daily detail', '每日明细') });
        }

        if (displayDate) {
            const canvasWrapper = chartCard.createDiv({ cls: 'aa-chart is-small' });
            const canvas = canvasWrapper.createEl('canvas');
            this.renderDailyCategoryChart(canvas, navStats, displayDate);


            let filteredTransactions: TransactionRecord[] = [];
            if (this.chartScope === 'day') {
                filteredTransactions = stats.transactions.filter(t => t.date === displayDate);
            } else if (this.chartScope === 'month') {
                filteredTransactions = stats.transactions.filter(t => t.date.startsWith(displayDate));
            } else {
                // Year scope
                // We should use stats.transactions because it is already filtered by Search Query and User ID from renderGrid context
                filteredTransactions = stats.transactions.filter(t => t.date.startsWith(displayDate));
            }

            // Apply global filters (Category, Payment Method)
            if (this.selectedCats.size > 0) {
                filteredTransactions = filteredTransactions.filter(t => {
                    const primary = (t.category.split(/[/>:：]/)[0] || '其他').trim();
                    return this.selectedCats.has(primary);
                });
            }

            if (this.selectedPMs.size > 0) {
                filteredTransactions = filteredTransactions.filter(t => {
                    const pm = t.paymentMethod || '未分类';
                    return this.selectedPMs.has(pm);
                });
            }

            // Apply category drill-down filter
            if (this.selectedSecondaryCategory && this.selectedDailyCategory) {
                // Filter by full category path (primary/secondary)
                filteredTransactions = filteredTransactions.filter(t => {
                    const parts = t.category.split(/[/>:：]/);
                    const primary = (parts[0] || '其他').trim();
                    const secondary = (parts[1] || '一般').trim();
                    return primary === this.selectedDailyCategory && secondary === this.selectedSecondaryCategory;
                });
            } else if (this.selectedDailyCategory) {
                filteredTransactions = filteredTransactions.filter(t => {
                    const primary = (t.category.split(/[/>:：]/)[0] || '其他').trim();
                    return primary === this.selectedDailyCategory;
                });
            }

            // Sort
            filteredTransactions.sort((a, b) => {
                const key = this.sortColumn === 'amount' ? 'baseAmount' : this.sortColumn as keyof TransactionRecord;
                const valA = a[key] ?? '';
                const valB = b[key] ?? '';
                if (valA < valB) return this.sortDirection === 'asc' ? -1 : 1;
                if (valA > valB) return this.sortDirection === 'asc' ? 1 : -1;
                return 0;
            });

            if (filteredTransactions.length >= 0) { // Keep table even if empty to show Quick Add

                // Batch Action Bar
                const batchBar = detailsCard.createDiv({ cls: 'ap-notice aa-batch-bar' });
                const batchCount = batchBar.createSpan({ cls: 'ap-grow', text: tr('0 selected', '已选择 0 项') });
                const batchSplitBtn = batchBar.createEl('button', { text: tr('Split selected', '批量分账'), cls: 'mod-cta' });

                const selectedSet = new Set<string>();

                const updateDynamicSummary = async () => {
                    const labelTotal = this.containerEl.querySelector('#aa-dynamic-total-label') as HTMLElement;
                    const valTotal = this.containerEl.querySelector('#aa-dynamic-total-val') as HTMLElement;
                    const labelCount = this.containerEl.querySelector('#aa-dynamic-count-label') as HTMLElement;
                    const valCount = this.containerEl.querySelector('#aa-dynamic-count-val') as HTMLElement;

                    if (!labelTotal || !valTotal || !labelCount || !valCount) return;

                    let isSelecting = selectedSet.size > 0;
                    let targetTransactions = isSelecting 
                        ? filteredTransactions.filter(tx => selectedSet.has(JSON.stringify(tx))) 
                        : filteredTransactions;

                    let totalAmt = 0;
                    for (const tx of targetTransactions) {
                        // Without a selection this is the period's spending; a selection adds up what was picked.
                        if (!isSelecting && !isSpending(tx)) continue;
                        if (tx.noRate && this.displayCurrency !== tx.currency) continue;
                        let displayAmt = tx.amount;
                        if (this.displayCurrency !== tx.currency) {
                            if (this.displayCurrency === this.plugin.settings.baseCurrency) {
                                displayAmt = tx.baseAmount;
                            } else {
                                displayAmt = await this.plugin.fxService.convert(tx.baseAmount, this.plugin.settings.baseCurrency, this.displayCurrency, tx.date);
                            }
                        }
                        totalAmt += displayAmt;
                    }

                    labelTotal.innerText = isSelecting ? tr('Selected total', '已选总和') : this.spentLabel();
                    valTotal.innerText = this.formatAmount(totalAmt);
                    
                    labelCount.innerText = isSelecting ? tr('Selected', '选中笔数') : tr('Entries', '笔数');
                    valCount.innerText = targetTransactions.length.toString();

                    if (isSelecting) {
                        batchCount.innerText = tr(`${selectedSet.size} selected`, `已选择 ${selectedSet.size} 项`);
                        batchBar.addClass('is-visible');
                    } else {
                        batchBar.removeClass('is-visible');
                    }
                };

                // Initialize dynamic summary initially
                void updateDynamicSummary();

                const updateBatchUI = async () => {
                    await updateDynamicSummary();
                };

                batchSplitBtn.onclick = () => {
                    const existing = detailsCard.querySelector('.batch-aa-panel');
                    if (existing) { existing.remove(); return; }

                    const panel = detailsCard.createDiv({ cls: 'ap-card aa-split-panel batch-aa-panel' });
                    const detailTable = detailsCard.querySelector('.aa-table');
                    if (detailTable) detailsCard.insertBefore(panel, detailTable);

                    panel.createDiv({ cls: 'ap-label', text: tr(`Split · ${selectedSet.size} rows`, `批量分账 · ${selectedSet.size} 笔`) });

                    const userChecks: Record<string, HTMLInputElement> = {};
                    const usersContainer = panel.createDiv({ cls: 'aa-split-users is-inline' });

                    this.plugin.settings.users.forEach(u => {
                        const label = usersContainer.createEl('label', { cls: 'aa-split-user' });
                        const chk = label.createEl('input', { type: 'checkbox' });
                        chk.checked = true;
                        label.createSpan({ text: u.name });
                        userChecks[u.id] = chk;
                    });

                    const actionContainer = panel.createDiv({ cls: 'ap-actions aa-split-actions' });
                    const confirmBtn = actionContainer.createEl('button', { text: tr('Split them', '确认批量分账'), cls: 'mod-cta' });

                    confirmBtn.onclick = async () => {
                        const participants = this.plugin.settings.users.filter(u => {
                            const chk = userChecks[u.id];
                            return chk && chk.checked;
                        });
                        if (participants.length <= 1) {
                            new Notice(tr('A split needs at least two people.', '分账至少需要 2 人参与'));
                            return;
                        }

                        new Notice(tr(`Splitting ${selectedSet.size} rows…`, `开始批量处理 ${selectedSet.size} 笔交易...`));

                        const chosen = filteredTransactions.filter(tx => selectedSet.has(JSON.stringify(tx)));
                        for (const tx of chosen) {
                            if (isSplitEntry(tx.description)) continue;

                            const splitAmount = tx.amount / participants.length;
                            const ownerId = tx.userId || 'default';

                            const othersArray: { userId: string, amount: number }[] = [];
                            participants.forEach(p => {
                                if (p.id !== ownerId) {
                                    othersArray.push({ userId: p.id, amount: splitAmount });
                                }
                            });

                            if (othersArray.length > 0) {
                                try {
                                    await this.plugin.dataService.splitTransaction(tx, othersArray);
                                } catch (error) {
                                    new Notice((error as Error).message, 7000);
                                    await this.refresh();
                                    return;
                                }
                                rowChanged(chosen, tx);
                            }
                        }

                        new Notice(tr('Split done.', '批量分账完成！'));
                        panel.remove();
                        await this.refresh();
                    };

                    const cancelBtn = actionContainer.createEl('button', { text: tr('Cancel', '取消') });
                    cancelBtn.onclick = () => panel.remove();
                };

                const detailTable = detailsCard.createEl('table', { cls: 'aa-table' });
                const detailThead = detailTable.createEl('thead');
                const detailHeaderRow = detailThead.createEl('tr');

                // Header Checkbox
                const checkTh = detailHeaderRow.createEl('th', { cls: 'checkbox-col hide-mobile', attr: { 'data-hide': 'mobile' } });
                const masterCheck = checkTh.createEl('input', { type: 'checkbox' });
                masterCheck.onchange = () => {
                    const isChecked = masterCheck.checked;
                    selectedSet.clear();
                    if (isChecked) {
                        filteredTransactions.forEach(tx => {
                            if (!isSplitEntry(tx.description)) selectedSet.add(JSON.stringify(tx));
                        });
                    }
                    detailTbody.querySelectorAll('.batch-check').forEach((c: HTMLInputElement) => {
                        if (!c.disabled) c.checked = isChecked;
                    });
                    void updateBatchUI();
                };

                const createSortHeader = (text: string, col: string, width?: string, cls?: string) => {
                    const th = detailHeaderRow.createEl('th', { text, cls: (cls || '') });
                    if (width) th.setCssProps({ width });
                    if (col !== 'action') {
                        th.addClass('is-sortable');
                        if (this.sortColumn === col) {
                            th.innerText += this.sortDirection === 'asc' ? ' ▲' : ' ▼';
                        }
                        th.onclick = () => {
                            if (this.sortColumn === col) {
                                this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
                            } else {
                                this.sortColumn = col;
                                this.sortDirection = 'desc';
                            }
                            void this.render();
                        };
                    }
                    return th;
                };

                createSortHeader(tr('Date', '日期'), 'date', '100px', 'date-col hide-mobile').setAttribute('data-hide', 'mobile');
                createSortHeader(tr('Description', '描述'), 'description');
                createSortHeader(tr('Category', '分类'), 'category', undefined, 'hide-mobile').setAttribute('data-hide', 'mobile');
                createSortHeader(tr('Amount', '金额'), 'amount', undefined, 'is-right');
                createSortHeader(tr('Payment method', '支付方式'), 'paymentMethod', undefined, 'hide-mobile').setAttribute('data-hide', 'mobile');
                detailHeaderRow.createEl('th', { text: tr('Actions', '操作'), cls: 'hide-mobile', attr: { 'data-hide': 'mobile' } });

                const detailTbody = detailTable.createEl('tbody');

                // A new entry goes in at the top, above the rows, in the same columns.
                const addRow = detailTbody.createEl('tr', { cls: 'aa-add-row quick-add-row' });
                addRow.createEl('td', { cls: 'checkbox-col hide-mobile', attr: { 'data-hide': 'mobile' } });

                // Show date input in Quick Add row for non-day scopes
                const dateEntryTd = addRow.createEl('td', { cls: 'date-col hide-mobile', attr: { 'data-hide': 'mobile' } });
                const dateEntryInput = dateEntryTd.createEl('input', { type: 'date', cls: 'quick-add-date-input' });

                // Set default date for Quick Add
                // Today when today is in the period on screen; the date column is hidden in this row, so a silent "1st of the month" would be wrong.
                const defaultAddDate = entryDateFor(this.chartScope, displayDate, localDate());
                dateEntryInput.value = defaultAddDate;

                const descTd = addRow.createEl('td');
                const descInput = descTd.createEl('input', { type: 'text', attr: { placeholder: tr('New entry…', '新账目描述...') } });

                const catTd = addRow.createEl('td', { cls: 'hide-mobile', attr: { 'data-hide': 'mobile' } });
                const catInput = catTd.createEl('input', { type: 'text', attr: { placeholder: tr('Category', '分类') } });

                const amountTd = addRow.createEl('td');
                const amountInput = amountTd.createEl('input', { type: 'text', attr: { placeholder: `${tr('Amount', '金额')} (${this.displayCurrency})`, inputmode: 'decimal' } });

                const payTd = addRow.createEl('td', { cls: 'hide-mobile', attr: { 'data-hide': 'mobile' } });
                const payInput = payTd.createEl('input', { type: 'text', attr: { placeholder: tr('Payment method', '支付方式') } });

                const addCell = addRow.createEl('td', { cls: 'action-cell hide-mobile', attr: { 'data-hide': 'mobile' } });
                const saveBtn = addCell.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Quick add', '快速添加') } });
                setIcon(saveBtn, 'plus-circle');

                const handleAdd = async () => {
                    if (saveBtn.disabled) return;
                    const amount = readAmountInput(amountInput.value);
                    if (!amount || amount <= 0) {
                        new Notice(amount === null && amountInput.value.trim() ? amountHint() : tr('Enter a valid amount.', '请输入有效金额'));
                        return;
                    }
                    const desc = descInput.value || '未命名交易';
                    const category = catInput.value || '其他';
                    const payment = payInput.value || '未分类';
                    const date = dateEntryInput.value || defaultAddDate;
                    // The row has no currency field: the amount is in the currency the page shows, as in 0.10.1.
                    const currency = this.displayCurrency;

                    saveBtn.disabled = true;
                    const entered = await this.enter({ date, description: desc, category, amount, currency, paymentMethod: payment });
                    saveBtn.disabled = false;
                    if (!entered) return;

                    new Notice(tr('Entry added.', '账目已添加'));
                    await this.refresh();
                };

                saveBtn.onclick = handleAdd;
                [descInput, catInput, amountInput, payInput].forEach(input => {
                    input.onkeydown = (e) => {
            if (isImeKey(e)) return;
                        if (e.key === 'Enter') void handleAdd();
                    };
                });

                // Same date, description and amount more than once: real repeat purchases, kept apart on purpose.
                const twinCounts = new Map<string, number>();
                for (const tx of filteredTransactions) {
                    const key = `${tx.userId}|${tx.date}|${tx.description}|${tx.amount}|${tx.currency}`;
                    twinCounts.set(key, (twinCounts.get(key) || 0) + 1);
                }
                // When sorted by date, each day gets a header row with its total, like a page in a ledger.
                const groupByDay = this.sortColumn === 'date';
                detailTable.toggleClass('is-grouped', groupByDay);
                const dayTotals = new Map<string, { el: HTMLElement, total: number }>();
                for (const tx of filteredTransactions) {
                    if (groupByDay && !dayTotals.has(tx.date)) {
                        const dayRow = detailTbody.createEl('tr', { cls: 'aa-day-row' });
                        const cell = dayRow.createEl('td', { attr: { colspan: '7' } });
                        cell.createSpan({ cls: 'aa-day-label', text: this.formatDayLabel(tx.date) });
                        const totalEl = cell.createSpan({ cls: 'aa-day-total ap-num' });
                        dayTotals.set(tx.date, { el: totalEl, total: 0 });
                    }
                    const row = detailTbody.createEl('tr', { cls: 'aa-tx-row' });

                    // Row Checkbox
                    const checkTd = row.createEl('td', { cls: 'checkbox-col hide-mobile', attr: { 'data-hide': 'mobile' } });
                    const chk = checkTd.createEl('input', { type: 'checkbox', cls: 'batch-check' });
                    if (isSplitEntry(tx.description)) {
                        chk.disabled = true;
                    }
                    chk.onchange = () => {
                        const key = JSON.stringify(tx);
                        if (chk.checked) selectedSet.add(key);
                        else selectedSet.delete(key);
                        void updateBatchUI();
                    };

                    row.createEl('td', { text: tx.date, cls: 'date-col hide-mobile', attr: { 'data-hide': 'mobile' } });

                    const descTd = row.createEl('td');
                    // User Distinction
                    // Only a shared ledger needs to say whose spending a row is.
                    if (this.plugin.settings.users.length > 1) {
                        const userId = tx.userId || 'default';
                        const user = this.plugin.settings.users.find(u => u.id === userId);
                        if (user) {
                            const badge = descTd.createSpan({ text: user.name.charAt(0).toUpperCase(), cls: 'aa-user-badge', attr: { title: user.name } });
                            badge.setCssProps({ '--aa-user': user.color || 'var(--ap-label-3)' });
                        }
                    }
                    descTd.createSpan({ text: tx.description });
                    const twins = twinCounts.get(`${tx.userId}|${tx.date}|${tx.description}|${tx.amount}|${tx.currency}`) || 0;
                    if (twins > 1) descTd.createSpan({ cls: 'ap-pill is-good aa-twin', text: tr(`Same amount ×${twins}, kept apart`, `同价 ×${twins}，分别保留`) });

                    descTd.ondblclick = () => this.makeCellEditable(descTd, tx, 'description');

                    const catTd = row.createEl('td', { text: tx.category, cls: 'hide-mobile', attr: { 'data-hide': 'mobile' } });
                    catTd.ondblclick = () => this.makeCellEditable(catTd, tx, 'category');

                    // Currency Conversion
                    let displayAmt = tx.amount;
                    let displayCur = tx.currency;

                    // Without a rate the row keeps its own currency.
                    if (this.displayCurrency !== tx.currency && !tx.noRate) {
                        if (this.displayCurrency === this.plugin.settings.baseCurrency) {
                            displayAmt = tx.baseAmount;
                            displayCur = this.plugin.settings.baseCurrency;
                        } else {
                            displayAmt = await this.plugin.fxService.convert(tx.baseAmount, this.plugin.settings.baseCurrency, this.displayCurrency, tx.date);
                            displayCur = this.displayCurrency;
                        }
                    }

                    const isIncome = entryKind(tx) === 'income';
                    const amountTd = row.createEl('td', { cls: `aa-amount-cell ap-num${isIncome ? ' is-income' : ''}` });
                    amountTd.createSpan({ text: `${isIncome && displayAmt > 0 ? '+' : ''}${this.formatAmount(displayAmt)}` });
                    amountTd.createSpan({ cls: 'ap-amt-unit', text: displayCur });
                    // A day's total is what was spent; income and transfers are listed but not added.
                    const day = dayTotals.get(tx.date);
                    if (day && isSpending(tx)) day.total += displayAmt;
                    amountTd.ondblclick = () => {
                        if (this.displayCurrency !== tx.currency) {
                            new Notice(tr('Switch back to the original currency to edit the amount.', '请切换回原始币种进行编辑金额'));
                            return;
                        }
                        this.makeCellEditable(amountTd, tx, 'amount');
                    };

                    const payTd = row.createEl('td', { text: tx.paymentMethod || '未分类', cls: 'hide-mobile', attr: { 'data-hide': 'mobile' } });
                    payTd.ondblclick = () => this.makeCellEditable(payTd, tx, 'paymentMethod');
                    const actionsCell = row.createEl('td', { cls: 'action-cell hide-mobile', attr: { 'data-hide': 'mobile' } });

                    // AA Button
                    const aaBtn = actionsCell.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Split', '分账') } });
                    setIcon(aaBtn, 'users');
                    if (isSplitEntry(tx.description)) {
                        aaBtn.disabled = true;
                    }

                    aaBtn.onclick = () => {
                        const existing = actionsCell.querySelector('.inline-aa-panel');
                        if (existing) { existing.remove(); return; }

                        const ownerId = tx.userId || 'default';
                        const panel = actionsCell.createDiv({ cls: 'ap-card aa-split-panel inline-aa-panel' });
                        panel.createDiv({ cls: 'ap-label', text: tr(`Split · total ${tx.amount}`, `发起分账 · 总金额 ${tx.amount}`) });

                        const userChecks: Record<string, HTMLInputElement> = {};
                        const userInputs: Record<string, HTMLInputElement> = {};

                        const usersContainer = panel.createDiv({ cls: 'aa-split-users' });
                        
                        const calcRemainder = () => {
                            let othersTotal = 0;
                            const ownerInput = userInputs[ownerId];
                            this.plugin.settings.users.forEach(u => {
                                if (u.id !== ownerId && userChecks[u.id]?.checked && userInputs[u.id]) {
                                    othersTotal += userInputs[u.id]!.value.trim() ? readAmountInput(userInputs[u.id]!.value) ?? NaN : 0;
                                }
                            });
                            if (ownerInput) {
                                const remainder = tx.amount - othersTotal;
                                // Blank while another member's amount is not clear.
                                ownerInput.value = Number.isNaN(remainder) ? '' : Math.max(0, remainder).toFixed(2);
                            }
                        };

                        const recalculateEqual = () => {
                            const participants = this.plugin.settings.users.filter(u => userChecks[u.id] && userChecks[u.id]!.checked);
                            if (participants.length === 0) return;
                            const splitAmount = tx.amount / participants.length;
                            
                            let othersTotal = 0;
                            participants.forEach(u => {
                                if (u.id !== ownerId && userInputs[u.id]) {
                                    userInputs[u.id]!.value = splitAmount.toFixed(2);
                                    othersTotal += Number(splitAmount.toFixed(2));
                                }
                            });
                            const ownerInput = userInputs[ownerId];
                            if (ownerInput) {
                                ownerInput.value = Math.max(0, tx.amount - othersTotal).toFixed(2);
                            }
                        };

                        this.plugin.settings.users.forEach(u => {
                            const isOwner = u.id === ownerId;
                            const row = usersContainer.createDiv({ cls: 'aa-split-row' });

                            const label = row.createEl('label', { cls: 'aa-split-user ap-grow' });
                            const chk = label.createEl('input', { type: 'checkbox' });
                            chk.checked = true; // default all checked
                            label.createSpan({ text: u.name + (isOwner ? tr(' (payer)', ' (付款方)') : '') });
                            userChecks[u.id] = chk;

                            const input = row.createEl('input', { type: 'text', cls: 'aa-split-amount', attr: { inputmode: 'decimal' } });
                            userInputs[u.id] = input;

                            if (isOwner) {
                                input.readOnly = true;
                            } else {
                                input.oninput = () => calcRemainder();
                            }

                            chk.onchange = () => {
                                if (!isOwner) {
                                    input.disabled = !chk.checked;
                                    if (!chk.checked) input.value = '0';
                                }
                                recalculateEqual();
                            };
                        });

                        recalculateEqual();

                        const actionContainer = panel.createDiv({ cls: 'ap-actions aa-split-actions' });

                        const equalBtn = actionContainer.createEl('button', { text: tr('Reset to even split', '重置平分') });
                        equalBtn.onclick = () => recalculateEqual();

                        const confirmBtn = actionContainer.createEl('button', { text: tr('Split it', '确认分账'), cls: 'mod-cta' });
                        confirmBtn.onclick = async () => {
                            const othersArray: { userId: string, amount: number }[] = [];
                            let totalSplitOut = 0;
                            
                            for (const u of this.plugin.settings.users) {
                                if (u.id !== ownerId && userChecks[u.id]?.checked && userInputs[u.id]) {
                                    const val = readAmountInput(userInputs[u.id]!.value);
                                    if (val === null || val < 0) {
                                        new Notice(tr(`Enter a valid amount for ${u.name}.`, `请为 ${u.name} 输入有效金额`));
                                        return;
                                    }
                                    if (val > 0) {
                                        othersArray.push({ userId: u.id, amount: val });
                                        totalSplitOut += val;
                                    }
                                }
                            }

                            if (othersArray.length === 0) {
                                new Notice(tr('No amount set for anyone else.', '未设定任何其他人的分账金额'));
                                return;
                            }
                            
                            if (totalSplitOut > tx.amount + 0.01) {
                                new Notice(tr('The split adds up to more than the transaction.', '分账总额超过了这笔交易的总金额！'));
                                return;
                            }

                            try {
                                await this.plugin.dataService.splitTransaction(tx, othersArray);
                            } catch (error) {
                                new Notice((error as Error).message, 7000);
                                return;
                            }
                            new Notice(tr('Split saved.', '分账成功'));
                            panel.remove();
                            await this.refresh();
                        };

                        const cancelBtn = actionContainer.createEl('button', { text: tr('Cancel', '取消') });
                        cancelBtn.onclick = () => panel.remove();
                    };

                    // Edit Button
                    const editBtn = actionsCell.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Edit', '编辑') } });
                    setIcon(editBtn, 'pencil');
                    const openEditor = () => {
                        new EditTransactionModal(this.app, tx, this.plugin, () => {
                            void this.refresh();
                        }).open();
                    };
                    editBtn.onclick = openEditor;
                    // On a phone or in a narrow pane the actions column is hidden: tapping the row edits it.
                    row.addEventListener('click', event => {
                        if (actionsCell.offsetParent !== null) return;
                        if ((event.target as HTMLElement).closest('input, button, a, select')) return;
                        openEditor();
                    });

                    // Open note link
                    const openBtn = actionsCell.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Open the ledger file in a new tab', '在新标签页打开源文件') } });
                    setIcon(openBtn, 'external-link');
                    openBtn.onclick = async () => {
                        const file = this.plugin.dataService.getLocationFile(tx);
                        if (file) {
                            await this.app.workspace.getLeaf('tab').openFile(file);
                        } else {
                            new Notice(tr('Ledger file not found.', '未找到源文件'));
                        }
                    };
                }

                for (const day of dayTotals.values()) day.el.setText(`${this.formatAmount(day.total)} ${this.displayCurrency}`);
            } else {
                detailsCard.createDiv({ cls: 'ap-cap', text: tr('No transactions yet', '暂无交易记录') });
            }
        } else {
            chartCard.createDiv({ cls: 'ap-cap', text: tr('Click a period above to see its rows', '点上面的周期查看明细') });
        }
    }

    /** This month's spending against the budgets in settings, in the report currency. */
    private renderBudget(parent: HTMLElement, allTx: TransactionRecord[]) {
        const settings = this.plugin.settings;
        const budgets = parseBudgets(settings.budgetText);
        const hasBudgets = budgets.total !== null || Object.keys(budgets.categories).length > 0;
        const hasRecurring = settings.recurring.some(r => r.enabled && r.amount > 0);
        if (!hasBudgets && !hasRecurring) return;

        // This month on this computer's calendar, not in UTC (the 1st before 9:00 in Japan is still the 1st).
        const month = localDate().slice(0, 7);
        const card = parent.createDiv({ cls: 'ap-card is-flat aa-budget' });
        const head = card.createDiv({ cls: 'ap-split' });
        head.createDiv({ cls: 'ap-label', text: tr(`Budget this month · ${settings.baseCurrency}`, `本月预算 · ${settings.baseCurrency}`) });
        if (hasRecurring) {
            const add = head.createEl('button', { cls: 'clickable-icon', attr: { 'aria-label': tr('Add this month\'s recurring expenses', '添加本月固定支出') } });
            setIcon(add, 'calendar-plus');
            add.onclick = () => void this.plugin.addRecurringForMonth(month);
        }
        if (!hasBudgets) {
            card.createDiv({ cls: 'ap-cap', text: tr('Fill in Settings → Monthly budget to see how much of it this month has used.', '在设置 → 月度预算里填写后，这里显示本月用了多少。') });
            return;
        }
        const usage = budgetUsage(allTx, month, budgets);
        const rows = usage.total ? [usage.total, ...usage.rows] : usage.rows;
        for (const row of rows) {
            const tone = row.ratio > 1 ? 'is-danger' : row.ratio >= 0.8 ? 'is-warn' : 'is-good';
            const item = card.createDiv({ cls: `aa-budget-row${row === usage.total ? ' is-total' : ''}` });
            const line = item.createDiv({ cls: 'ap-split' });
            line.createSpan({ text: row.category });
            line.createSpan({ cls: `ap-amt aa-budget-amt ${tone}`, text: `${this.formatAmount(row.spent)} / ${this.formatAmount(row.limit)}` });
            const meter = item.createDiv({ cls: `ap-meter ${tone}` });
            meter.createDiv({ cls: 'ap-meter-fill' }).setCssProps({ '--ap-value': `${Math.min(row.ratio, 1) * 100}%` });
            if (row.ratio > 1) item.createDiv({ cls: 'ap-cap aa-budget-over', text: tr(`Over by ${this.formatAmount(row.spent - row.limit)}`, `超出 ${this.formatAmount(row.spent - row.limit)}`) });
        }
    }

    private renderDailyCategoryChart(canvas: HTMLCanvasElement, stats: MonthlyStats, date: string) {
        const base = this.plugin.settings.baseCurrency;
        const target = this.displayCurrency;

        // Scope-aware filtering
        let scopedTransactions: TransactionRecord[] = [];
        if (this.chartScope === 'day') {
            scopedTransactions = stats.transactions.filter(t => t.date === date);
        } else if (this.chartScope === 'month') {
            scopedTransactions = stats.transactions.filter(t => t.date.startsWith(date));
        } else {
            // Year scope - need to pull from allStats
            const allTx = this.allStats.flatMap(s => s.transactions);
            scopedTransactions = allTx.filter(t => t.date.startsWith(date));

            // Apply user filter for year scope
            if (this.selectedUserId !== 'all') {
                scopedTransactions = scopedTransactions.filter(t => t.userId === this.selectedUserId || (!t.userId && this.selectedUserId === 'default'));
            }
        }

        const labels: string[] = [];
        const values: number[] = [];
        const dict: Record<string, number> = {};

        void Promise.all(scopedTransactions.map(async t => {
            const converted = await this.plugin.fxService.convert(spent(t), base, target, t.date);
            const parts = t.category.split(/[/>:：]/);
            const primary = (parts[0] || '其他').trim();
            const secondary = (parts[1] || '一般').trim();
            if (this.selectedDailyCategory) {
                if (primary === this.selectedDailyCategory) {
                    dict[secondary] = (dict[secondary] || 0) + converted;
                }
            } else {
                dict[primary] = (dict[primary] || 0) + converted;
            }
        })).then(() => {
            labels.push(...Object.keys(dict));
            values.push(...Object.values(dict));
            const textColor = this.getObsidianColor('--ap-label-2');
            new Chart(canvas, {
                type: 'pie',
                data: { labels, datasets: [{ data: values, backgroundColor: this.seriesColors(), borderColor: this.getObsidianColor('--ap-page'), borderWidth: 2 }] },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: (evt, elements) => {
                        if (elements && elements.length > 0 && elements[0]) {
                            const index = elements[0].index;
                            const category = labels[index];

                            // Check for Alt/Option key
                            const nativeEvent = evt.native as MouseEvent;
                            if (nativeEvent && (nativeEvent.altKey || nativeEvent.metaKey)) { // metaKey for Command on Mac, altKey for Option
                                if (category) {
                                    let fullCategory = category;
                                    if (this.selectedDailyCategory) {
                                        fullCategory = `${this.selectedDailyCategory} / ${category}`;
                                    }
                                    new RenameCategoryModal(this.app, this.plugin, fullCategory, () => {
                                        void this.refresh();
                                    }).open();
                                }
                                return;
                            }

                            if (category) {
                                if (this.selectedDailyCategory) {
                                    // Already in secondary view - allow switching between secondaries
                                    this.selectedSecondaryCategory = category;
                                    void this.render();
                                } else {
                                    // Clicking on primary category; "Where it went" above selects it too.
                                    this.selectedDailyCategory = category;
                                    this.selectedCats.clear();
                                    this.selectedCats.add(category);
                                    void this.render();
                                }
                            }
                        }
                    },
                    plugins: {
                        legend: {
                            position: 'bottom',
                            labels: {
                                color: textColor,
                                boxWidth: 12,
                                font: { size: 12 }
                            }
                        }
                    }
                }
            });
        });
    }

    /**
     * Reads a colour token from the dashboard, so charts follow the theme. Tokens may be
     * color-mix() expressions, which canvas does not take, so the browser resolves them to rgb.
     */
    private getObsidianColor(variable: string): string {
        const scope = this.contentEl.querySelector('.ai-accounting-dashboard-container') || this.containerEl.ownerDocument.body;
        const value = getComputedStyle(scope).getPropertyValue(variable).trim();
        if (!value) return '';
        const probe = (scope as HTMLElement).createDiv();
        probe.setCssProps({ color: value });
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        return resolved || value;
    }

    private seriesColors(): string[] {
        return [1, 2, 3, 4, 5, 6, 7, 8].map(i => this.getObsidianColor(`--aa-series-${i}`)).filter(Boolean);
    }

    /** Any CSS colour with a given opacity, resolved by the browser. */
    private withAlpha(color: string, alpha: number): string {
        const probe = this.containerEl.ownerDocument.body.createDiv();
        probe.setCssProps({ color });
        const rgb = getComputedStyle(probe).color;
        probe.remove();
        const parts = rgb.match(/[\d.]+/g);
        return parts && parts.length >= 3 ? `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})` : color;
    }

    private formatDayLabel(date: string): string {
        const [y, m, d] = date.split('-').map(part => parseInt(part, 10));
        const when = new Date(y || 1970, (m || 1) - 1, d || 1);
        if (!isZh()) return when.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
        const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][when.getDay()];
        return `${m} 月 ${d} 日 ${weekday}`;
    }

    // 金额格式化
    private formatAmount(n: number): string {
        return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    }

    private renderCategoryChart(canvas: HTMLCanvasElement, stats: MonthlyStats) {
        let labels: string[];
        let data: number[];

        if (this.selectedPrimaryCategory) {
            // Pies show positive spending only: transfers add nothing and a slice cannot be negative.
            const secondaries = Object.entries(stats.secondaryCategories[this.selectedPrimaryCategory] || {}).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
            labels = secondaries.map(([k]) => k);
            data = secondaries.map(([, v]) => v);
        } else {
            // Largest first, as in "Where it went", so a category has the same colour in both.
            const primaries = Object.entries(stats.categories).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
            labels = primaries.map(([k]) => k);
            data = primaries.map(([, v]) => v);
        }

        const textColor = this.getObsidianColor('--ap-label-2');

        new Chart(canvas, {
            type: 'doughnut',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: this.seriesColors(),
                    borderColor: this.getObsidianColor('--ap-page'),
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: (evt, elements) => {
                    const activeElement = (elements && elements.length > 0) ? elements[0] : null;
                    if (activeElement) {
                        const index = activeElement.index;
                        const label = labels[index];

                        // Check for Alt/Option key
                        const nativeEvent = evt.native as MouseEvent;
                        if (nativeEvent && (nativeEvent.altKey || nativeEvent.metaKey)) {
                            if (label) {
                                let fullLabel = label;
                                if (this.selectedPrimaryCategory) {
                                    // If we are in secondary view, construct full path
                                    fullLabel = `${this.selectedPrimaryCategory} / ${label}`;
                                }
                                new RenameCategoryModal(this.app, this.plugin, fullLabel, () => {
                                    void this.refresh();
                                }).open();
                            }
                            return;
                        }

                        if (label && !this.selectedPrimaryCategory) {
                            this.selectedPrimaryCategory = label;
                            void this.render();
                        }

                        if (!this.selectedPrimaryCategory && label) {
                            this.selectedPrimaryCategory = label;
                            void this.render();
                        }
                    }
                },
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: textColor,
                            boxWidth: 10,
                            font: { size: 12 }
                        }
                    }
                }
            }
        });
    }

    private renderPaymentMethodChart(canvas: HTMLCanvasElement, stats: MonthlyStats) {
        const methods = Object.entries(stats.paymentMethods).filter(([, v]) => v > 0);
        const labels = methods.map(([k]) => k);
        const data = methods.map(([, v]) => v);

        const textColor = this.getObsidianColor('--ap-label-2');

        new Chart(canvas, {
            type: 'pie',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: this.seriesColors(),
                    borderColor: this.getObsidianColor('--ap-page'),
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: textColor,
                            boxWidth: 10,
                            font: { size: 12 }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: (context) => {
                                const label = context.label || '';
                                const value = context.parsed || 0;
                                const total = (context.dataset.data).reduce((a, b) => a + b, 0);
                                const percentage = ((value / total) * 100).toFixed(1);
                                return `${label}: ${value.toFixed(2)} ${this.displayCurrency} (${percentage}%)`;
                            }
                        }
                    }
                }
            }
        });
    }

    private renderContributionChart(canvas: HTMLCanvasElement, stats: MonthlyStats) {
        // Since stats is aggregated, we can iterate transactions to sum by userId
        const userTotals: Record<string, number> = {};

        stats.transactions.forEach(t => {
            const uid = t.userId || 'default';
            // Try to map ID to name
            const user = this.plugin.settings.users.find(u => u.id === uid);
            const name = user ? user.name : 'Unknown';
            userTotals[name] = (userTotals[name] || 0) + spent(t);
        });

        const labels = Object.keys(userTotals);
        const data = Object.values(userTotals);

        // Use user colors if available
        const colors = labels.map(name => {
            const user = this.plugin.settings.users.find(u => u.name === name);
            if (user) return user.color;
            return this.getObsidianColor('--aa-series-8');
        });

        const textColor = this.getObsidianColor('--ap-label-2');

        new Chart(canvas, {
            type: 'pie',
            data: {
                labels: labels,
                datasets: [{
                    data: data,
                    backgroundColor: colors,
                    borderColor: this.getObsidianColor('--ap-page'),
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: {
                            color: textColor,
                            boxWidth: 10,
                            font: { size: 12 }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: (context) => {
                                const label = context.label || '';
                                const value = context.parsed || 0;
                                const total = (context.dataset.data).reduce((a, b) => a + b, 0);
                                const percentage = ((value / total) * 100).toFixed(1);
                                return `${label}: ${this.formatAmount(value)} ${this.plugin.settings.baseCurrency} (${percentage}%)`;
                            }
                        }
                    }
                }
            }
        });
    }

    private async renderTrendChart(card: HTMLElement, wrap: HTMLElement, allStats: MonthlyStats[]) {
        const canvas = wrap.createEl('canvas');
        const statsToRender = this.selectedUserId === 'all'
            ? allStats
            : allStats.filter(s => s.userId === this.selectedUserId || (!s.userId && this.selectedUserId === 'default'));
        const base = this.plugin.settings.baseCurrency;
        const target = this.displayCurrency;
        const unit = this.trendUnit;
        const viewed = `${this.currentDate.getFullYear()}-${String(this.currentDate.getMonth() + 1).padStart(2, '0')}`;

        // Totals per day of the viewed month, or per month, in the display currency.
        const totals: Record<string, number> = {};
        for (const s of statsToRender) {
            if (unit === 'day' && s.month !== viewed) continue;
            if (unit === 'month' && base === target) {
                totals[s.month] = (totals[s.month] || 0) + s.total;
                continue;
            }
            for (const record of s.transactions) {
                const value = base === target ? spent(record) : await this.plugin.fxService.convert(spent(record), base, target, record.date);
                const key = unit === 'day' ? record.date : s.month;
                totals[key] = (totals[key] || 0) + value;
            }
        }
        const today = new Date();
        const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        const points = unit === 'day' ? dailySeries(viewed, totals, todayKey) : monthlySeries(totals);
        if (!canvas.isConnected) return;

        const textColor = this.getObsidianColor('--ap-label-2');
        const gridColor = this.getObsidianColor('--ap-sep');
        const accentColor = this.getObsidianColor('--ap-accent');
        const restColor = this.getObsidianColor('--aa-series-8');
        const current = unit === 'day' ? todayKey : viewed;
        const label = (key: string) => unit === 'day'
            ? (isZh() ? `${parseInt(key.slice(5, 7), 10)} 月 ${parseInt(key.slice(8), 10)} 日` : new Date(`${key}T12:00:00`).toLocaleDateString('en', { month: 'short', day: 'numeric' }))
            : (isZh() ? `${key.slice(0, 4)} 年 ${parseInt(key.slice(5), 10)} 月` : new Date(`${key}-01T12:00:00`).toLocaleDateString('en', { year: 'numeric', month: 'short' }));

        const saved = this.trendRange?.unit === unit ? this.trendRange : null;
        const range = new RangeSelect({
            card,
            wrap,
            points,
            unit,
            label,
            // A real minus sign, matching the difference line.
            money: n => `${n < 0 ? '−' : ''}${this.formatAmount(Math.abs(n))} ${this.displayCurrency}`,
            colors: { band: this.withAlpha(accentColor, 0.12), edge: accentColor, cursor: textColor },
            initial: saved,
            onChange: picked => {
                this.trendRange = picked ? { unit, ...picked } : null;
                paint(!!picked);
            }
        });
        // With a range picked, the accent belongs to the range; today or the viewed month steps back.
        const paint = (picking: boolean) => {
            const ds = chart.data.datasets[0];
            if (!ds) return;
            ds.backgroundColor = points.map(p => p.key === current && !picking ? accentColor : this.withAlpha(restColor, 0.55));
            ds.borderColor = points.map(p => p.key === current && !picking ? accentColor : restColor);
            chart.update('none');
        };
        if (points.length >= 2) card.createDiv({ cls: 'ap-cap', text: tr('Click two bars, or drag across them, to compare.', '点两根柱子或横着拖一下，比较两个时间点。') });

        const chart = new Chart(canvas, {
            type: 'bar',
            data: {
                labels: points.map(p => unit === 'day' ? String(parseInt(p.key.slice(8), 10)) : p.key),
                datasets: [{
                    label: tr(`Spent (${this.displayCurrency})`, `支出金额 (${this.displayCurrency})`),
                    data: points.map(p => p.value),
                    // Today, or the month being viewed, is highlighted.
                    backgroundColor: points.map(p => p.key === current && !saved ? accentColor : this.withAlpha(restColor, 0.55)),
                    borderColor: points.map(p => p.key === current && !saved ? accentColor : restColor),
                    borderWidth: 1,
                    borderRadius: 3,
                    // One month of data should read as a bar, not a wall.
                    maxBarThickness: 48
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: this.reducedMotion() ? false : undefined,
                scales: {
                    y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: textColor } },
                    x: { grid: { display: false }, ticks: { color: textColor, autoSkip: true, maxRotation: 0 } }
                },
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { title: items => { const p = points[items[0]?.dataIndex ?? -1]; return p ? label(p.key) : ''; } } }
                }
            },
            plugins: [range.plugin()]
        });
        range.attach(chart);
    }

    private reducedMotion(): boolean {
        return this.containerEl.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ?? false;
    }

    private clearAllFilters() {
        this.searchQuery = '';
        this.selectedCats.clear();
        this.selectedPMs.clear();
    }

    /** `keepAllCategories` skips the category filter, for lists the reader picks a category from. */
    private getFilteredTransactions(stats: MonthlyStats, keepAllCategories = false): MonthlyStats {
        const tx = stats.transactions.filter(t => {
            const query = this.searchQuery.toLowerCase();
            const matched = this.searchQuery ? (
                t.description.toLowerCase().includes(query) ||
                t.category.toLowerCase().includes(query) ||
                t.amount.toString().includes(query)
            ) : true;
            if (!matched) return false;

            if (this.selectedCats.size > 0 && !keepAllCategories) {
                const primary = (t.category.split(/[/>:：]/)[0] || '其他支出').trim();
                if (!this.selectedCats.has(primary)) return false;
            }
            if (this.selectedPMs.size > 0) {
                const pm = t.paymentMethod || '未分类';
                if (!this.selectedPMs.has(pm)) return false;
            }
            return true;
        });

        const filtered: MonthlyStats = {
            month: stats.month,
            total: tx.reduce((s, t) => s + spent(t), 0),
            income: tx.reduce((s, t) => s + earned(t), 0),
            categories: {},
            secondaryCategories: {},
            dailyStats: {},
            paymentMethods: {},
            transactions: tx
        };

        for (const t of tx) {
            if (entryKind(t) === 'income') continue;
            const parts = t.category.split(/[/>:：]/);
            const primary = (parts[0] || '其他支出').trim() || '其他支出';
            const secondary = (parts[1] || '一般').trim() || '一般';

            filtered.categories[primary] = (filtered.categories[primary] || 0) + spent(t);

            if (!filtered.secondaryCategories[primary]) filtered.secondaryCategories[primary] = {};
            filtered.secondaryCategories[primary][secondary] = (filtered.secondaryCategories[primary][secondary] || 0) + spent(t);

            filtered.dailyStats[t.date] = (filtered.dailyStats[t.date] || 0) + spent(t);

            const pm = t.paymentMethod || '未分类';
            filtered.paymentMethods[pm] = (filtered.paymentMethods[pm] || 0) + spent(t);
        }

        return filtered;
    }

    private makeCellEditable(cell: HTMLElement, tx: TransactionRecord, field: keyof TransactionRecord) {
        if (cell.querySelector('input') || cell.querySelector('select')) return;
        // Where the actions column is hidden (a phone, a narrow pane) a tap opens the editor instead; a double tap
        // must not also start an inline edit that saves on blur.
        if ((cell.closest('tr')?.querySelector('.action-cell') as HTMLElement | null)?.offsetParent === null) return;

        // Restore the cell as it was drawn (badge, twin pill and all), but edit only the stored value.
        const drawn = Array.from(cell.childNodes);
        const restore = () => { cell.empty(); cell.append(...drawn); };
        cell.empty();

        const input = cell.createEl('input', {
            cls: 'inline-edit-input',
            attr: { value: String(tx[field] ?? '') }
        });
        input.focus();

        let done = false;
        const saveChanges = async () => {
            // Enter saves and then the blur fires; save once.
            if (done) return;
            done = true;
            const newValue = input.value;
            const updatedTx = { ...tx };

            if (field === 'amount') {
                const typed = readAmountInput(newValue);
                if (newValue.trim() && typed === null) {
                    new Notice(amountHint(), 7000);
                    restore();
                    return;
                }
                updatedTx.amount = typed || tx.amount;
                updatedTx.baseAmount = updatedTx.amount * (tx.rate || 1);
            } else if (field === 'description') {
                updatedTx.description = newValue || tx.description;
            } else if (field === 'category') {
                updatedTx.category = newValue || tx.category;
            } else if (field === 'paymentMethod') {
                updatedTx.paymentMethod = newValue || tx.paymentMethod;
            }

            if (JSON.stringify(tx) !== JSON.stringify(updatedTx)) {
                try {
                    await this.plugin.dataService.updateTransaction(tx, updatedTx);
                } catch (error) {
                    new Notice((error as Error).message, 7000);
                }
                await this.refresh();
            } else restore();
        };

        input.onkeydown = (e) => {
            if (isImeKey(e)) return;
            if (e.key === 'Enter') {
                void saveChanges();
            } else if (e.key === 'Escape') {
                input.onblur = null;
                restore();
            }
        };

        input.onblur = () => {
            void saveChanges();
        };
    }
}


