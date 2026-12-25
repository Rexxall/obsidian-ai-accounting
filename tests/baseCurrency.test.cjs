const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {load}=require('./load.cjs');

class TFile{constructor(path){this.path=path;this.basename=path.split('/').pop().replace(/\.md$/,'');this.extension='md';this.stat={mtime:1};}}
class TFolder{constructor(files){this.files=files;}get children(){return [...this.files.values()];}}
const {DataService}=load('src/services/DataService.ts',{TFile,TFolder});
const {renderTransaction}=load('src/services/ledger.ts');
const RATES={CNY_JPY:20,JPY_CNY:0.05,USD_JPY:150,USD_CNY:7.5};
const plain=x=>JSON.parse(JSON.stringify(x));

/** Two months: November kept in CNY, December in the report currency, JPY. */
function setup({rates=RATES,baseCurrency='JPY',november}={}){
 const files=new Map(),texts=new Map(),meta={},requests=[],folder=new TFolder(files);
 const add=(month,currency,rows)=>{const f=new TFile(`Finance/${month}.md`);files.set(f.path,f);texts.set(f.path,`---\ntotal_expense: 0\nbase_currency: ${currency}\n---\n\n| 日期 | 描述 | 分类 | 原始金额 | 币种 | 汇率 (${currency}) | 本币金额 (${currency}) | 支付方式 |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n${rows.map(renderTransaction).join('\n')}\n`);return f;};
 const row=(id,date,amount,currency,rate,category='餐饮')=>({id,date,description:id,category,amount,currency,rate,baseAmount:amount*rate,paymentMethod:'Card'});
 add('2026-11','CNY',november??[row('a','2026-11-01',100,'CNY',1),row('b','2026-11-02',10,'USD',7.2)]);
 add('2026-12','JPY',[row('c','2026-12-01',1000,'JPY',1)]);
 const app={vault:{adapter:{exists:async()=>false,write:async()=>{}},getAbstractFileByPath:p=>p==='Finance'?folder:files.get(p)??null,read:async f=>texts.get(f.path),create:async(p,s)=>{const f=new TFile(p);files.set(p,f);texts.set(p,s);return f;},process:async(f,fn)=>{texts.set(f.path,fn(texts.get(f.path)));f.stat.mtime++;}},fileManager:{processFrontMatter:async(f,fn)=>fn(meta[f.path]??={})}};
 const {FXService}=load('src/services/FXService.ts',{requestUrl:async({url})=>{
  const [,date,from,to]=/app\/([\d-]+|latest)\?from=(\w+)&to=(\w+)/.exec(url);requests.push(`${from}_${to}_${date}`);
  const rate=rates[`${from}_${to}`];if(!rate) throw new Error('404');return {status:200,json:{rates:{[to]:rate}}};
 }});
 const settings={financeFolderPath:'Finance',baseCurrency,users:[{id:'u',name:'U',folder:'Finance'}]};
 const fx=new FXService(app,'plugin'),service=new DataService(app,settings,fx);
 const all=async()=>{const s=await service.getAllData();return {total:s.reduce((t,m)=>t+m.total,0),rows:s.flatMap(m=>plain(m.transactions)),stats:s};};
 return {service,settings,fx,files,texts,meta,requests,all,row};
}
const line=(f,id)=>f.texts.get(`Finance/2026-${id==='c'?'12':'11'}.md`).split('\n').find(l=>l.includes(`aa:${id} `));

test('Entries of an earlier report currency are converted at their day\'s rate, not added as they are',async()=>{
 const f=setup(),r=await f.all();
 assert.equal(r.total,100*20+72*20+1000);
 assert.equal(r.stats.find(s=>s.month==='2026-11').categories['餐饮'],3440);
 f.settings.baseCurrency='CNY';
 assert.equal((await f.all()).total,100+72+1000*0.05,'switching back is read at once');
});
test('Reading after a switch rewrites nothing',async()=>{
 const f=setup(),before=new Map(f.texts);
 await f.all();
 assert.deepEqual([...f.texts],[...before]);
});
test('Without a rate the entry is listed, marked and kept out of the totals; a typed rate counts it',async()=>{
 const f=setup({rates:{}}),r=await f.all();
 assert.equal(r.total,1000);
 assert.deepEqual(plain(r.rows.filter(t=>t.noRate).map(t=>[t.id,t.noRate,t.baseAmount,t.amount])),[['a','CNY',0,100],['b','CNY',0,10]]);
 const asked=f.requests.length;
 await f.all();
 assert.equal(f.requests.length,asked,'a rate that could not be fetched is not asked for on every refresh');
 for(const d of ['2026-11-01','2026-11-02']) await f.fx.setManualRate('CNY','JPY',d,21);
 assert.equal((await f.all()).total,1000+172*21);
});
test('An entry added to an earlier month is written in that ledger\'s own currency',async()=>{
 const f=setup();
 await f.service.appendBatchToMonthlyReport('2026-11',[f.row('d','2026-11-03',2000,'JPY',1),f.row('e','2026-11-03',30,'CNY',20)],'u');
 assert.match(line(f,'d'),/\| 2000\.00 \| JPY \| 0\.050000 \| 100\.00 \|/);
 assert.match(line(f,'e'),/\| 30\.00 \| CNY \| 1\.000000 \| 30\.00 \|/);
 assert.equal(f.meta['Finance/2026-11.md'].total_expense,302);
 assert.match(f.texts.get('Finance/2026-11.md'),/本月总支出\*\*: `302\.00 CNY`/);
 assert.equal((await f.all()).total,302*20+1000);
});
test('Editing an earlier entry keeps its own rate and currency',async()=>{
 const f=setup(),tx=(await f.all()).stats.flatMap(s=>s.transactions).find(t=>t.id==='b');
 await f.service.updateTransaction(tx,{...tx,description:'renamed',amount:20,baseAmount:20*tx.rate});
 assert.match(line(f,'b'),/renamed \| 餐饮 \| 20\.00 \| USD \| 7\.200000 \| 144\.00 \|/);
 const g=setup({rates:{}}),old=(await g.all()).stats.flatMap(s=>s.transactions).find(t=>t.id==='a');
 await g.service.updateTransaction(old,{...old,category:'交通'});
 assert.match(line(g,'a'),/交通 \| 100\.00 \| CNY \| 1\.000000 \| 100\.00 \|/,'also without a rate');
});
test('Splitting an earlier entry keeps the two shares adding up',async()=>{
 const f=setup();f.settings.users.push({id:'v',name:'V',folder:'Finance'});
 const tx=(await f.all()).stats.flatMap(s=>s.transactions).find(t=>t.id==='a');
 await f.service.splitTransaction(tx,[{userId:'v',amount:40}]);
 assert.match(line(f,'a'),/\| 60\.00 \| CNY \| 1\.000000 \| 60\.00 \|/);
 assert.equal((await f.all()).total,(100+72)*20+1000);
});
test('Entries a switched version already added to an earlier month are told apart where the row shows it',async()=>{
 const f=setup({november:[{id:'a',date:'2026-11-01',description:'a',category:'餐饮',amount:100,currency:'CNY',rate:1,baseAmount:100},{id:'j',date:'2026-11-02',description:'j',category:'餐饮',amount:500,currency:'JPY',rate:1,baseAmount:500},{id:'k',date:'2026-11-03',description:'k',category:'餐饮',amount:10,currency:'CNY',rate:20,baseAmount:200}]});
 assert.equal((await f.all()).total,2000+500+200+1000);
});
test('A ledger in the report currency asks for no rate and reads as before',async()=>{
 const f=setup({baseCurrency:'CNY'});f.files.delete('Finance/2026-12.md');
 assert.equal((await f.all()).total,172);
 assert.deepEqual(f.requests,[]);
});
test('Half a currency code is not kept as the report currency; a whole one refreshes the page',async()=>{
 const stub=class{};let refreshed=0;
 const {AccountingSettingTab}=load('src/settings.ts',{PluginSettingTab:class{constructor(app){this.app=app;this.containerEl={addClass(){}};}update(){}},SettingPage:stub,Modal:stub,ItemView:stub,Plugin:stub});
 const settings={baseCurrency:'CNY',recurring:[],users:[]};
 const tab=new AccountingSettingTab({},{settings,register(){},saveSettings:async()=>{},refreshDashboards(){refreshed++;}});
 await tab.setControlValue('baseCurrency','JP');
 assert.deepEqual([settings.baseCurrency,refreshed],['CNY',0]);
 await tab.setControlValue('baseCurrency','jpy');
 assert.deepEqual([settings.baseCurrency,refreshed],['JPY',1]);
});
test('The Bases view adds up each currency on its own',()=>{
 const {sumByCurrency}=load('src/services/ledgerSums.ts');
 assert.deepEqual(plain(sumByCurrency([{amount:100,currency:'CNY'},{amount:1000,currency:'JPY'},{amount:50,currency:'CNY'}])),[{currency:'CNY',total:150,count:2,average:75,max:100},{currency:'JPY',total:1000,count:1,average:1000,max:1000}]);
 assert.match(readFileSync('src/LedgerBasesView.ts','utf8'),/note\.base_currency/);
});
test('The dashboard says how many entries have no rate and offers to enter it',()=>{
 const source=readFileSync('src/DashboardView.ts','utf8');
 assert.match(source,/new DataService\(this\.app, this\.plugin\.settings, this\.plugin\.fxService\)/);
 assert.match(source,/this\.plugin\.enterMissingRates\(/);
});
