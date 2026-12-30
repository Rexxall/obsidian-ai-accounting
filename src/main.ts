import { Modal, Notice, Plugin, Setting, TFile, getLinkpath, TFolder, TAbstractFile, arrayBufferToBase64, WorkspaceLeaf, normalizePath } from 'obsidian';
import { DEFAULT_SETTINGS, AccountingSettings, AccountingSettingTab } from "./settings";
import { FXService } from "./services/FXService";
import { ManualRateModal, MissingRate } from "./modals/ManualRateModal";
import { AIService } from "./services/AIService";
import { DataService } from "./services/DataService";
import { DashboardView, VIEW_TYPE_DASHBOARD } from "./DashboardView";

import { ReviewImportModal } from "./modals/ReviewImportModal";
import { migrateSettings } from './services/migrate';
import { recurringDrafts } from "./services/planning";
import { TransactionRecord } from "./services/DataService";
import { CategoryQuestion, ChatImage, TRANSFER_CATEGORY, TransactionData, failureMessage } from "./services/AIService";
import { ReviewSource } from "./modals/ReviewImportModal";
import { IMAGE_TYPES, MAX_NOTE_IMAGES, embeddedImageLinks } from "./services/embeds";
import { defaultLedgerNames, monthOf, monthPath, rewriteLinkTargets } from "./services/ledgerFiles";
import { PendingDraft } from "./settings";
import { TaskProgress } from "./ai/progress";
import { AiError, createAiClient } from "./ai/kit";
import { moveKeys } from "./services/migrate";
import { localDay, readDataFile, setAside } from "./services/dataFile";
import { isZh, tr } from "./i18n";
import { decodeStatement, readStatement } from "./services/statement";
import { Origin, fromHistory, learn } from "./services/categorize";
import { applyChanges, draftRowsToSave, entryKind, flippedTwin, guessIncomeCategory, matchTwins, incomeCategories, maybeEntered, noteChanges, rowKeys, sameEntry, statementIds, withDraftIds, type RowChange } from "./services/ledger";
import { registerBasesViewWhenReady } from "./basesSupport";
import { LEDGER_VIEW_ID, ledgerViewRegistration } from "./LedgerBasesView";
import { withCssClass } from "./services/noteClass";
import type { AiClient } from "./vendor/rex-ai-kit/index";

async function sha256(text: string): Promise<string> {
	return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, '0')).join('');
}

const OLD_PLUGIN_ID = 'ai-accounting-plugin';

/** What a Flip carries into the second reading: the rows as first shown, as edited, and the AI's suggestions by row. */
type FlipCarry = { changes: Map<string, RowChange>; suggested: Map<string, string> };

export default class AccountingPlugin extends Plugin {
	private processingFiles = new Set<string>();
	settings: AccountingSettings;
	fxService: FXService;
	aiService: AIService;
	/** Shared AI layer: providers, Keychain keys, model lists. */
	ai: AiClient;
	dataService: DataService;
	/** data.json is there but could not be read: the defaults in memory must not replace it unseen. */
	private dataUnreadable = false;
	private settingTab: AccountingSettingTab | null = null;

	async onload() {
		await this.loadSettings();

		this.fxService = new FXService(this.app, this.manifest.dir!);
		this.ai = createAiClient(this.app.secretStorage, this.settings.modelCache);
		this.aiService = new AIService(this.settings, this.ai);
		this.dataService = new DataService(this.app, this.settings, this.fxService);


		this.registerView(
			VIEW_TYPE_DASHBOARD,
			(leaf) => new DashboardView(leaf, this)
		);
		registerBasesViewWhenReady(this, LEDGER_VIEW_ID, () => ledgerViewRegistration(this));

		// Magic Folder(s) Listener. Obsidian also fires 'create' for every existing file while the vault
		// loads, so listen only after layout is ready; leftover inbox files are handled by "Scan Magic Inbox Now".
		this.app.workspace.onLayoutReady(() => this.registerEvent(
			this.app.vault.on('create', (file: TAbstractFile) => {
				if (!(file instanceof TFile)) return;

				// Check default magic folder
				if (this.settings.magicFolderPath && file.path.startsWith(this.settings.magicFolderPath.replace(/\/$/, '') + '/')) {
					void this.processMagicFile(file);
					return;
				}

				// Check user dedicated inbox folders
				for (const user of this.settings.users) {
					if (user.inboxFolder && file.path.startsWith(user.inboxFolder.replace(/\/$/, '') + '/')) {
						void this.processMagicFile(file);
						return;
					}
				}
			})
		));

		this.addCommand({
			id: 'scan-magic-inbox',
			name: tr('Scan inbox now', '立即扫描收件箱'),
			callback: () => void this.scanInbox()
		});

		this.addCommand({
			id: 'open-accounting-dashboard',
			name: tr('Open dashboard', '打开账本'),
			callback: () => void this.activateView()
		});

		this.addCommand({
			id: 'process-current-note',
			name: tr('Read the current note into the ledger', '识别当前笔记并记账'),
			callback: () => void this.processCurrentNote()
		});

		this.addCommand({
			id: 'open-dashboard-new-pane',
			name: tr('Open dashboard in a new pane', '在新窗格打开账本'),
			callback: () => void this.openNewDashboard()
		});

		this.addCommand({
			id: 'regenerate-all-visuals',
			name: tr('Regenerate charts in all monthly reports', '重新生成所有月报的图表'),
			callback: async () => {
				const folder = this.app.vault.getAbstractFileByPath(this.settings.financeFolderPath);
				if (!(folder instanceof TFolder)) {
					new Notice(tr('Ledger folder not found.', '找不到账本文件夹。'));
					return;
				}

				const files: TFile[] = [];
				for (const f of folder.children) if (f instanceof TFile && this.dataService.ledgerMonth(f) !== null && await this.dataService.isLedger(f)) files.push(f);

				new Notice(tr(`Updating charts in ${files.length} monthly reports…`, `正在更新 ${files.length} 份月报的图表…`));

				for (const file of files) {
					await this.dataService.updateMonthlyFileVisuals(file);
				}

				new Notice(tr('Charts updated in every monthly report.', '月报图表已全部更新。'));
			}
		});

		this.addCommand({
			id: 'rename-monthly-ledgers',
			name: tr('Rename monthly ledgers so they do not clash with monthly notes', '给月账本改名，不再和月记同名'),
			callback: () => void this.renameBareLedgers()
		});

		this.addCommand({
			id: 'import-statement',
			name: tr('Import a bank or payment app statement (CSV)', '导入银行或支付软件账单（CSV）'),
			callback: () => this.pickStatement()
		});

		this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
			if (!(file instanceof TFile) || !['csv', 'tsv', 'txt'].includes(file.extension.toLowerCase())) return;
			menu.addItem(item => item
				.setTitle(tr('Accounting: import this statement', '记账：导入这份账单'))
				.setIcon('coins')
				.onClick(async () => this.importStatement(file.name, await this.app.vault.readBinary(file))));
		}));

		this.addCommand({
			id: 'add-recurring-expenses',
			name: tr("Add this month's recurring expenses", '添加本月固定支出'),
			callback: () => void this.addRecurringForMonth()
		});

		this.addCommand({
			id: 'sync-historical-to-daily-journal',
			name: tr('Copy past transactions to daily notes', '把历史账目同步到日记'),
			callback: async () => {
				await this.syncHistoricalToDailyJournal();
			}
		});

		this.registerEvent(
			this.app.workspace.on('editor-menu', (menu, editor, view) => {
				menu.addItem((item) => {
					item
						.setTitle(tr('Accounting: read this note', '记账：识别这篇笔记'))
						.setIcon('coins')
						.onClick(async () => {
							await this.processCurrentNote();
						});
				});
			})
		);

		this.settingTab = new AccountingSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.addRibbonIcon('pie-chart', tr('Open accounting dashboard', '打开记账面板'), () => {
			void this.activateView();
		});

		this.registerObsidianProtocolHandler('ai-accounting', async (params) => {
			if (params.action === 'dashboard-new-tab') {
				const leaf = this.app.workspace.getLeaf('tab');
				await leaf.setViewState({
					type: VIEW_TYPE_DASHBOARD,
					active: true,
				});
				void this.app.workspace.revealLeaf(leaf);
			} else {
				await this.activateView();
			}
		});
	}

	/**
	 * Makes sure every currency and date has a rate, asking for the ones that cannot be fetched. False when cancelled.
	 * With the members the rows go to, also into the currency of each ledger that keeps an earlier report currency.
	 */
	async ensureRates(rows: { currency: string; date: string }[], userIds: (string | undefined)[] = []): Promise<boolean> {
		const targets = new Map([[this.settings.baseCurrency, rows]]);
		for (const userId of userIds) for (const month of new Set(rows.map(row => row.date.slice(0, 7)))) {
			const own = await this.dataService.currencyOfMonth(month, userId);
			if (own !== this.settings.baseCurrency) targets.set(own, [...targets.get(own) ?? [], ...rows.filter(row => row.date.startsWith(month))]);
		}
		for (const [target, needed] of targets) if (!(await this.ensureRatesInto(target, needed))) return false;
		return true;
	}

	/** One typed rate for each currency that has none, used for every listed entry without a rate. */
	async enterMissingRates(rows: { noRate?: string; date: string }[]): Promise<void> {
		const base = this.settings.baseCurrency;
		const dates = new Map<string, Set<string>>();
		for (const row of rows) if (row.noRate) dates.set(row.noRate, (dates.get(row.noRate) ?? new Set()).add(row.date));
		const missing = [...dates].map(([currency, days]) => ({ currency, date: [...days].sort().pop() ?? '', hint: this.fxService.lastKnownRate(currency, base) }));
		const rates = missing.length ? await new ManualRateModal(this.app, missing, base).ask() : null;
		if (!rates) return;
		for (const [i, { currency }] of missing.entries()) for (const date of dates.get(currency) ?? []) await this.fxService.setManualRate(currency, base, date, rates[i] ?? 0);
		this.refreshDashboards();
	}

	private async ensureRatesInto(base: string, rows: { currency: string; date: string }[]): Promise<boolean> {
		const missing: MissingRate[] = [];
		const seen = new Set<string>();
		for (const row of rows) {
			const key = `${row.currency}|${row.date}`;
			if (seen.has(key)) continue;
			seen.add(key);
			if (await this.fxService.tryExchangeRate(row.currency, base, row.date) === null) {
				missing.push({ currency: row.currency, date: row.date, hint: this.fxService.lastKnownRate(row.currency, base) });
			}
		}
		if (missing.length === 0) return true;
		const rates = await new ManualRateModal(this.app, missing, base).ask();
		if (!rates) return false;
		for (const [i, m] of missing.entries()) await this.fxService.setManualRate(m.currency, base, m.date, rates[i] ?? 0);
		return true;
	}

	/**
	 * Write reviewed rows to the monthly ledgers (and daily notes when enabled).
	 * Each row keeps a stable ID, so writing the same rows again adds nothing.
	 * Null when the user cancels entering a missing exchange rate; nothing is written then.
	 */
	async saveTransactions(rows: TransactionData[], userId: string, idFor: (row: TransactionData, index: number) => string): Promise<string[] | null> {
		if (!(await this.ensureRates(rows, [userId]))) return null;
		const batches: Record<string, TransactionRecord[]> = {};
		const dailyMap: Record<string, TransactionRecord[]> = {};
		for (const [index, data] of rows.entries()) {
			const baseAmount = await this.fxService.convert(data.amount, data.currency, this.settings.baseCurrency, data.date);
			const rate = await this.fxService.getExchangeRate(data.currency, this.settings.baseCurrency, data.date);
			const record: TransactionRecord = { ...data, id: data.id || idFor(data, index), baseAmount, rate };
			(batches[data.date.slice(0, 7)] ??= []).push(record);
			(dailyMap[data.date] ??= []).push(record);
		}
		const months = Object.keys(batches).sort((a, b) => b.localeCompare(a));
		for (const month of months) await this.dataService.appendBatchToMonthlyReport(month, batches[month] || [], userId);
		if (this.settings.dailyJournalEnabled) {
			for (const date of Object.keys(dailyMap).sort()) await this.dataService.appendToDailyNote(date, dailyMap[date] || [], userId);
		}
		return months;
	}

	/** Recurring expenses of this month that are not in the ledger yet, checked in the review dialog first. */
	async addRecurringForMonth(month = this.getCurrentYearMonth()) {
		const stats = await this.dataService.getAllData();
		const known = new Set(stats.flatMap(s => s.transactions.map(t => t.id)).filter((id): id is string => !!id));
		const drafts = recurringDrafts(this.settings.recurring, month, known);
		if (drafts.length === 0) {
			new Notice(this.settings.recurring.some(r => r.enabled) ? tr(`Recurring expenses for ${month} are all entered.`, `${month} 的固定支出都已入账。`) : tr('No recurring expenses yet. Add them in settings → Recurring expenses.', '还没有固定支出。可在设置 → 固定支出里添加。'));
			return;
		}
		const userId = this.settings.currentUser || this.settings.users[0]?.id || 'default';
		const userName = this.settings.users.find(u => u.id === userId)?.name || '';
		const reviewed = await new ReviewImportModal(this.app, drafts, userName, tr(`${month} recurring`, `${month} 固定支出`), {}, tr('Recurring draft', '固定支出草稿')).review();
		if (!reviewed?.length) return;
		try {
			if (!(await this.saveTransactions(reviewed, userId, row => row.id || ''))) return;
		} catch (error) {
			new Notice((error as Error).message, 7000);
			return;
		}
		new Notice(tr(`Entered ${reviewed.length} recurring expense(s).`, `已入账 ${reviewed.length} 笔固定支出。`));
		this.refreshDashboards();
	}

	private async syncHistoricalToDailyJournal() {
		if (!this.settings.dailyJournalEnabled) {
			new Notice(tr('Turn on "Copy to daily notes" in settings first.', '请先在设置里打开“同步到日记”。'));
			return;
		}
		const notice = new Notice(tr('Copying past entries to daily notes…', '开始同步历史账目到日记...'), 0);
		const stats = await this.dataService.getAllData();
		const dailyMap: Record<string, TransactionRecord[]> = {};
		let total = 0;
		let noRate = 0;
		for (const s of stats) {
			for (const tx of s.transactions) {
				if (tx.noRate) { noRate++; continue; }
				const d = (tx.date || '').slice(0, 10);
				if (!d) continue;
				if (!dailyMap[d]) dailyMap[d] = [];
				dailyMap[d].push(tx);
				total += 1;
			}
		}
		const dates = Object.keys(dailyMap).sort((a, b) => a.localeCompare(b));
		for (const d of dates) {
			const txs = dailyMap[d] || [];
			if (txs.length > 0) {
				await this.dataService.appendToDailyNote(d, txs);
			}
		}
		notice.hide();
		new Notice(tr(`Done: ${total} entries over ${dates.length} days.`, `同步完成，共处理 ${total} 条交易，涉及 ${dates.length} 天。`));
		if (noRate) new Notice(tr(`${noRate} entries have no exchange rate yet and were not copied. Enter the rate in the dashboard, then copy again.`, `${noRate} 笔还没有汇率，没有同步。请先在账本里填汇率，再同步一次。`), 10000);
	}

	async activateView() {
		const { workspace } = this.app;

		let leaf: WorkspaceLeaf | null = null;
		const leaves = workspace.getLeavesOfType(VIEW_TYPE_DASHBOARD);

		if (leaves.length > 0) {
			leaf = leaves[0] as WorkspaceLeaf;
		} else {
			// 在主笔记区域（Root Split）新建一个标签页
			leaf = workspace.getLeaf('tab');
			await leaf.setViewState({
				type: VIEW_TYPE_DASHBOARD,
				active: true,
			});
		}

		if (leaf) {
			void workspace.revealLeaf(leaf);
		}
	}

	async openNewDashboard() {
		const { workspace } = this.app;

		// Create a new leaf (split pane)
		const leaf = workspace.getLeaf('split');

		await leaf.setViewState({
			type: VIEW_TYPE_DASHBOARD,
			active: true,
		});

		void workspace.revealLeaf(leaf);
	}

	async scanInbox() {
		const folder = this.app.vault.getAbstractFileByPath(this.settings.magicFolderPath);
		if (folder instanceof TFile) {
			await this.processMagicFile(folder);
		} else if (folder) {
			// It's a folder, iterate its children
			const files = folder instanceof TFolder ? folder.children : [];
			for (const file of files) {
				if (file instanceof TFile) {
					await this.processMagicFile(file);
				}
			}
			new Notice(tr('Scan complete.', '扫描完成。'));
		} else {
			new Notice(tr(`Inbox folder not found: ${this.settings.magicFolderPath}`, `找不到收件箱文件夹：${this.settings.magicFolderPath}`));
		}
	}

	async processCurrentNote() {
		const file = this.app.workspace.getActiveFile();
		if (file) {
			await this.processMagicFile(file, false, true);
		} else {
			new Notice(tr('Open a note first.', '请先打开一篇笔记。'));
		}
	}

	async processMagicFile(file: TFile, shouldArchive: boolean = true, appendToArchiveMonthly: boolean = false) {
		const processingPath = file.path;
		if (this.processingFiles.has(processingPath)) return;
		const ext = file.extension.toLowerCase();
		const isImage = ext in IMAGE_TYPES;
		if (!isImage && !['md', 'txt'].includes(ext)) return;
		this.processingFiles.add(processingPath);
		try {
			const text = isImage ? '' : await this.app.vault.read(file);
			// An image file is sent as it is; a note goes with the images it embeds.
			const imageFiles = isImage ? [file] : this.embeddedImages(file, text);
			const images: ChatImage[] = [];
			for (const image of imageFiles) images.push({ data: arrayBufferToBase64(await this.app.vault.readBinary(image)), mimeType: IMAGE_TYPES[image.extension.toLowerCase()] ?? 'image/jpeg' });
			const hash = await sha256([text, ...images.map(image => image.data)].join('\n'));
			// The same receipt reuses its draft instead of being sent to the AI again.
			// Only a draft for the same member: two members can drop the same receipt in their own inboxes.
			const owner = this.determineUserForFile(file, text);
			let draft = this.settings.drafts.find(d => d.hash === hash && d.userId === owner);
			// Reading the open note keeps it where it is, also later when the draft is confirmed from the dashboard.
			if (draft && !shouldArchive && draft.archive) { draft.archive = false; await this.saveSettings(); }
			if (!draft) {
				const userId = owner;
				const rows = await this.recognize(file.name, text, images,
					() => void this.processMagicFile(file, shouldArchive, appendToArchiveMonthly));
				if (!rows) return;
				if (rows.length === 0) {
					new Notice(tr(`No transactions found in ${file.name}. The file was left as it is.`, `${file.name} 里没有找到交易，文件保持原样。`));
					return;
				}
				// Two members' drafts of the same receipt get their own ids, so entering or discarding one leaves the other.
				let id = hash.slice(0, 16);
				for (let n = 2; this.settings.drafts.some(d => d.id === id); n++) id = `${hash.slice(0, 16)}-${n}`;
				draft = {
					id, source: file.name, sourcePath: file.path, hash, userId, kind: isImage ? 'image' : 'text',
					archive: shouldArchive, appendArchive: appendToArchiveMonthly && !isImage, createdAt: new Date().toISOString(), rows
				};
				this.settings.drafts.push(draft);
				await this.saveSettings();
				this.refreshDashboards();
			}
			// A draft the inbox made for this file may say "archive it"; reading the open note never moves or trashes it.
			await this.reviewDraft(draft, !shouldArchive);
		} catch (error) {
			console.error('AI Accounting: could not process the file.', error);
			new Notice(tr(`Not finished: ${(error as Error).message}. The original file is kept.`, `处理未完成：${(error as Error).message}。原始文件已保留。`), 8000);
		} finally {
			this.processingFiles.delete(processingPath);
		}
	}

	/** The fingerprint a draft is made under: the text and the images it sends. */
	private async sourceHash(file: TFile): Promise<string> {
		const isImage = file.extension.toLowerCase() in IMAGE_TYPES;
		const text = isImage ? '' : await this.app.vault.read(file);
		const imageFiles = isImage ? [file] : this.embeddedImages(file, text, false);
		const data: string[] = [];
		for (const image of imageFiles) data.push(arrayBufferToBase64(await this.app.vault.readBinary(image)));
		return sha256([text, ...data].join('\n'));
	}

	/** Image files a note embeds, resolved from its folder; at most MAX_NOTE_IMAGES, with a notice when more are left out. */
	embeddedImages(note: TFile, text: string, notify = true): TFile[] {
		const files: TFile[] = [];
		for (const link of embeddedImageLinks(text)) {
			const target = this.app.metadataCache.getFirstLinkpathDest(link, note.path) ?? this.app.vault.getFileByPath(normalizePath(link));
			if (target && !files.includes(target)) files.push(target);
		}
		if (notify && files.length > MAX_NOTE_IMAGES) new Notice(tr(`${note.name} embeds ${files.length} images; the first ${MAX_NOTE_IMAGES} are read.`, `${note.name} 里有 ${files.length} 张图片，只读前 ${MAX_NOTE_IMAGES} 张。`));
		return files.slice(0, MAX_NOTE_IMAGES);
	}

	/** Asks for a statement file from outside the vault; a CSV inside the vault is imported from its file menu. */
	private pickStatement() {
		const input = activeDocument.body.createEl('input', { attr: { type: 'file', accept: '.csv,.tsv,.txt,text/csv' }, cls: 'aa-hidden-input' });
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			input.remove();
			if (file) void file.arrayBuffer().then(bytes => this.importStatement(file.name, bytes));
		});
		input.click();
	}

	/**
	 * Reads a statement on this device, files each row by how the same shop was filed before, asks the AI service only
	 * about the rows left over, and opens the review. Nothing is written until the review is confirmed.
	 */
	async importStatement(name: string, bytes: ArrayBuffer, flip = false, carry?: FlipCarry) {
		const statement = readStatement(decodeStatement(bytes), this.settings.defaultInputCurrency, '', { flip });
		if (!statement.rows.length && !statement.incomeRows.length) {
			new Notice(tr(`No transactions found in ${name}. Export the statement as CSV with a date and an amount column.`, `${name} 里没找到交易。请导出带日期和金额两列的 CSV 账单。`), 8000);
			return;
		}

		const history = (await this.dataService.getAllData()).flatMap(month => month.transactions.map(tx => ({ description: tx.description, category: tx.category })));
		const memory = learn(history);
		const origins: (Origin | 'income')[] = [];
		// The same shop can be filed as spending once and income another time; each side only learns from its own kind.
		const pastAs = (description: string, income: boolean) => {
			const known = fromHistory(description, memory);
			return known && (entryKind({ category: known }) === 'income') === income ? known : null;
		};
		const rows: TransactionData[] = statement.rows.map((row, index) => {
			const known = row.hint === TRANSFER_CATEGORY ? `${TRANSFER_CATEGORY} / ${tr('Own accounts', '自己账户之间')}` : pastAs(row.description, false);
			origins[index] = known ? 'history' : 'none';
			return { date: row.date, description: row.description, category: known ?? '', amount: row.amount, currency: row.currency, paymentMethod: row.paymentMethod };
		});
		// Income rows follow the spending, filed by history or by their wording, and are entered only when chosen.
		const incomeNames = incomeCategories(this.settings.incomeCategoriesText);
		const leftOut = new Set<number>();
		for (const row of statement.incomeRows) {
			const known = pastAs(row.description, true);
			if (!this.settings.importIncome) leftOut.add(rows.length);
			origins[rows.length] = known ? 'history' : 'income';
			rows.push({ date: row.date, description: row.description, category: known ?? guessIncomeCategory(`${row.description} ${row.hint}`, incomeNames), amount: row.amount, currency: row.currency, paymentMethod: row.paymentMethod });
		}

		let aiNote = '';
		// Each row's name across Flips, from the rows as read (before anything the person changed is put back).
		const spending = statement.rows.length;
		const isIncomeRow = (i: number) => i >= spending;
		const keys = rowKeys([...statement.rows, ...statement.incomeRows], isIncomeRow, flip);
		let carried: Map<number, boolean> = new Map();
		if (carry) {
			// Read again after Flip: keep what the person changed in the review and the AI's earlier suggestions; ask nothing new.
			const applied = applyChanges(rows, keys, carry.changes, isIncomeRow);
			rows.splice(0, rows.length, ...applied.rows);
			carried = applied.removed;
			rows.forEach((row, i) => {
				const before = carry.suggested.get(keys[i] ?? '');
				// A suggestion the person cleared stays cleared.
				const cleared = carry.changes.get(keys[i] ?? '')?.category === '';
				if (origins[i] === 'none' && !row.category && before && !cleared) { row.category = before; origins[i] = 'ai'; }
			});
			if (origins.some(o => o === 'none')) aiNote = tr('Read the other way round. Rows that are now spending are left for you; nothing was sent to AI again.', '已反转。变成支出的几笔留给你选，没有再发给 AI。');
		}
		const questions: CategoryQuestion[] = carry ? [] : statement.rows.flatMap((row, i) => origins[i] === 'none' && !row.localOnly ? [{ i, text: row.description, amount: row.amount, currency: row.currency, ...(row.hint ? { hint: row.hint } : {}) }] : []);
		if (questions.length && this.aiService.services(false).length) {
			const progress = new TaskProgress(tr(`Filing ${questions.length} rows from ${name}`, `给 ${name} 的 ${questions.length} 笔分类`), 'aa');
			progress.step(tr('Asking for categories…', '请 AI 建议分类…'), 1, 2);
			try {
				const suggested = await this.aiService.suggestCategories(questions, memory.categories.filter(category => entryKind({ category }) !== 'income'), {
					signal: progress.signal,
					onAttempt: service => progress.step(tr(`Waiting for ${service}…`, `等待 ${service} 回复…`), 2, 2)
				});
				for (const [i, category] of suggested) {
					const row = rows[i];
					if (row && !row.category) { row.category = category; origins[i] = 'ai'; }
				}
				progress.close();
			} catch (error) {
				if (progress.cancelled || (error instanceof AiError && error.kind === 'aborted')) aiNote = tr('AI suggestions were cancelled.', '已取消 AI 建议。');
				else { progress.close(); aiNote = `${tr('No AI suggestions:', '没拿到 AI 建议：')} ${failureMessage(error)}`; }
			}
		} else if (questions.length) {
			aiNote = tr('No AI service is set up, so the rest are left for you.', '没设置 AI 服务，剩下的留给你选。');
		}

		const count = (origin: Origin | 'income') => origins.filter(o => o === origin).length;
		const sourceName = { alipay: tr('Alipay', '支付宝'), wechat: tr('WeChat Pay', '微信支付'), bank: tr('Bank', '银行'), card: tr('Card', '信用卡'), generic: 'CSV' }[statement.source];
		const summary = [
			tr(`${sourceName} statement · ${statement.rows.length} to enter`, `${sourceName}账单 · ${statement.rows.length} 笔待入账`),
			...(count('history') ? [tr(`Filed as before in your ledger: ${count('history')}`, `按你以前的记账分类：${count('history')} 笔`)] : []),
			...(count('ai') ? [tr(`Suggested by AI, marked below: ${count('ai')}`, `AI 建议（下面有标记）：${count('ai')} 笔`)] : []),
			...(count('none') ? [tr(`For you to choose: ${count('none')}`, `等你选：${count('none')} 笔`)] : []),
			...(statement.income ? [this.settings.importIncome
				? tr(`Income, entered with the rest: ${statement.income}`, `收入，一起入账：${statement.income} 笔`)
				: tr(`Income, listed but left out: ${statement.income} (enter them below)`, `收入，列出但默认不入：${statement.income} 笔（可在下面一键入账）`)] : []),
			...(statement.skipped ? [tr(`Closed, failed or unreadable rows left out: ${statement.skipped}`, `关闭、失败或读不出的：${statement.skipped} 笔`)] : []),
			...(aiNote ? ['', aiNote] : [])
		].join('\n');

		const userId = this.settings.currentUser || this.settings.users[0]?.id || 'default';
		const userName = this.settings.users.find(u => u.id === userId)?.name || '';
		const suggested = new Map(rows.flatMap((row, i) => origins[i] === 'ai' ? [[i, row.category] as [number, string]] : []));
		const suggestedByKey = new Map([...(carry?.suggested ?? []), ...[...suggested].map(([i, category]) => [keys[i] ?? '', category] as [string, string])]);
		// An entry an earlier version saved with the other sign is corrected by this row, not repeated beside it.
		const userLedger = (await this.dataService.getAllData()).filter(s => (s.userId ?? 'default') === userId).flatMap(s => s.transactions);
		const twins = matchTwins(rows, userLedger);
		// Rows that may already be in this member's ledger start left out; the review says why.
		const duplicates = await this.findDuplicates(rows, userId);
		for (const i of twins.keys()) duplicates.delete(i);
		for (const i of duplicates.keys()) leftOut.add(i);
		// What the person decided in an earlier review of this statement wins over the defaults.
		for (const [i, out] of carried) { if (out) leftOut.add(i); else leftOut.delete(i); }
		// The rows as this review shows them, so a Flip can tell what the person changed here.
		const shown = rows.map((row, i) => ({ ...row, removed: leftOut.has(i) }));
		// Each row carries its place, so a correction shown on a row is applied to that row's entry only.
		const reviewed = await new ReviewImportModal(this.app, rows.map((row, i) => ({ ...row, reviewRow: i })), userName, name, { text: summary }, tr('Statement draft', '账单草稿'), {
			duplicates,
			replaces: new Map([...twins].map(([i, tx]) => [i, `${tx.amount > 0 ? '+' : ''}${tx.amount} ${tx.currency}`])),
			// The person says it is another purchase's refund: the row is entered as new and the old entry stays.
			onSeparate: index => { twins.delete(index); },
			suggested,
			leftOut,
			// One signed amount column: if spending and money in came out the wrong way round, read it again flipped.
			...(statement.signed ? { onFlip: (edited: (TransactionData & { removed?: boolean })[]) => {
				void this.importStatement(name, bytes, !flip, { changes: noteChanges(carry?.changes ?? new Map<string, RowChange>(), keys, shown, edited, isIncomeRow), suggested: suggestedByKey });
			} } : {})
		}).review();
		if (!reviewed?.length) return;
		// Only entries the review showed as corrected are rewritten, each once; any other row is entered as new.
		// A row whose amount was changed in the review no longer matches and is entered as new.
		const placeOf = (row: TransactionData) => (row as TransactionData & { reviewRow?: number }).reviewRow;
		const fixes = reviewed.flatMap(row => {
			const at = placeOf(row);
			const twin = at === undefined ? undefined : twins.get(at);
			return twin && flippedTwin(row, twin) ? [{ twin, row }] : [];
		});
		const fresh = reviewed.filter(row => !fixes.some(fix => fix.row === row)).map(({ reviewRow: _place, ...row }: TransactionData & { reviewRow?: number }) => row);
		// New rows first: a missing exchange rate can still cancel everything before an entry is rewritten.
		try {
			const ids = statementIds(fresh, new Set(userLedger.map(tx => tx.id).filter((id): id is string => !!id)));
			if (fresh.length && !(await this.saveTransactions(fresh, userId, (_row, index) => ids[index]!))) return;
		} catch (error) {
			new Notice((error as Error).message, 7000);
			return;
		}
		let corrected = 0;
		for (const { twin, row } of fixes) {
			try {
				await this.dataService.updateTransaction(twin, { ...twin, amount: Number(row.amount), baseAmount: twin.amount ? twin.baseAmount * (Number(row.amount) / twin.amount) : twin.baseAmount, category: row.category || twin.category, paymentMethod: row.paymentMethod || twin.paymentMethod });
				corrected++;
			} catch (error) {
				new Notice(tr(`Could not correct ${twin.date} ${twin.description}: ${(error as Error).message}`, `没能改正 ${twin.date} ${twin.description}：${(error as Error).message}`), 10000);
			}
		}
		const fixesDone = corrected;
		new Notice(tr(`Entered ${fresh.length} transaction(s) from ${name}${fixesDone ? `; corrected ${fixesDone} entered the other way round before` : ''}.`, `已从 ${name} 入账 ${fresh.length} 笔${fixesDone ? `，改正之前记反的 ${fixesDone} 笔` : ''}。`));
		this.refreshDashboards();
	}

	/** Sends the input to the AI with a progress notice. Null when cancelled or failed (the notice offers Retry). */
	private async recognize(name: string, text: string, images: ChatImage[], retry: () => void): Promise<TransactionData[] | null> {
		const progress = new TaskProgress(tr(`Reading ${name}`, `识别 ${name}`), 'aa');
		progress.step(tr('Preparing…', '准备中…'), 1, 3);
		try {
			const rows = await this.aiService.processInput(text, images, {
				signal: progress.signal,
				onAttempt: (service, index, total) => progress.step(total > 1
					? tr(`Waiting for ${service} (service ${index} of ${total})…`, `等待 ${service} 回复（第 ${index}/${total} 个服务）…`)
					: tr(`Waiting for ${service}…`, `等待 ${service} 回复…`), 2, 3)
			});
			progress.step(tr('Making the draft…', '整理草稿…'), 3, 3);
			progress.close();
			return rows;
		} catch (error) {
			if (progress.cancelled || (error instanceof AiError && error.kind === 'aborted')) return null;
			// Without a service there is nothing to retry; the next step is the settings.
			const setup = error instanceof AiError && (error.detail === 'no-service' || error.detail === 'no-vision' || error.kind === 'no-key');
			if (setup) progress.fail(failureMessage(error), () => this.openSettings(), tr('Open settings', '打开设置'));
			else progress.fail(failureMessage(error), retry);
			return null;
		}
	}

	/** Same date, currency and amount as a row already in the ledger: index → that row's description. */
	async findDuplicates(rows: TransactionData[], userId?: string): Promise<Map<number, string>> {
		const found = new Map<number, string>();
		// Only the ledgers of the member the rows go to: the same purchase by two people is two purchases.
		const existing = (await this.dataService.getAllData()).filter(s => !userId || (s.userId ?? 'default') === userId).flatMap(s => s.transactions);
		rows.forEach((row, index) => {
			// Another entry of the same day and size, or the entry saved under this row's own id (perhaps corrected since).
			const match = existing.find(tx => (maybeEntered(row, tx) && (!row.id || tx.id !== row.id)) || sameEntry(row, tx));
			if (match) found.set(index, match.description || match.category);
		});
		return found;
	}

	/** Opens a saved draft for review; it stays saved until it is entered or discarded. */
	async reviewDraft(draft: PendingDraft, keepOriginal = false) {
		const userName = this.settings.users.find(u => u.id === draft.userId)?.name || '';
		const file = draft.sourcePath ? this.app.vault.getFileByPath(draft.sourcePath) : null;
		let preview: ReviewSource = {};
		if (file && draft.kind === 'image') preview = { imageSrc: this.app.vault.getResourcePath(file) };
		else if (file) {
			const text = await this.app.vault.read(file);
			const image = this.embeddedImages(file, text, false)[0];
			preview = image ? { imageSrc: this.app.vault.getResourcePath(image) } : { text: text.slice(0, 1200) };
		}
		// The rows with their entry ids first, so a row entered before and corrected since (100 to 80) is found by its id.
		const draftRows = withDraftIds(draft.rows, draft.hash, draft.id.slice(16));
		const duplicates = await this.findDuplicates(draftRows, draft.userId);
		const result = await new ReviewImportModal(this.app, draftRows, userName, draft.source, preview, tr('AI draft', 'AI 草稿'), {
			duplicates,
			leftOut: new Set(duplicates.keys()),
			onDiscard: async () => { await this.discardDraft(draft.id); new Notice(tr('Draft discarded. The original file is kept.', '已丢弃草稿，原始文件保留。')); },
			onKeep: async rows => { draft.rows = rows; await this.saveSettings(); }
		}).review();
		if (!result) return;
		let months: string[] | null;
		// A second member's draft of the same receipt has its own entry ids too.
		const stem = draft.hash.slice(0, 32) + draft.id.slice(16);
		const toSave = draftRowsToSave(withDraftIds(result, draft.hash, draft.id.slice(16)), (await this.dataService.getAllData()).filter(s => (s.userId ?? 'default') === draft.userId).flatMap(s => s.transactions), stem);
		try {
			months = toSave.length ? await this.saveTransactions(toSave, draft.userId, (_row, index) => `${stem}-${index}`) : [];
		} catch (error) {
			new Notice(`${(error as Error).message} ${tr('The draft is kept.', '草稿已保留。')}`, 8000);
			return;
		}
		if (!months) return;
		await this.discardDraft(draft.id);
		new Notice(toSave.length
			? tr(`Entered ${toSave.length} transaction(s)${userName ? ` for ${userName}` : ''}.`, `已入账 ${toSave.length} 笔${userName ? `（${userName}）` : ''}。`)
			: tr('Everything chosen is already in the ledger.', '选中的都已在账本里。'));
		// A file changed since it was read holds more than what was entered: neither copied nor moved.
		const unchanged = file ? (await this.sourceHash(file)) === draft.hash : false;
		if (file && !unchanged && (draft.appendArchive || (draft.archive && !keepOriginal))) new Notice(tr(`${file.name} changed since it was read, so it was kept where it is and not copied to the archive.`, `${file.name} 在识别后改过，已保留原处，也没有复制进归档。`), 8000);
		if (file && unchanged && draft.appendArchive) await this.appendContentToArchiveMonthly(months.length > 0 ? months : [this.getCurrentYearMonth()], file, await this.app.vault.read(file));
		if (file && unchanged && draft.archive && !keepOriginal) await this.archiveFile(file);
	}

	openSettings() {
		const setting = (this.app as typeof this.app & { setting?: { open(): void; openTabById(id: string): void } }).setting;
		setting?.open();
		setting?.openTabById(this.manifest.id);
	}

	async discardDraft(id: string) {
		this.settings.drafts = this.settings.drafts.filter(d => d.id !== id);
		await this.saveSettings();
		this.refreshDashboards();
	}

	/** Open dashboards cache the ledger; reload them after writing new rows or switching the style. */
	refreshDashboards() {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DASHBOARD)) {
			if (leaf.view instanceof DashboardView) void leaf.view.refresh();
		}
	}

	private getCurrentYearMonth(): string {
		const now = new Date();
		return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
	}

	/** Ledgers and source archives still named "YYYY-MM", with the name each would get; ones whose new name is taken and ordinary monthly notes are left out. */
	async bareLedgerRenames(): Promise<{ file: TFile; to: string }[]> {
		const names = this.settings.ledgerNames ?? defaultLedgerNames(isZh());
		const folders = new Map<string, string>();
		for (const folder of [this.settings.financeFolderPath, ...this.settings.users.map(user => user.folder)]) if (folder) folders.set(folder, names.ledger);
		if (this.settings.archiveFolderPath) folders.set(this.settings.archiveFolderPath, names.archive);
		const plan: { file: TFile; to: string }[] = [];
		for (const [path, prefix] of folders) {
			const folder = this.app.vault.getFolderByPath(path);
			for (const child of folder?.children ?? []) {
				if (!(child instanceof TFile) || child.extension !== 'md' || monthOf(child.basename, '') === null) continue;
				const to = `${path}/${prefix}${child.basename}.md`;
				if (path !== this.settings.archiveFolderPath && !(await this.dataService.isLedger(child))) continue;
				if (!this.app.vault.getAbstractFileByPath(to)) plan.push({ file: child, to });
			}
		}
		return plan;
	}

	/**
	 * Link rewrites a rename plan needs, per note. A link written with a folder (`[[Finances/2026-01]]`) clearly means
	 * the ledger and follows it. A bare `[[2026-01]]` is left alone while another file of that name remains, such as a
	 * monthly note: that is the file it should have meant all along.
	 */
	linkRewritesFor(plan: { file: TFile; to: string }[]): { rewrites: Map<TFile, Map<string, { to: string; file: TFile }>>; kept: number } {
		const moving = new Map(plan.map(item => [item.file, item.to.slice(item.to.lastIndexOf('/') + 1, -3)]));
		const staying = (basename: string) => this.app.vault.getMarkdownFiles().some(f => f.basename === basename && !moving.has(f));
		const rewrites = new Map<TFile, Map<string, { to: string; file: TFile }>>();
		let kept = 0;
		for (const source of this.app.vault.getMarkdownFiles()) {
			const cache = this.app.metadataCache.getFileCache(source);
			for (const ref of [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]) {
				const linkpath = getLinkpath(ref.link).replace(/\.md$/i, '');
				const dest = this.app.metadataCache.getFirstLinkpathDest(linkpath, source.path);
				const newBase = dest ? moving.get(dest) : undefined;
				if (!dest || newBase === undefined) continue;
				const slash = linkpath.lastIndexOf('/');
				if (slash < 0 && staying(dest.basename)) {
					kept++;
					continue;
				}
				const map = rewrites.get(source) ?? new Map<string, { to: string; file: TFile }>();
				map.set(linkpath, { to: `${linkpath.slice(0, slash + 1)}${newBase}`, file: dest });
				rewrites.set(source, map);
			}
		}
		return { rewrites, kept };
	}

	/** The rewrites of one note that lead to a file that really was renamed. */
	linksOf(rewrites: Map<string, { to: string; file: TFile }>, renamed: Set<TFile>): Map<string, string> {
		return new Map([...rewrites].flatMap(([link, { to, file }]): [string, string][] => renamed.has(file) ? [[link, to]] : []));
	}

	/** Renames old "YYYY-MM" ledgers after a confirmation and points the links that meant them at the new names. */
	async renameBareLedgers() {
		const plan = await this.bareLedgerRenames();
		if (plan.length === 0) {
			new Notice(tr('Every monthly ledger already has its new name.', '月账本都已经是新文件名。'));
			return;
		}
		const { rewrites, kept } = this.linkRewritesFor(plan);
		const linkCount = [...rewrites.values()].reduce((sum, map) => sum + map.size, 0);
		const confirmed = await new Promise<boolean>(resolve => {
			const modal = new Modal(this.app);
			let done = false;
			modal.modalEl.addClass('aa-modal', 'ap', 'ap-modal');
			modal.setTitle(tr(`Rename ${plan.length} files`, `改名 ${plan.length} 个文件`));
			if (linkCount > 0) modal.contentEl.createEl('p', { cls: 'ap-sub', text: tr(`${linkCount} links in ${rewrites.size} notes follow the new names.`, `${rewrites.size} 篇笔记里的 ${linkCount} 处链接跟着改。`) });
			if (kept > 0) modal.contentEl.createEl('p', { cls: 'ap-sub', text: tr(`${kept} links written like [[${plan[0]?.file.basename ?? ''}]] stay with the other note of that name, such as a monthly note.`, `${kept} 处只写 [[${plan[0]?.file.basename ?? ''}]] 的链接不改，留给同名的另一篇笔记（如月记）。`) });
			const list = modal.contentEl.createEl('ul', { cls: 'aa-rename-list' });
			for (const { file, to } of plan.slice(0, 12)) list.createEl('li', { text: `${file.path} → ${to.split('/').pop() ?? to}` });
			if (plan.length > 12) list.createEl('li', { text: tr(`and ${plan.length - 12} more`, `还有 ${plan.length - 12} 个`) });
			new Setting(modal.contentEl)
				.addButton(btn => btn.setButtonText(tr('Cancel', '取消')).onClick(() => modal.close()))
				.addButton(btn => btn.setButtonText(tr('Rename', '改名')).setCta().onClick(() => { done = true; modal.close(); }));
			modal.onClose = () => resolve(done);
			modal.open();
		});
		if (!confirmed) return;
		const renamed = new Set<TFile>();
		for (const { file, to } of plan) {
			try {
				// vault.rename leaves links alone; the ones that meant the ledger are rewritten below.
				await this.app.vault.rename(file, to);
				renamed.add(file);
			} catch (error) {
				console.error(`AI Accounting: could not rename ${file.path}.`, error);
			}
		}
		for (const [source, map] of rewrites) {
			const links = this.linksOf(map, renamed);
			if (links.size) await this.app.vault.process(source, text => rewriteLinkTargets(text, links));
		}
		new Notice(renamed.size === plan.length ? tr(`Renamed ${renamed.size} files.`, `已改名 ${renamed.size} 个文件。`) : tr(`Renamed ${renamed.size} of ${plan.length} files; see the console for the rest.`, `改名了 ${renamed.size}／${plan.length} 个文件，其余见控制台。`), 7000);
		this.refreshDashboards();
	}

	private async appendContentToArchiveMonthly(months: string[], sourceFile: TFile, rawContent: string) {
		if (!this.settings.archiveFolderPath) return;
		const folderPath = this.settings.archiveFolderPath;
		if (!this.app.vault.getAbstractFileByPath(folderPath)) {
			await this.app.vault.createFolder(folderPath);
		}
		const prefix = (this.settings.ledgerNames ?? defaultLedgerNames(false)).archive;
		for (const m of months) {
			const filePath = monthPath(folderPath, m, prefix, path => this.app.vault.getAbstractFileByPath(path) instanceof TFile);
			let target = this.app.vault.getAbstractFileByPath(filePath);
			if (!(target instanceof TFile)) {
				target = await this.app.vault.create(filePath, `# ${m} Archive\n`);
			}
			if (target instanceof TFile) {
				const body = this.stripFrontmatter(rawContent).trim();
				if (body.length === 0) continue;
				const headingDate = this.getHeadingDate(rawContent, sourceFile);
				await this.app.vault.append(target, `\n\n## ${headingDate}\n\n${body}\n`);
				const cssClass = this.settings.noteCssClass;
				if (cssClass) await this.app.fileManager.processFrontMatter(target, (fm: Record<string, unknown>) => withCssClass(fm, cssClass));
			}
		}
	}

	private stripFrontmatter(md: string): string {
		if (md.startsWith('---')) {
			const match = md.match(/^---\s*\n[\s\S]*?\n---\s*\n?/);
			if (match) {
				return md.slice(match[0].length);
			}
		}
		return md;
	}

	private getHeadingDate(md: string, file: TFile): string {
		const fmDate = this.extractDateFromFrontmatter(md);
		if (fmDate) {
			const d = new Date(fmDate);
			if (!isNaN(d.getTime())) {
				return this.formatDateYYYYMMDD(d);
			}
			const m = fmDate.match(/^(\d{4}-\d{2}-\d{2})/);
			if (m && m[1]) return m[1];
			return fmDate;
		}
		return this.formatDateYYYYMMDD(new Date(file.stat.mtime));
	}

	private extractDateFromFrontmatter(md: string): string | null {
		if (!md.startsWith('---')) return null;
		const m = md.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
		if (!m || !m[1]) return null;
		const fm = m[1];
		const d = fm.match(/^\s*date:\s*(.+)\s*$/m);
		if (!d || !d[1]) return null;
		return d[1].trim();
	}

	private formatDateYYYYMMDD(d: Date): string {
		const y = d.getFullYear();
		const m = String(d.getMonth() + 1).padStart(2, '0');
		const day = String(d.getDate()).padStart(2, '0');
		return `${y}-${m}-${day}`;
	}

	/**
	 * Logic to determine which user a file belongs to.
	 * 1. Dedicated Inbox Folder match
	 * 2. Subfolder under Magic Inbox named after user
	 * 3. H1 Heading match for User Name (Text only)
	 * 4. Fallback to settings.currentUser
	 */
	private determineUserForFile(file: TFile, firstLines: string): string {
		// 1. Dedicated Inbox Check
		for (const user of this.settings.users) {
			if (user.inboxFolder && file.path.startsWith(user.inboxFolder.replace(/\/$/, '') + '/')) {
				return user.id;
			}
		}

		// 2. Subfolder under Magic Inbox Check
		if (this.settings.magicFolderPath && file.path.startsWith(this.settings.magicFolderPath.replace(/\/$/, '') + '/')) {
			// Extract folder immediately under magic folder
			const subPath = file.path.substring(this.settings.magicFolderPath.length).replace(/^[\\/]/, '');
			const parts = subPath.split(/[\\/]/);
			if (parts.length > 1) {
				const folderName = parts[0];
				const user = this.settings.users.find(u => u.name === folderName || u.id === folderName);
				if (user) return user.id;
			}
		}

		// 3. H1 Heading Check (only if content is provided)
		if (firstLines) {
			const h1Match = firstLines.match(/^#\s+(.+)$/m);
			if (h1Match && h1Match[1]) {
				const h1Name = h1Match[1].trim();
				const user = this.settings.users.find(u => u.name === h1Name);
				if (user) return user.id;
			}
		}

		return this.settings.currentUser;
	}

	async archiveFile(file: TFile) {
		if (!this.settings.archiveFolderPath) {
			// Respect the user's "deleted files" setting instead of deleting permanently.
			await this.app.fileManager.trashFile(file);
			return;
		}

		const archivePath = `${this.settings.archiveFolderPath}/${file.name}`;

		// Ensure folder exists
		if (!this.app.vault.getAbstractFileByPath(this.settings.archiveFolderPath)) {
			await this.app.vault.createFolder(this.settings.archiveFolderPath);
		}

		// Handle name collisions
		let finalPath = archivePath;
		let i = 1;
		while (this.app.vault.getAbstractFileByPath(finalPath)) {
			finalPath = `${this.settings.archiveFolderPath}/${file.basename}_${i}.${file.extension}`;
			i++;
		}

		await this.app.fileManager.renameFile(file, finalPath);
	}



	onunload() {
	}

	async loadSettings() {
		const read = await readDataFile(() => this.loadData(), false);
		this.dataUnreadable = read.state === 'unreadable';
		let data = read.state === 'ok' ? read.data as Partial<AccountingSettings> : null;
		const imported = read.state === 'missing' ? await this.importFromOldId() : null;
		const importFailed = imported === 'failed';
		if (imported && !importFailed) data = imported;
		const legacyShape = !!data && ('aiProvider' in data || 'apiEndpoints' in data);
		this.settings = migrateSettings(data, DEFAULT_SETTINGS);
		const movedKeys = this.moveKeysToSecretStorage();
		const namedLedgers = !this.settings.ledgerNames;
		this.settings.ledgerNames ??= defaultLedgerNames(isZh());
		if (importFailed) {
			// Saving now would make the defaults this plugin's settings, and the old ones would never be asked for again.
			this.app.workspace.onLayoutReady(() => new Notice(tr('AI Accounting: the settings of the old plugin could not be read. Restart Obsidian to try again before you change any setting or enter anything.', '记账：旧版插件的设置没读出来。请先重启 Obsidian 再试一次，在那之前先别改设置或记账。'), 0));
			return;
		}
		if (this.dataUnreadable) {
			this.app.workspace.onLayoutReady(() => new Notice(tr('AI Accounting could not read its settings file (data.json) and runs on the default settings. A copy is kept before anything is saved over it.', '记账：读不出设置文件（data.json），暂时用默认设置。覆盖它之前会先留一份副本。'), 0));
			return;
		}
		if (imported || movedKeys || legacyShape || namedLedgers) await this.saveData(this.settings);
		if (imported) {
			this.app.workspace.onLayoutReady(() => new Notice(tr('AI Accounting: settings were imported from the old plugin. Once they look right, turn off and remove the old one under Community plugins.', '记账：已导入旧版插件的设置。确认无误后，可以在第三方插件里停用并删除旧版。'), 0));
		}
	}

	/**
	 * Until 0.4.0 the plugin id was "ai-accounting-plugin", so its settings live in
	 * that folder. Read them once when this id has no settings yet; 'failed' when they are there but cannot be read.
	 */
	private async importFromOldId(): Promise<Partial<AccountingSettings> | 'failed' | null> {
		if (this.manifest.id === OLD_PLUGIN_ID) return null;
		const path = normalizePath(`${this.app.vault.configDir}/plugins/${OLD_PLUGIN_ID}/data.json`);
		try {
			if (!(await this.app.vault.adapter.exists(path))) return null;
			const parsed: unknown = JSON.parse(await this.app.vault.adapter.read(path));
			return parsed && typeof parsed === 'object' ? parsed : null;
		} catch (error) {
			console.error('AI Accounting: could not read settings of the old plugin id.', error);
			return 'failed';
		}
	}

	/** Plain-text keys from older versions move into the Keychain; settings keep only the names. Reads the Keychain only, no network. */
	private moveKeysToSecretStorage(): boolean {
		return moveKeys(this.settings.aiServices, this.app.secretStorage);
	}

	/** Copies an unreadable data.json aside before the first save over it. Returns false when nothing may be saved. */
	private async mayOverwrite(): Promise<boolean> {
		const { vault } = this.app;
		const found = await setAside(vault.adapter, this.manifest.dir ?? `${vault.configDir}/plugins/${this.manifest.id}`, localDay());
		if (found.state === 'unreadable') {
			new Notice(tr('AI Accounting: not saved. The settings file (data.json) can be neither read nor copied.', '记账：没有保存。设置文件（data.json）既读不出，也无法复制。'), 10000);
			return false;
		}
		this.dataUnreadable = false;
		if (found.state === 'ok') {
			// Whole again, for example once a sync has finished: what was saved comes back instead of being written over.
			// The same object is filled, because the services hold it; drafts made meanwhile are kept.
			const drafts = this.settings.drafts;
			const saved = migrateSettings(found.data, DEFAULT_SETTINGS);
			for (const key of Object.keys(this.settings) as Array<keyof AccountingSettings>) delete this.settings[key];
			Object.assign(this.settings, saved);
			this.settings.ledgerNames ??= defaultLedgerNames(isZh());
			this.settings.drafts = [...this.settings.drafts.filter(old => !drafts.some(draft => draft.id === old.id)), ...drafts];
			this.moveKeysToSecretStorage();
			// The model lists of the file: the save that follows would replace them with the empty ones of this start.
			if (this.ai) this.ai = createAiClient(this.app.secretStorage, this.settings.modelCache);
			this.settingTab?.update();
			new Notice(tr('AI Accounting: the settings file can be read again. Your saved settings are back; please make your last change once more.', '记账：设置文件又能读取了，已恢复原来的设置。刚才改的设置请再改一次。'), 10000);
		} else if (found.state === 'aside' && found.backup) {
			new Notice(`${tr('AI Accounting: the unreadable settings file was kept as', '记账：读不出的设置文件已另存为')} ${found.backup}`, 10000);
		}
		return true;
	}

	async saveSettings() {
		if (this.dataUnreadable && !await this.mayOverwrite()) return;
		if (this.ai) this.settings.modelCache = this.ai.cache.toJSON();
		await this.saveData(this.settings);
		if (this.ai) this.aiService = new AIService(this.settings, this.ai);
	}
}

