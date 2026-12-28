// Fixes from the new-user walk-through of 2026-12-10, checked against the source.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const css = readFileSync('src/styles/plugin.css', 'utf8');
const dashboard = readFileSync('src/DashboardView.ts', 'utf8');
const settings = readFileSync('src/settings.ts', 'utf8');

test('the cards go under the table before they could cover it, and the table scrolls in its own column', () => {
	assert.match(css, /@container \(max-width: 900px\) \{\s*\.ai-accounting-dashboard-container \.aa-ledger-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/);
	assert.match(css, /\.aa-ledger-main \{ min-width: 0; overflow-x: auto; \}/);
});

test('the sample notice is one line of text, not a card like the ones that need an answer', () => {
	assert.match(css, /\.aa-demo-line \{ display: flex; flex-wrap: wrap;/);
	assert.doesNotMatch(dashboard, /is-accent aa-demo/);
});

test('the period and its totals come first, once, above the search and the filters', () => {
	const at = text => { const i = dashboard.indexOf(text); assert.notEqual(i, -1, text); assert.equal(dashboard.indexOf(text, i + 1), -1, `${text} appears once`); return i; };
	const order = ["cls: 'aa-period' }", "createDiv({ cls: 'aa-summary' })", "cls: 'aa-toolbar' }", 'this.renderQuickForm(container);', 'this.renderDemoLine(container);'].map(at);
	assert.deepEqual(order, [...order].sort((a, b) => a - b));
	at("total.valEl.id = 'aa-dynamic-total-val'");
	at("count.valEl.id = 'aa-dynamic-count-val'");
	assert.doesNotMatch(dashboard, /renderTotals/);
});

test('a search or a filter names the total as matches, and drops today, this week and what is left over', () => {
	assert.match(dashboard, /if \(this\.showsNow\(\) && !this\.isNarrowed\(\)\)/);
	assert.match(dashboard, /if \(!this\.isNarrowed\(\)\) income\.card/);
	assert.match(dashboard, /if \(this\.isNarrowed\(\)\) return tr\('Spent in matches', '匹配支出'\);/);
});

test('an empty ledger shows one strong button: Add is plain until there are rows', () => {
	assert.match(dashboard, /cls: ledgerEmpty \? '' : 'mod-cta'/);
});

test('the sample notice names the marker the rows really carry, in either language', () => {
	assert.match(dashboard, /const marker = demo\.some\(t => \(t\.description \|\| ''\)\.includes\('【示例】'\)\) \? '【示例】' : '\[Sample\]';/);
});
test('with no ledger at all, Add is still a plain button', () => {
	assert.match(dashboard, /const ledgerEmpty = this\.allStats\.every\(s => s\.transactions\.length === 0\);/);
});

test('a service page follows a new provider or name in its title', () => {
	assert.match(settings, /if \(providerChanged\) this\.retitle\(\);/);
	assert.match(settings, /svc\.name = v\.trim\(\); await this\.tab\.saveService\(\); this\.retitle\(\);/);
});

test('a receipt read by agy on this computer is not left in its conversation history', () => {
	assert.match(readFileSync('src/services/AIService.ts', 'utf8'), /cleanupConversation: true/);
});

test('reading the open note never archives or trashes it, even through a draft the inbox made', () => {
	const main = readFileSync('src/main.ts', 'utf8');
	assert.match(main, /await this\.reviewDraft\(draft, !shouldArchive\);/);
	assert.match(main, /if \(file && unchanged && draft\.archive && !keepOriginal\) await this\.archiveFile\(file\);/);
	assert.match(main, /await this\.processMagicFile\(file, false, true\);/);
});

test('a reused draft from the open note stays "keep the original", and a changed file is never archived', () => {
	const main = readFileSync('src/main.ts', 'utf8');
	assert.match(main, /if \(draft && !shouldArchive && draft\.archive\) \{ draft\.archive = false; await this\.saveSettings\(\); \}/);
	assert.match(main, /const unchanged = file \? \(await this\.sourceHash\(file\)\) === draft\.hash : false;/);
});
