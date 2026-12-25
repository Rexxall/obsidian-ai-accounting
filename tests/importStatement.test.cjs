const {test}=require('node:test'),assert=require('node:assert/strict');
const {load}=require('./load.cjs');
const {entryKind,spent}=load('src/services/ledger.ts');

// Run the import up to the review with an in-memory ledger and a recording category service.
class Element {
 createDiv(){return this;}
 createEl(){return this;}
 addClass(){} appendText(){} createSpan(){} setCssProps(){} addEventListener(){}
}
class Modal {
 constructor(app){this.app=app;}
 open(){this.app.reviews.push(this);this.resolve(this.app.confirm(this));}
}
const stub=class{};
const Plugin=load('src/main.ts',{
 Plugin:stub,ItemView:stub,PluginSettingTab:stub,SettingPage:stub,Modal,
 Notice:class{messageEl=new Element();setMessage(){} hide(){}}
},{TextDecoder,DocumentFragment:Element}).default;

async function review(csv,transactions=[],confirm=()=>null){
 const plugin=new Plugin();
 const reviews=[],questions=[],saved=[],updates=[];
 plugin.app={reviews,confirm};
 plugin.settings={defaultInputCurrency:'USD',users:[],importIncome:true,incomeCategoriesText:''};
 plugin.dataService={
  getAllData:async()=>[{transactions}],
  updateTransaction:async(old,row)=>updates.push(row)
 };
 plugin.aiService={services:()=>['cloud'],suggestCategories:async rows=>{questions.push(...rows);return new Map();}};
 plugin.saveTransactions=async rows=>{saved.push(...rows);return true;};
 plugin.refreshDashboards=()=>{};
 const bytes=new TextEncoder().encode(csv).buffer;
 await plugin.importStatement('example.csv',bytes);
 return {plugin,reviews,questions,saved,updates};
}

test('An income reversal never corrects an existing expense',async()=>{
 const old={id:'csv-1',date:'2026-12-01',description:'ACME',amount:100,baseAmount:100,currency:'USD',category:'Shopping',paymentMethod:'Card A'};
 const csv='Date,Type,Description,Amount,Account\n2026-12-01,Income,ACME,-100,Bank B\n2026-12-02,Income,Pay,500,Bank B\n2026-12-03,Income,Bonus,200,Bank B';
 const result=await review(csv,[old],modal=>{
  for(const row of modal.draft) row.removed=false;
  return modal.kept();
 });
 assert.deepEqual(result.updates,[]);
 assert.equal(result.reviews[0].options.replaces.size,0);
 assert.equal(result.saved.length,3);
 assert.equal(entryKind(result.saved[0]),'income');
 assert.equal(result.saved[0].amount,-100);
 assert.equal(result.saved[0].paymentMethod,'Bank B');
});

test('A refunded transfer stays out of AI requests and spending',async()=>{
 const {reviews,questions}=await review('Date,Type,Description,Amount,Status\n2026-12-01,Transfer,Savings 1122,500,Refunded');
 assert.deepEqual(questions,[]);
 const row=reviews[0].draft[0];
 assert.equal(entryKind(row),'transfer');
 assert.equal(spent({...row,baseAmount:row.amount}),0);
});

test('Mixed columns keep direct deposit payroll local as income',async()=>{
 const {reviews,questions}=await review('Date,Type,Description,Amount,Debit,Credit\n2026-12-01,Direct deposit,ACME payroll,500,,\n2026-12-02,Purchase,Food,,25,');
 assert.deepEqual(questions.map(q=>q.text),['Food']);
 const pay=reviews[0].draft.find(r=>r.description==='ACME payroll');
 assert.equal(entryKind(pay),'income');
 assert.equal(pay.amount,500);
});

test('Mixed columns leave uncertain Amount rows for local review',async()=>{
 const {reviews,questions}=await review('Date,Type,Description,Amount,Debit,Credit\n2026-12-01,Other,Unknown,500,,\n2026-12-02,Purchase,Food,,25,');
 assert.deepEqual(questions.map(q=>q.text),['Food']);
 assert.equal(reviews[0].draft.find(r=>r.description==='Unknown').amount,500);
 assert.equal(typeof reviews[0].options.onFlip,'function');
});

test('Flip keeps edits on the original Expense beside an equal refund',async()=>{
 const {plugin,reviews}=await review('Date,Type,Description,Amount,Status\n2026-12-01,Expense,Shop,50,posted\n2026-12-01,Expense,Shop,-50,refund\n2026-12-02,Purchase,Fare,3,posted');
 const first=reviews[0];
 first.draft[0].amount=45;
 first.draft[0].removed=true;
 let next;
 const read=plugin.importStatement.bind(plugin);
 plugin.importStatement=(...args)=>next=read(...args);
 first.options.onFlip(first.draft);
 await next;
 assert.deepEqual(Array.from(reviews[1].draft.slice(0,2),r=>[r.amount,!!r.removed]),[[45,true],[-50,false]]);
});

test('A refund changed to income in review cannot overwrite an expense',async()=>{
 const old={id:'csv-1',date:'2026-12-01',description:'Shop',amount:100,baseAmount:100,currency:'USD',category:'Shopping'};
 const result=await review('Date,Type,Description,Amount,Status\n2026-12-01,Expense,Shop,100,refund',[old],modal=>{
  modal.draft[0].category='Income / Other';
  return modal.kept();
 });
 assert.equal(result.reviews[0].options.replaces.size,1);
 assert.deepEqual(result.updates,[]);
 assert.equal(result.saved.length,1);
});

test('Mixed columns recognise direct deposit and payroll independently',async()=>{
 const {reviews,questions}=await review('Date,Type,Description,Amount,Debit,Credit\n2026-12-01,Direct deposit,ACME,500,,\n2026-12-02,Other,January salary,300,,');
 assert.deepEqual(questions,[]);
 assert.deepEqual(Array.from(reviews[0].draft,entryKind),['income','income']);
});

test('A statement of pay alone is entered as income and nothing about it goes to the AI',async()=>{
 const {questions,saved}=await review('Date,Type,Description,Amount\n2026-12-01,Direct deposit,ACME Payroll,5000',[],modal=>modal.kept());
 assert.deepEqual(questions,[]);
 assert.equal(entryKind(saved[0]),'income');
});

const bought=paymentMethod=>({id:'csv-1',date:'2026-12-01',description:'SHOP',amount:100,baseAmount:100,currency:'USD',category:'Shopping',paymentMethod});
const enterAll=modal=>{for(const row of modal.draft) row.removed=false;return modal.kept();};
test('A same-day refund on another card, or on one the file does not name, never rewrites the purchase',async()=>{
 for(const [head,card] of [['Account','Card B'],['Card','Card B'],['Account','']]){
  const r=await review(`Date,Description,Amount,Status,${head}\n2026-12-01,SHOP,100,Refunded,${card}\n2026-12-02,FOO,5,posted,${card}`,[bought('Card A')],enterAll);
  assert.deepEqual(r.updates,[],head+card);
  assert.deepEqual(r.saved.map(x=>x.amount),[-100,5]);
 }
});
test('A refund on another named card is not left out as already entered',async()=>{
 const r=await review('Date,Description,Amount,Status,Account\n2026-12-01,SHOP,100,Refunded,Card B\n2026-12-02,FOO,5,posted,Card B',[bought('Card A')],modal=>modal.kept());
 assert.deepEqual(r.saved.map(x=>x.amount),[-100,5]);
});
test('A refund saved the wrong way round on the same card is still corrected',async()=>{
 const r=await review('Date,Description,Amount,Status,Account\n2026-12-01,SHOP,100,Refunded,Card A',[bought('Card A')],modal=>modal.kept());
 assert.deepEqual(r.updates.map(x=>[x.id,x.amount]),[['csv-1',-100]]);
 assert.equal(r.saved.length,0);
});
test('When neither side names a card, the review can enter the refund as new instead of correcting',async()=>{
 const csv='Date,Description,Amount,Status\n2026-12-01,SHOP,100,Refunded';
 const kept=await review(csv,[bought('未分类')],modal=>modal.kept());
 assert.equal(kept.updates.length,1);
 const fresh=await review(csv,[bought('未分类')],modal=>{modal.options.onSeparate(0);return modal.kept();});
 assert.deepEqual(fresh.updates,[]);
 assert.deepEqual(fresh.saved.map(x=>x.amount),[-100]);
 const modal=require('node:fs').readFileSync('src/modals/ReviewImportModal.ts','utf8');
 assert.match(modal,/this\.options\.onSeparate\?\.\(index\)/);
});
