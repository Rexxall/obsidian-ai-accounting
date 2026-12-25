const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {load}=require('./load.cjs');

test('Typed amounts: one meaning is read, more than one or none is null',()=>{
 const {readAmountInput}=load('src/services/amount.ts');
 for(const [text,value] of [['1280.50',1280.5],['1,280.50',1280.5],['1，280.50',1280.5],['１２８０',1280],['12,345,678',12345678],['1,540',1540],['12,50',12.5],['1.280,50',1280.5],['0.125',0.125],['.5',0.5],['12.',12],['-30',-30],['−1,280.50',-1280.5],[' 7 ',7],['0',0]])
  assert.equal(readAmountInput(text),value,text);
 for(const text of ['','abc','12abc','1,280,5','1,2,3','12,3456','1.280.5','1.280','1 280','0,500','1,280.50.1','1e3','--5','12-5'])
  assert.equal(readAmountInput(text),null,text);
});
test('Typed rates: 1,234 could be a thousand or a decimal, so it is not read',()=>{
 const {readRateInput}=load('src/services/amount.ts');
 for(const [text,value] of [['0.0485',0.0485],['21.512',21.512],['0,0485',0.0485],['21,5',21.5]]) assert.equal(readRateInput(text),value,text);
 for(const text of ['1,234','1,234.5','abc','0','-1','']) assert.equal(readRateInput(text),null,text);
});

function editModal(){
 const changes={},errors={},buttons=[],updates=[],notices=[];
 const el=()=>({addClass(){},empty(){},toggleClass(){},setText(){},createEl(tag,o){const b={...el(),...o};buttons.push(b);return b;},createDiv:()=>el()});
 class Setting{setName(n){this.n=n;return this;}setDesc(d){errors[this.n]=d;return this;}addText(f){const t={inputEl:el(),setValue:()=>t,onChange:c=>{changes[this.n]=c;return t;}};f(t);return this;}}
 const {EditTransactionModal}=load('src/modals/EditTransactionModal.ts',{Setting,Notice:class{constructor(m){notices.push(m);}},Modal:class{constructor(app){this.app=app;this.contentEl=el();this.modalEl=el();}setTitle(){}close(){}}});
 const tx={id:'a',date:'2026-12-01',description:'x',category:'c',amount:100,currency:'CNY',rate:1,baseAmount:100,paymentMethod:''};
 new EditTransactionModal({},tx,{dataService:{updateTransaction:async(_,next)=>updates.push(next)},settings:{baseCurrency:'CNY'},ensureRates:async()=>true},()=>{}).onOpen();
 return {type:v=>changes['金额'](v),save:buttons.find(b=>b.text==='保存'),errors,updates};
}
test('Editing an entry saves 1,280.50 as 1280.50',async()=>{
 const m=editModal();
 m.type('1,280.50');
 assert.equal(m.save.disabled,false);
 await m.save.onclick();
 assert.deepEqual([m.updates[0].amount,m.updates[0].baseAmount],[1280.5,1280.5]);
});
test('An amount that is not clear cannot be saved and says how to write it',()=>{
 const m=editModal();
 for(const text of ['1,280,5','12abc','']){
  m.type(text);
  assert.equal(m.save.disabled,true,text);
  assert.match(m.errors['金额'],/1280\.50/);
 }
 m.type('90');
 assert.equal(m.save.disabled,false);
 assert.equal(m.errors['金额'],'');
});
test('A budget line reads 1,280.50 and 1.280,50, and an unclear one is named instead of guessed',()=>{
 const {parseBudgets,unclearBudgetLines}=load('src/services/planning.ts');
 const text='总计 1,280.50\n餐饮 1.280,50\n交通 1,280,5\n没有金额';
 const b=parseBudgets(text);
 assert.equal(b.total,1280.5);
 assert.equal(b.categories['餐饮'],1280.5);
 assert.equal(b.categories['交通'],undefined);
 assert.deepEqual(Array.from(unclearBudgetLines(text)),['交通 1,280,5']);
});
test('One line: an unclear amount is asked for, never read from its last digits',()=>{
 const {parseQuickEntry}=load('src/services/quickEntry.ts');
 const {learn}=load('src/services/categorize.ts');
 const read=line=>parseQuickEntry(line,{today:'2026-12-07',currency:'CNY',methods:[],categories:[],memory:learn([])});
 for(const line of ['午饭 1,280,5','午饭 12,50','2 杯咖啡 12,50','午饭 1,280,5 元']) assert.equal(read(line).amount,null,line);
 assert.equal(read('午饭 1,280.50').amount,1280.5);
 assert.equal(read('12,50 午饭 30元').amount,30,'an amount with its currency is still clear');
});
test('A recurring amount is checked before it is kept',async()=>{
 const stub=class{};
 const {AccountingSettingTab}=load('src/settings.ts',{PluginSettingTab:class{constructor(app){this.app=app;this.containerEl={addClass(){}};}update(){}},SettingPage:stub,Modal:stub,ItemView:stub,Plugin:stub});
 const settings={recurring:[{amount:5}],users:[]};
 const tab=new AccountingSettingTab({},{settings,register(){},saveSettings:async()=>{},refreshDashboards(){}});
 await tab.setControlValue('recurring.0.amount','1,280.50');
 assert.equal(settings.recurring[0].amount,1280.5);
 await tab.setControlValue('recurring.0.amount','1,280,5');
 assert.equal(settings.recurring[0].amount,1280.5,'kept as it was');
});
test('No amount box drops what it cannot read: none is a number input, none uses parseFloat',()=>{
 for(const file of ['src/DashboardView.ts','src/modals/ReviewImportModal.ts','src/modals/EditTransactionModal.ts','src/modals/ManualRateModal.ts']){
  const source=readFileSync(file,'utf8');
  assert.doesNotMatch(source,/type: 'number'|type = 'number'|input\[type="number"\]|'number' : 'text'/,file);
  assert.doesNotMatch(source,/parseFloat\([^)]*(?:value|newValue|\bv\b)/i,file);
 }
});
test('A number too long to hold is not an amount or a rate',()=>{
 const A=load('src/services/amount.ts');
 assert.equal(A.readAmountInput('9'.repeat(309)),null);
 assert.equal(A.readRateInput('9'.repeat(309)),null);
});
