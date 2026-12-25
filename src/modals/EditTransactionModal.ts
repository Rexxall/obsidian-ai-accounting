import { Modal, App, Setting, Notice } from 'obsidian';
import { tr } from '../i18n';
import AccountingPlugin from '../main';
import { TransactionRecord } from '../services/DataService';
import { amountHint, readAmountInput } from '../services/amount';

export class EditTransactionModal extends Modal {
    private tx: TransactionRecord;
    private plugin: AccountingPlugin;
    private onSuccess: () => void;

    constructor(app: App, tx: TransactionRecord, plugin: AccountingPlugin, onSuccess: () => void) {
        super(app);
        this.tx = tx;
        this.plugin = plugin;
        this.onSuccess = onSuccess;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        this.modalEl.addClass('aa-modal');
        this.modalEl.addClass('ap', 'ap-modal');
        this.setTitle(tr('Edit transaction', '编辑交易'));

        let date = this.tx.date;
        let description = this.tx.description;
        let category = this.tx.category;
        // Null while the box holds something that is not clearly an amount.
        let amount: number | null = this.tx.amount;
        let paymentMethod = this.tx.paymentMethod || '';
        // Save stays off until something is changed, so opening and closing an entry never rewrites it.
        let saveBtn: HTMLButtonElement | undefined;
        const markChanged = () => {
            if (saveBtn) saveBtn.disabled = amount === null || date === this.tx.date && description === this.tx.description && category === this.tx.category
                && amount === this.tx.amount && paymentMethod === (this.tx.paymentMethod || '');
        };

        new Setting(contentEl)
            .setName(tr('Date', '日期'))
            // A date picker, so a stray keystroke cannot move the entry to another day.
            .addText(text => { text.inputEl.type = 'date'; text.setValue(date).onChange(v => { date = v; markChanged(); }); });

        new Setting(contentEl)
            .setName(tr('Description', '描述'))
            .addText(text => text.setValue(description).onChange(v => { description = v; markChanged(); }));

        new Setting(contentEl)
            .setName(tr('Category', '分类'))
            .addText(text => text.setValue(category).onChange(v => { category = v; markChanged(); }));

        const amountSetting = new Setting(contentEl)
            .setName(tr('Amount', '金额'))
            .addText(text => text.setValue(this.tx.amount.toString()).onChange(v => {
                amount = readAmountInput(v);
                amountSetting.setDesc(amount === null ? amountHint() : '');
                markChanged();
            }));

        new Setting(contentEl)
            .setName(tr('Payment method', '支付方式'))
            .addText(text => text.setValue(paymentMethod).onChange(v => { paymentMethod = v; markChanged(); }));

        const btnDiv = contentEl.createDiv({ cls: 'modal-button-container aa-edit-buttons' });

        const deleteBtn = btnDiv.createEl('button', { text: tr('Delete', '删除'), cls: 'mod-warning' });
        let armed = false;
        deleteBtn.onclick = async () => {
            if (!armed) {
                armed = true;
                deleteBtn.setText(tr('Click again to delete', '再点一次确认删除'));
                window.setTimeout(() => { armed = false; deleteBtn.setText(tr('Delete', '删除')); }, 4000);
                return;
            }
            {
                try {
                await this.plugin.dataService.deleteTransaction(this.tx);
                new Notice(tr('Deleted.', '已删除'));
                this.onSuccess();
                this.close();
                } catch (error) { new Notice((error as Error).message, 7000); }
            }
        };

        saveBtn = btnDiv.createEl('button', { text: tr('Save', '保存'), cls: 'mod-cta' });
        markChanged();
        saveBtn.onclick = async () => {
            if (amount === null) return;
            try {
            if (date !== this.tx.date && !(await this.plugin.ensureRates([{ currency: this.tx.currency, date }], [this.tx.userId]))) return;
            const rate = date === this.tx.date ? this.tx.rate : await this.plugin.fxService.getExchangeRate(this.tx.currency, this.plugin.settings.baseCurrency, date);
            const newTx: TransactionRecord = {
                ...this.tx,
                date,
                description,
                category,
                amount,
                rate,
                baseAmount: amount * rate,
                paymentMethod
            };
            await this.plugin.dataService.updateTransaction(this.tx, newTx);
            new Notice(tr('Updated.', '已更新'));
            this.onSuccess();
            this.close();
            } catch (error) { new Notice((error as Error).message, 7000); }
        };
    }

    onClose() {
        this.contentEl.empty();
    }
}
