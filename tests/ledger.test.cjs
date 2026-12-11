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

// 2026-12-11 review: entering the same statement or draft again after updating from 0.10.1 must not enter rows twice.
{
 const L=load('src/services/ledger.ts');
}
{
 const L=load('src/services/ledger.ts');
}
{
 const L=load('src/services/ledger.ts');
 test('a split with no description (written AA) counts as split, so it cannot be split again',()=>{
  assert.equal(L.isSplitEntry('AA'),true);
  assert.equal(L.isSplitEntry('Lunch (AA)'),true);
  assert.equal(L.isSplitEntry('AAA batteries'),false);
  assert.equal(L.isSplitEntry('Lunch'),false);
  assert.equal(L.splitDescription(''),'AA');
  assert.equal(L.splitDescription('Lunch'),'Lunch (AA)');
 });
 test('every split check in the dashboard goes through the same rule',()=>{
  const src=require('node:fs').readFileSync('src/DashboardView.ts','utf8');
  assert.doesNotMatch(src,/includes\('\(AA\)'\)/);
 });
}
{
 const L=load('src/services/ledger.ts');
 test('Flip keeps what was edited in the review, and the category only where the row keeps its kind',()=>{
  const isIncome=r=>String(r.category).startsWith('收入');
  const shown=[{date:'2026-12-01',description:'SHOP',category:'购物消费',amount:30,currency:'USD',paymentMethod:''},{date:'2026-12-02',description:'DEPOSIT',category:'收入 / 其他收入',amount:50,currency:'USD',paymentMethod:'',removed:true}];
  const edited=[{...shown[0],date:'2026-12-03',category:'餐饮美食'},{...shown[1],description:'Pay from Kaze',removed:false}];
  // Flipped: SHOP becomes a refund (still spending, negative); DEPOSIT becomes spending.
  const fresh=[{date:'2026-12-01',description:'SHOP',category:'',amount:-30,currency:'USD',paymentMethod:''},{date:'2026-12-02',description:'DEPOSIT',category:'',amount:50,currency:'USD',paymentMethod:''}];
  const out=L.carryEdits(fresh,shown,edited,isIncome);
  assert.equal(out.rows[0].date,'2026-12-03');
  assert.equal(out.rows[0].category,'餐饮美食');
  assert.equal(out.rows[0].amount,-30,'the new reading decides the sign');
  assert.equal(out.rows[1].description,'Pay from Kaze');
  assert.equal(out.rows[1].category,'','an income category is not carried to a row that is now spending');
  assert.equal(out.removed.get(1),false,'switched back in by the person, so it stays in');
  assert.equal(out.removed.has(0),false);
 });
 test('a Flip does not ask AI again',()=>{
  const src=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(src,/const questions: CategoryQuestion\[\] = carry \? \[\] :/);
 });
}

// 2026-12-11 re-review: nothing is dropped silently; possible repeats are flagged and start left out.
{
 const L=load('src/services/ledger.ts');
 test('a row that may already be entered: same day and size, either sign, same currency or same description',()=>{
  const tx={date:'2026-11-20',description:'REFUND SHOP',amount:30,currency:'JPY'};
  assert.equal(L.maybeEntered({date:'2026-11-20',description:'REFUND SHOP',amount:-30,currency:'JPY'},tx),true,'0.10.1 entered this refund as +30');
  assert.equal(L.maybeEntered({date:'2026-11-20',description:'REFUND SHOP',amount:-30,currency:'CNY'},tx),true,'another currency guess, same text');
  assert.equal(L.maybeEntered({date:'2026-11-20',description:'OTHER',amount:30,currency:'CNY'},tx),false);
  assert.equal(L.maybeEntered({date:'2026-11-21',description:'REFUND SHOP',amount:-30,currency:'JPY'},tx),false);
 });
 test('a draft row whose number another entry has gets its own id; the same row keeps its number',()=>{
  const stem='abc';
  const existing=[{id:'abc-0',date:'2026-11-02',description:'B',amount:5,currency:'JPY'}];
  const rows=[{id:'abc-0',date:'2026-11-01',description:'A',amount:3,currency:'JPY'},{id:'abc-1',date:'2026-11-02',description:'B',amount:5,currency:'JPY'}];
  const out=L.draftRowsToSave(rows,existing,stem);
  assert.equal(out.length,2,'nothing is dropped; the review flagged B');
  assert.notEqual(out[0].id,'abc-0');
  assert.equal(L.draftRowsToSave(rows,existing,stem)[0].id,out[0].id,'the same on every try');
  assert.equal(out[1].id,'abc-1');
  assert.equal(L.draftRowsToSave([{id:'abc-0',date:'2026-11-02',description:'B',amount:5,currency:'JPY'}],existing,stem)[0].id,'abc-0','the same row keeps its number, so the ledger skips it');
 });
 test('possible repeats start left out, only within the member the rows go to',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/for \(const i of duplicates\.keys\(\)\) leftOut\.add\(i\);/);
  assert.match(main,/leftOut: new Set\(duplicates\.keys\(\)\),/);
  assert.match(main,/filter\(s => !userId \|\| \(s\.userId \?\? 'default'\) === userId\)/);
 });
}
{
 const L=load('src/services/ledger.ts');
 test('Flip keys include the currency, and a corrected amount keeps its size under the new sign',()=>{
  assert.notEqual(L.flipKey({date:'d',description:'x',amount:5,currency:'USD'}),L.flipKey({date:'d',description:'x',amount:5,currency:'EUR'}));
  const shown=[{date:'d',description:'x',category:'',amount:25,currency:'USD'}];
  const out=L.carryEdits([{date:'d',description:'x',category:'',amount:-25,currency:'USD'}],shown,[{...shown[0],amount:99}],()=>false);
  assert.equal(out.rows[0].amount,-99);
 });
 test('a second Flip compares with the rows as first shown, so the first round of edits stays',()=>{
  assert.match(require('node:fs').readFileSync('src/main.ts','utf8'),/const shown = carry\?\.shown \?\?/);
 });
}
