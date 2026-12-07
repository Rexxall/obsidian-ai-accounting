const {test}=require('node:test'),assert=require('node:assert/strict');

class TFile{constructor(path){this.path=path;this.basename=path.split('/').pop().replace(/\.md$/,'');this.extension='md';this.stat={mtime:1};}}
class TFolder{constructor(){this.children=[];}}
const {load}=require('./load.cjs');
const ledger=load('src/services/ledger.ts');
const {DataService}=load('src/services/DataService.ts',{TFile,TFolder});
function fixture(initial=''){
 const files=new Map(),contents=new Map(),metadata={};const file=new TFile('Finance/2026-09.md');files.set(file.path,file);contents.set(file.path,initial);
 const app={vault:{getAbstractFileByPath:p=>files.get(p),read:async f=>contents.get(f.path),createFolder:async()=>{},create:async(p,s)=>{const f=new TFile(p);files.set(p,f);contents.set(p,s);return f;},process:async(f,fn)=>{contents.set(f.path,fn(contents.get(f.path)));f.stat.mtime++;}},fileManager:{processFrontMatter:async(f,fn)=>{fn(metadata);}}};
 return {service:new DataService(app,{financeFolderPath:'Finance',baseCurrency:'JPY',users:[]}),file,contents,metadata};
}
const tx={date:'2026-09-19',description:'Coffee',category:'Food',amount:500,currency:'JPY',rate:1,baseAmount:500,paymentMethod:'Cash'};
test('table preserves blanks, pipes, newlines and literal entities',()=>{
 const source={...tx,description:'',category:'a|b\nc &amp;',id:'fixed'};
 const cells=ledger.tableCells(ledger.renderTransaction(source));assert.equal(cells[1],'');assert.equal(cells[2],source.category);assert.equal(cells[3],'500.00');
});
test('real equal purchases survive; retry ID is idempotent',async()=>{
 const {service,file,metadata}=fixture();await service.appendBatchToMonthlyReport('2026-09',[{...tx,id:'first'},{...tx,id:'second'}]);
 await service.appendBatchToMonthlyReport('2026-09',[{...tx,id:'first'}]);const result=await service.parseMonthlyFile(file);
 assert.equal(result.transactions.length,2);assert.equal(result.total,1000);assert.equal(metadata.total_expense,1000);
});
test('blank descriptions survive; edit identifies the second identical legacy row',async()=>{
 const raw='| 2026-09-19 |  | Food | 500.00 | JPY | 1 | 500.00 | Cash |';const {service,file}=fixture(raw+'\n'+raw+'\n');
 const initial=await service.parseMonthlyFile(file);assert.equal(initial.transactions.length,2);
 await service.updateTransaction(initial.transactions[1],{...initial.transactions[1],description:'Second'});
 const next=await service.parseMonthlyFile(file);assert.equal(next.transactions[0].description,'');assert.equal(next.transactions[1].description,'Second');
});
test('stale delete is blocked; fresh delete recomputes totals',async()=>{
 const {service,file,contents,metadata}=fixture(ledger.renderTransaction({...tx,id:'one'})+'\n');const original=(await service.parseMonthlyFile(file)).transactions[0];
 await service.updateTransaction(original,{...original,amount:600,baseAmount:600});await assert.rejects(service.deleteTransaction(original));assert.match(contents.get(file.path),/600\.00/);
 const changed=(await service.parseMonthlyFile(file)).transactions[0];await service.deleteTransaction(changed);assert.equal(metadata.total_expense,0);assert.equal(metadata.transaction_count,0);
});
test('invalid data and cross-month edits fail without writing',async()=>{
 assert.throws(()=>ledger.validateTransaction({...tx,date:'2026-02-30'}));assert.throws(()=>ledger.validateTransaction({...tx,amount:NaN}));
 const {service,file,contents}=fixture(ledger.renderTransaction({...tx,id:'one'}));const old=(await service.parseMonthlyFile(file)).transactions[0];const before=contents.get(file.path);
 await assert.rejects(service.updateTransaction(old,{...old,date:'2026-10-01'}));assert.equal(contents.get(file.path),before);
});
test('transfers are listed but not counted as spending; refunds subtract',async()=>{
 const tx=(o)=>ledger.renderTransaction({date:'2026-09-01',description:'x',category:'餐饮美食 / 午餐',amount:1000,currency:'JPY',rate:1,baseAmount:1000,...o});
 const {service,file}=fixture([tx({}),tx({category:'转账 / 充值',amount:5000,baseAmount:5000}),tx({category:'购物消费 / 日用品',amount:-300,baseAmount:-300})].join('\n')+'\n');
 const stats=await service.parseMonthlyFile(file);
 assert.equal(stats.transactions.length,3);assert.equal(stats.total,700);
 assert.deepEqual(JSON.parse(JSON.stringify(stats.transactions.map(ledger.entryKind))),['expense','transfer','refund']);
 assert.equal(ledger.entryKind({category:'转账服务费 / x',amount:1}),'expense','only the exact top-level name counts as a transfer');
 assert.equal(ledger.entryKind({category:'Transfer / IC card',amount:1}),'transfer');assert.equal(ledger.entryKind({category:'Transfers',amount:1}),'transfer');
});
test('income is listed and totalled on its own; spending, breakdowns and old ledgers stay as they were',async()=>{
 const row=(o)=>ledger.renderTransaction({date:'2026-09-01',description:'x',category:'餐饮美食 / 午餐',amount:1000,currency:'JPY',rate:1,baseAmount:1000,paymentMethod:'PayPay',...o});
 const {service,file,metadata}=fixture([row({}),row({description:'9月工资',category:'收入 / 工资',amount:250000,baseAmount:250000,paymentMethod:'三井住友银行'}),row({category:'转账 / 还款',amount:5000,baseAmount:5000})].join('\n')+'\n');
 const stats=await service.parseMonthlyFile(file);
 assert.equal(stats.transactions.length,3);assert.equal(stats.total,1000);assert.equal(stats.income,250000);
 assert.equal(stats.categories['收入'],undefined);assert.equal(stats.paymentMethods['三井住友银行'],undefined);assert.equal(stats.dailyStats['2026-09-01'],1000);
 await service.updateMonthlyFileVisuals(file);
 assert.equal(metadata.total_expense,1000);assert.equal(metadata.total_income,250000);assert.equal(metadata.balance,249000);
 const old=fixture(row({id:'a'})+'\n');await old.service.updateMonthlyFileVisuals(old.file);
 assert.equal(old.metadata.total_expense,1000);assert.ok(!('total_income' in old.metadata),'a ledger without income gets no new properties');
 assert.equal(ledger.entryKind({category:'Income / Salary',amount:1}),'income');assert.equal(ledger.entryKind({category:'收入证明费 / x',amount:1}),'expense');
 assert.equal(ledger.spent({category:'收入/工资',amount:9,baseAmount:9}),0);assert.equal(ledger.earned({category:'收入/工资',amount:9,baseAmount:9}),9);
});
test('income categories: settings text, defaults, and a first guess from the wording',()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(ledger.incomeCategories(''))),['工资','兼职','奖学金与资助','转账收入','利息与理财','报销','其他收入']);
 assert.deepEqual(JSON.parse(JSON.stringify(ledger.incomeCategories('收入/工资\n 稿费 \n\n工资'))),['工资','稿费']);
 assert.equal(ledger.incomeCategory('工资'),'收入 / 工资');assert.equal(ledger.incomeCategory('收入/利息'),'收入/利息');assert.equal(ledger.incomeCategory(''),'收入 / 其他收入');
 assert.equal(ledger.guessIncomeCategory('給料'),'收入 / 工资');assert.equal(ledger.guessIncomeCategory('李四 · 红包'),'收入 / 转账收入');assert.equal(ledger.guessIncomeCategory('余额宝收益'),'收入 / 利息与理财');assert.equal(ledger.guessIncomeCategory('???'),'收入 / 其他收入');
});
test('daily notes list spending only',async()=>{
 const files=new Map(),contents=new Map();
 const app={vault:{getAbstractFileByPath:p=>files.get(p),read:async f=>contents.get(f.path),createFolder:async()=>{},create:async(p,s)=>{const f=new TFile(p);files.set(p,f);contents.set(p,s);return f;},process:async(f,fn)=>{contents.set(f.path,fn(contents.get(f.path)));}}};
 const service=new DataService(app,{baseCurrency:'JPY',users:[],dailyJournalEnabled:true,dailyJournalFolderPath:'Daily',dailyJournalFilePattern:'YYYY-MM-DD'});
 await service.appendToDailyNote('2026-09-01',[{...tx,id:'a'},{...tx,id:'b',description:'工资',category:'收入 / 工资'}]);
 const note=contents.get('Daily/2026-09-01.md');assert.match(note,/aa:a/);assert.doesNotMatch(note,/aa:b/);
 await service.appendToDailyNote('2026-09-02',[{...tx,id:'c',category:'收入 / 工资'}]);assert.equal(files.has('Daily/2026-09-02.md'),false);
});
test('pie charts leave out categories where refunds outweigh spending and list them below',async()=>{
 const row=(o)=>ledger.renderTransaction({date:'2026-10-01',description:'x',category:'餐饮美食 / 午餐',amount:1000,currency:'JPY',rate:1,baseAmount:1000,paymentMethod:'PayPay',...o});
 const {service,file,contents}=fixture([row({}),row({category:'交通出行 / 机票',amount:-3000,baseAmount:-3000,paymentMethod:'EPOS'})].join('\n')+'\n');
 await service.updateMonthlyFileVisuals(file);const text=contents.get(file.path);
 assert.doesNotMatch(text,/"交通出行" : -/);assert.doesNotMatch(text,/"EPOS" : -/);assert.match(text,/"餐饮美食" : 1000\.00/);assert.match(text,/未画进饼图：交通出行 `-3000\.00 JPY`/);
});

test('draft rows get IDs from their place in the draft, so entering them in two goes never collides',()=>{
 const rows=[{description:'coffee'},{description:'ticket'},{description:'kept',id:'own'}];
 const ids=ledger.withDraftIds(rows,'a'.repeat(64)).map(r=>r.id);
 assert.deepEqual(ids,['a'.repeat(32)+'-0','a'.repeat(32)+'-1','own']);
 assert.equal(rows[0].id,undefined,'the draft itself is not changed');
});
