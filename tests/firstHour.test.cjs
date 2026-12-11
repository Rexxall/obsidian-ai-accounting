// Fixes from the new-user walk-through of 2026-12-10, checked against the source.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const css = readFileSync('styles/plugin.css', 'utf8');
const dashboard = readFileSync('src/DashboardView.ts', 'utf8');
const settings = readFileSync('src/settings.ts', 'utf8');

test('the cards go under the table before they could cover it, and the table scrolls in its own column', () => {
	assert.match(css, /@container \(max-width: 900px\) \{\s*\.ai-accounting-dashboard-container \.aa-ledger-layout \{ grid-template-columns: minmax\(0, 1fr\); \}/);
	assert.match(css, /\.aa-ledger-main \{ min-width: 0; overflow-x: auto; \}/);
});

test('in a narrow pane the sample notice wraps its button under the sentence', () => {
	assert.match(css, /\.aa-demo-banner \{ flex-wrap: wrap; \}/);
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
