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
test('batch append keeps only the last vault.process attempt',async()=>{
 const {service,file,contents}=fixture();
 const vault=service.app.vault,process=vault.process;
 vault.process=async(target,fn)=>{
  fn(contents.get(target.path));
  await process(target,fn);
 };
 const record={...tx,id:'retry'};
 let written;
 await service.appendBatchToMonthlyReport('2026-09',[record],undefined,async(_,rows)=>{written=Array.from(rows);});
 assert.deepEqual(written,[ledger.renderTransaction(record)]);
 assert.equal(contents.get(file.path).trim(),ledger.renderTransaction(record));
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
  const shown=[{date:'2026-12-01',description:'SHOP',category:'购物消费',amount:30,currency:'USD',paymentMethod:''},{date:'2026-12-02',description:'DEPOSIT',category:'收入 / 其他收入',amount:50,currency:'USD',paymentMethod:'',removed:true}];
  const edited=[{...shown[0],date:'2026-12-03',category:'餐饮美食'},{...shown[1],description:'Pay from Kaze',removed:false}];
  const keys=L.rowKeys(shown,i=>i>=1,false);
  const changes=L.noteChanges(new Map(),keys,shown,edited,i=>i>=1);
  // Flipped: SHOP becomes a refund (still spending, negative); DEPOSIT becomes spending. Order as the new reading lists them.
  const fresh=[{date:'2026-12-02',description:'DEPOSIT',category:'',amount:50,currency:'USD',paymentMethod:''},{date:'2026-12-01',description:'SHOP',category:'',amount:-30,currency:'USD',paymentMethod:''}];
  const out=L.applyChanges(fresh,L.rowKeys(fresh,()=>false,true),changes,()=>false);
  assert.equal(out.rows[1].date,'2026-12-03');
  assert.equal(out.rows[1].category,'餐饮美食');
  assert.equal(out.rows[1].amount,-30,'the new reading decides the sign');
  assert.equal(out.rows[0].description,'Pay from Kaze');
  assert.equal(out.rows[0].category,'','an income category is not carried to a row that is now spending');
  assert.equal(out.removed.get(0),false,'switched back in by the person, so it stays in');
  assert.equal(out.removed.has(1),false);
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
  assert.notEqual(L.draftRowsToSave([{id:'abc-0',date:'2026-11-02',description:'B',amount:5,currency:'JPY'}],existing,stem)[0].id,'abc-0','a row kept although it is already entered is entered too, not skipped behind the old id');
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
  const changes=L.noteChanges(new Map(),L.rowKeys(shown,()=>false,false),shown,[{...shown[0],amount:99}],()=>false);
  const fresh=[{date:'d',description:'x',category:'',amount:-25,currency:'USD'}];
  assert.equal(L.applyChanges(fresh,L.rowKeys(fresh,()=>false,true),changes,()=>false).rows[0].amount,-99);
 });
 // Re-review round 2: DEP +500 then SHOP -25, only the spending ticked; flipping twice must give back the first reading.
 test('two Flips in a row put every choice back on its own row, whatever the order of the readings',()=>{
  const r1=[{date:'d',description:'SHOP',category:'购物消费',amount:25,currency:'USD'},{date:'d',description:'DEP',category:'收入 / 其他收入',amount:500,currency:'USD'}];
  const shown1=r1.map((r,i)=>({...r,removed:i===1}));
  const k1=L.rowKeys(r1,i=>i>=1,false);
  const c1=L.noteChanges(new Map(),k1,shown1,shown1.map(r=>({...r})),i=>i>=1);
  // Second reading lists DEP first as spending and SHOP as money in.
  const r2=[{date:'d',description:'DEP',category:'',amount:500,currency:'USD'},{date:'d',description:'SHOP',category:'',amount:-25,currency:'USD'}];
  const k2=L.rowKeys(r2,i=>i>=1,true);
  const a2=L.applyChanges(r2,k2,c1,i=>i>=1);
  const shown2=a2.rows.map((r,i)=>({...r,removed:i===0}));
  const c2=L.noteChanges(c1,k2,shown2,shown2.map(r=>({...r})),i=>i>=1);
  // Third reading = first again.
  const a3=L.applyChanges(r1.map(r=>({...r,category:''})),k1,c2,i=>i>=1);
  assert.equal(a3.removed.size,0,'nothing the person did not touch is forced in or out');
  assert.deepEqual(k1.slice().sort(),k2.slice().sort(),'the same names in both readings');
 });
 test('two identical lines keep their own names',()=>{
  const k=L.rowKeys([{date:'d',description:'BUS',amount:-5,currency:'JPY'},{date:'d',description:'BUS',amount:-5,currency:'JPY'}]);
  assert.notEqual(k[0],k[1]);
 });
 test('what the person decided wins over the duplicate default after a Flip',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.ok(main.indexOf('for (const i of duplicates.keys()) leftOut.add(i);')<main.indexOf('for (const [i, out] of carried)'));
 });
}

// 2026-12-11 re-review round 2.
{
 const L=load('src/services/ledger.ts');
 test('a corrected receipt read again is shown as entered, so 80 and 100 are not both kept',()=>{
  const tx={id:'abc-0',date:'2026-12-01',description:'Lunch',amount:80,currency:'JPY'};
  assert.equal(L.sameEntry({id:'abc-0',date:'2026-12-01',description:'Lunch',amount:100,currency:'JPY'},tx),true);
  assert.equal(L.sameEntry({id:'abc-0',date:'2026-12-01',description:'Dinner',amount:100,currency:'JPY'},tx),false);
 });
 test('a row without an amount is never taken for an entry',()=>{
  assert.equal(L.maybeEntered({date:'d',description:'Lunch',amount:NaN,currency:'JPY'},{date:'d',description:'x',amount:1,currency:'JPY'}),false);
 });
 test('a row taking the number of an entry in another currency gets its own id',()=>{
  const out=L.draftRowsToSave([{id:'s-0',date:'d',description:'Shop',amount:10,currency:'EUR'}],[{id:'s-0',date:'d',description:'Shop',amount:10,currency:'USD'}],'s');
  assert.notEqual(out[0].id,'s-0');
 });
 test('two identical statement lines both get saved',()=>{
  const ids=L.statementIds([{date:'d',description:'BUS',amount:5,currency:'JPY'},{date:'d',description:'BUS',amount:5,currency:'JPY'}]);
  assert.notEqual(ids[0],ids[1]);
  assert.match(ids[0],/^csv-[0-9a-z]+$/,'the first keeps the id earlier imports gave it');
 });
 test('a refund 0.11.0 entered as +30 is corrected by the new reading, not repeated (100 spent, 30 back: 70)',()=>{
  const old={id:'csv-x',date:'2026-11-20',description:'REFUND SHOP',amount:30,currency:'JPY'};
  assert.equal(L.flippedTwin({date:'2026-11-20',description:'REFUND SHOP',amount:-30,currency:'JPY'},old),true);
  assert.equal(L.flippedTwin({date:'2026-11-20',description:'REFUND SHOP',amount:30,currency:'JPY'},old),false,'the same sign is a repeat, not a correction');
  assert.equal(L.flippedTwin({date:'2026-11-20',description:'REFUND SHOP',amount:-30,currency:'JPY'},{...old,id:'abc-0'}),false,'only statement entries');
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/await this\.dataService\.updateTransaction\(twin,/);
 });
}
{
 test('a draft is reused only for the same member; new members get their own folder; a changed note is neither moved nor copied',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/drafts\.find\(d => d\.hash === hash && d\.userId === owner\)/);
  assert.match(main,/if \(file && unchanged && draft\.appendArchive\)/);
  assert.match(main,/if \(file && unchanged && draft\.archive && !keepOriginal\)/);
  const settings=require('node:fs').readFileSync('src/settings.ts','utf8');
  assert.match(settings,/s\.users\.some\(user => user\.folder === folder\)/);
 });
}

// 2026-12-11 Gemini re-review round 2
{
 const L=load('src/services/ledger.ts');
 const tx=(o)=>({id:'csv-a',date:'2026-12-01',description:'UNIQLO',amount:5000,currency:'JPY',category:'购物消费',...o});
 test('a same-day purchase is not taken for a refund entered the wrong way round',()=>{
  const ledger=[tx()];
  // The updated statement lists the purchase and the return: the purchase takes its entry, the return is new.
  assert.equal(L.matchTwins([{date:'2026-12-01',description:'UNIQLO',amount:5000,currency:'JPY'},{date:'2026-12-01',description:'UNIQLO',amount:-5000,currency:'JPY'}],ledger).size,0);
 });
 test('a refund already entered the right way leaves the old +30 alone (100 and -30 stay 70)',()=>{
  const ledger=[tx({id:'csv-s',description:'SHOP',amount:100}),tx({id:'csv-r',description:'REFUND SHOP',amount:30}),tx({id:'csv-r2',description:'REFUND SHOP',amount:-30})];
  assert.equal(L.matchTwins([{date:'2026-12-01',description:'SHOP',amount:100,currency:'JPY'},{date:'2026-12-01',description:'REFUND SHOP',amount:-30,currency:'JPY'}],ledger).size,0);
 });
 test('both lines of a statement with a charge and its return, read again, are repeats',()=>{
  const ledger=[tx(),tx({id:'csv-b',amount:-5000})];
  assert.equal(L.matchTwins([{date:'2026-12-01',description:'UNIQLO',amount:5000,currency:'JPY'},{date:'2026-12-01',description:'UNIQLO',amount:-5000,currency:'JPY'}],ledger).size,0);
 });
 test('income is never rewritten as a refund, and one entry is corrected by one row at most',()=>{
  assert.equal(L.matchTwins([{date:'2026-12-01',description:'ACME',amount:-500,currency:'USD'}],[tx({description:'ACME',amount:500,currency:'USD',category:'收入 / 其他收入'})]).size,0);
  const twins=L.matchTwins([{date:'2026-12-01',description:'REFUND SHOP',amount:-30,currency:'JPY'},{date:'2026-12-01',description:'REFUND SHOP',amount:-30,currency:'JPY'}],[tx({description:'REFUND SHOP',amount:30})]);
  assert.equal(twins.size,1);
  assert.ok(twins.has(0));
 });
 test('the correction runs after the new rows are saved, only for rows shown as corrections, and keeps the payment method',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.ok(main.indexOf('await this.saveTransactions(fresh, userId')<main.indexOf('await this.dataService.updateTransaction(twin,'));
  assert.match(main,/const twin = at === undefined \? undefined : twins\.get\(at\);\n\t\t\treturn twin && flippedTwin\(row, twin\)/);
  assert.match(main,/paymentMethod: row\.paymentMethod \|\| twin\.paymentMethod/);
 });
 test('a charge and a same-size return on one day keep their own edits across a Flip',()=>{
  const isIncome=i=>i>=1;
  // First reading: spending -100 is a refund row… here: row 0 spending 100, row 1 income 100 (same key).
  const r1=[{date:'d',description:'ACME',category:'',amount:100,currency:'USD'},{date:'d',description:'ACME',category:'',amount:100,currency:'USD'}];
  const k1=L.rowKeys(r1,isIncome,false);
  assert.notEqual(k1[0],k1[1]);
  const shown=r1.map(r=>({...r}));
  const edited=[{...shown[0],description:'EditedSpending'},{...shown[1]}];
  const changes=L.noteChanges(new Map(),k1,shown,edited,isIncome);
  // Flipped: the old income comes first as spending, the old spending second as income.
  const r2=[{date:'d',description:'ACME',category:'',amount:100,currency:'USD'},{date:'d',description:'ACME',category:'',amount:100,currency:'USD'}];
  const out=L.applyChanges(r2,L.rowKeys(r2,isIncome,true),changes,isIncome);
  assert.equal(out.rows[1].description,'EditedSpending','the edit follows its row, not the position');
  assert.equal(out.rows[0].description,'ACME');
 });
 test('a category is carried over a Flip only where it fits: income on income, the rest on the rest',()=>{
  const shown=[{date:'d',description:'SHOP',category:'',amount:-25,currency:'USD'}];
  const changes=L.noteChanges(new Map(),L.rowKeys(shown,()=>false,false),shown,[{...shown[0],category:'收入 / 其他收入'}],()=>false);
  const fresh=[{date:'d',description:'SHOP',category:'',amount:25,currency:'USD'}];
  assert.equal(L.applyChanges(fresh,L.rowKeys(fresh,()=>false,true),changes,()=>false).rows[0].category,'','no income category on spending');
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/const cleared = carry\.changes\.get\(keys\[i\] \?\? ''\)\?\.category === '';/);
 });
 test('two members dropping the same receipt get separate drafts',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/for \(let n = 2; this\.settings\.drafts\.some\(d => d\.id === id\); n\+\+\) id = `\$\{hash\.slice\(0, 16\)\}-\$\{n\}`;/);
  assert.notEqual(L.withDraftIds([{date:'d'}],'h'.repeat(64),'-2')[0].id,L.withDraftIds([{date:'d'}],'h'.repeat(64))[0].id);
 });
}

// 2026-12-11 patch rule: no data loss, no money recorded wrong
{
 const L=load('src/services/ledger.ts');
 test('a row ticked in over an id the ledger already has is entered under the next free id',()=>{
  const first=L.statementIds([{date:'d',description:'BUS',amount:5,currency:'JPY'}])[0];
  const again=L.statementIds([{date:'d',description:'BUS',amount:5,currency:'JPY'}],new Set([first]));
  assert.equal(again[0],`${first}-2`);
  assert.equal(L.statementIds([{date:'d',description:'BUS',amount:5,currency:'JPY'}])[0],first,'with nothing taken, the id 0.10.1 gave');
 });
 test('a receipt read again is checked against the ledger with its entry ids, so a corrected entry is found',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/const draftRows = withDraftIds\(draft\.rows, draft\.hash, draft\.id\.slice\(16\)\);\n\t\tconst duplicates = await this\.findDuplicates\(draftRows, draft\.userId\);/);
  const rows=L.withDraftIds([{date:'2026-12-01',description:'Cafe',amount:100,currency:'JPY'}],'h'.repeat(64));
  assert.equal(L.sameEntry(rows[0],{id:rows[0].id,date:'2026-12-01',description:'Cafe',amount:80,currency:'JPY'}),true);
 });
 const original={...tx,id:'owner',userId:'a',amount:300,baseAmount:300};
 const shares=[{userId:'default',amount:100},{userId:'c',amount:100}];
 function splitFixture(folder='Moved'){
  const f=fixture(L.renderTransaction(original)+'\n');
  f.service.settings.users=[{id:'a',folder:'Finance'},{id:'default',folder},{id:'c',folder:'Third'}];
  return f;
 }
 async function splitTotal({service,contents}){
  let total=0;
  for(const path of contents.keys())total+=(await service.parseMonthlyFile(service.app.vault.getAbstractFileByPath(path))).total;
  return total;
 }
 test('a split that cannot write a member\'s share is taken back',async()=>{
  for(const folder of ['Moved','Finance']){
   const f=splitFixture(folder);
   const vault=f.service.app.vault,process=vault.process;
   vault.process=async(file,fn)=>{
    if(file.path.startsWith('Third/'))throw Error('write failed');
    await process(file,fn);
   };
   await assert.rejects(f.service.splitTransaction(original,shares),/write failed/);
   assert.equal(await splitTotal(f),300);
   assert.equal((await f.service.parseMonthlyFile(f.file)).transactions[0].sourceRow,L.renderTransaction(original));
  }
 });
 test('a split rolls back a share written before its report fails',async()=>{
  const f=splitFixture(),manager=f.service.app.fileManager,update=manager.processFrontMatter;
  manager.processFrontMatter=async(file,fn)=>{
   if(file.path.startsWith('Moved/')){
    assert.equal((await f.service.parseMonthlyFile(file)).total,100);
    manager.processFrontMatter=update;
    throw Error('report failed');
   }
   await update(file,fn);
  };
  await assert.rejects(f.service.splitTransaction(original,shares),/report failed/);
  assert.equal(await splitTotal(f),300);
  assert.equal((await f.service.parseMonthlyFile(f.file)).total,300);
 });
 test('a failed split preserves a concurrent edit to the original entry',async()=>{
  const f=splitFixture(),vault=f.service.app.vault,process=vault.process;
  vault.process=async(file,fn)=>{
   if(file.path.startsWith('Third/')){
    await process(f.file,text=>text.replace(/Coffee( \(AA\))?/,'Lunch'));
    throw Error('write failed');
   }
   await process(file,fn);
  };
  await assert.rejects(f.service.splitTransaction(original,shares),/write failed/);
  const owner=await f.service.parseMonthlyFile(f.file);
  assert.equal(owner.transactions[0].description,'Lunch');
  assert.equal(owner.total,300);
  assert.equal(await splitTotal(f),300);
 });
 test('a split checks the original again after writing the other shares',async()=>{
  const f=splitFixture(),vault=f.service.app.vault,process=vault.process;
  vault.process=async(file,fn)=>{
   await process(file,fn);
   if(file.path.startsWith('Moved/'))await process(f.file,text=>text.replace(/Coffee( \(AA\))?/,'Lunch'));
  };
  await assert.rejects(f.service.splitTransaction(original,shares));
  assert.equal((await f.service.parseMonthlyFile(f.file)).transactions[0].description,'Lunch');
  assert.equal(await splitTotal(f),300);
 });
 test('split rollback reports a refresh failure after removing the share',async()=>{
  const notices=[];
  const {DataService}=load('src/services/DataService.ts',{TFile,TFolder,Notice:class{constructor(message){notices.push(message);}}});
  const f=splitFixture(),service=new DataService(f.service.app,f.service.settings);
  const path=service.ledgerPath('Moved','2026-09');
  let refreshes=0;
  service.updateMonthlyFileVisuals=async()=>{
   throw Error(++refreshes===1?'initial report failed':'rollback report failed');
  };
  await assert.rejects(service.splitTransaction(original,shares),/initial report failed/);
  assert.equal(refreshes,2);
  assert.equal(await splitTotal(f),300);
  assert.equal(notices.length,1);
  assert.ok(notices[0].includes(path));
  assert.match(notices[0],/report|报表/i);
  assert.doesNotMatch(notices[0],/remaining share|还留有分账记录/i);
 });
 test('split rollback keeps an edited share and flags the ledger for review',async()=>{
  const notices=[];
  const {DataService}=load('src/services/DataService.ts',{TFile,TFolder,Notice:class{constructor(message){notices.push(message);}}});
  const f=splitFixture(),vault=f.service.app.vault,process=vault.process;
  const service=new DataService(f.service.app,f.service.settings);
  const path=service.ledgerPath('Moved','2026-09');
  vault.process=async(file,fn)=>{
   if(file.path.startsWith('Third/')){
    await process(vault.getAbstractFileByPath(path),text=>text.replace('Coffee (AA)','Edited'));
    throw Error('write failed');
   }
   await process(file,fn);
  };
  await assert.rejects(service.splitTransaction(original,shares),/write failed/);
  assert.match(f.contents.get(path),/Edited/);
  assert.ok(notices.some(message=>message.includes(path)));
 });
 test('a split in a shared ledger still targets the selected legacy row',async()=>{
  const row='| 2026-09-19 | Coffee | Food | 300.00 | JPY | 1 | 300.00 | Cash |  ';
  const f=splitFixture('Finance');
  f.contents.set(f.file.path,'# Ledger\n| 日期 | 描述 | 分类 | 原始金额 | 币种 | 汇率 | 本币金额 | 支付方式 |\n'+row+'\n'+row+'\n');
  const before=await f.service.parseMonthlyFile(f.file,'a');
  await f.service.splitTransaction(before.transactions[1],shares);
  const after=await f.service.parseMonthlyFile(f.file);
  assert.equal(after.transactions[0].sourceRow,row);
  assert.deepEqual(Array.from(after.transactions,t=>t.amount),[300,100,100]);
  assert.equal(await splitTotal(f),600);
 });
 test('two members set to one folder do not count its ledgers twice',()=>{
  const ds=require('node:fs').readFileSync('src/services/DataService.ts','utf8');
  assert.match(ds,/if \(scanned\.has\(key\)\) continue;/);
 });
}

// 2026-12-11 final review
{
 test('a correction shown on a row is applied to that row\'s entry even when the purchase beside it was left out',()=>{
  const main=require('node:fs').readFileSync('src/main.ts','utf8');
  assert.match(main,/rows\.map\(\(row, i\) => \(\{ \.\.\.row, reviewRow: i \}\)\)/);
 });
 test('a refund stays a refund while its amount box is emptied or a 0 is typed',()=>{
  const modal=require('node:fs').readFileSync('src/modals/ReviewImportModal.ts','utf8');
  assert.match(modal,/row\.amount = refund \? -value : value;/);
  assert.doesNotMatch(modal,/row\.amount = entryKind\(row\) === 'refund' \? -value : value;/);
 });
}
test('the budget card counts this month on this computer\'s calendar',()=>{
 const dash=require('node:fs').readFileSync('src/DashboardView.ts','utf8');
 assert.doesNotMatch(dash,/new Date\(\)\.toISOString\(\)\.slice\(0, 7\)/);
});
