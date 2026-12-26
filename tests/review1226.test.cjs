// 2026-12-26 review: entries that could be deleted, repeated, misfiled or written to the wrong note.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {load}=require('./load.cjs');
class TFile{constructor(path){this.path=path;this.name=path.split('/').pop();this.basename=this.name.replace(/\.md$/,'');this.extension='md';this.stat={mtime:1};}}
class TFolder{constructor(path,children){this.path=path;this.children=children;}}
const notices=[];
const Notice=class{constructor(message){notices.push(message);this.messageEl={};}setMessage(){}hide(){}};
const L=load('src/services/ledger.ts');
const {DataService}=load('src/services/DataService.ts',{TFile,TFolder,Notice});
const stub=class{};
const views={Plugin:stub,ItemView:stub,PluginSettingTab:stub,SettingPage:stub,Modal:stub,BasesView:stub,Component:stub,TFile,TFolder,Notice,normalizePath:p=>p,getLinkpath:link=>link.split('#')[0]};
const {DashboardView}=load('src/DashboardView.ts',views,{TextDecoder});
const Plugin=load('src/main.ts',views,{TextDecoder}).default;
const plain=v=>JSON.parse(JSON.stringify(v));
const tx={date:'2026-09-19',description:'Coffee',category:'Food',amount:500,currency:'JPY',rate:1,baseAmount:500,paymentMethod:'Cash'};
const legacy='| 2026-09-19 | Coffee | Food | 500.00 | JPY | 1 | 500.00 | Cash |';

function vault(notes={},settings={}){
 const files=new Map(),contents=new Map();
 for(const [path,text] of Object.entries(notes)){files.set(path,new TFile(path));contents.set(path,text);}
 const app={vault:{
  getAbstractFileByPath:p=>files.get(p)??([...files.keys()].some(f=>f.startsWith(p+'/'))?new TFolder(p,[...files.values()].filter(f=>f.path.slice(0,f.path.lastIndexOf('/'))===p)):undefined),
  getMarkdownFiles:()=>[...files.values()],
  read:async f=>contents.get(f.path),createFolder:async()=>{},
  create:async(p,s)=>{const f=new TFile(p);files.set(p,f);contents.set(p,s);return f;},
  process:async(f,fn)=>{contents.set(f.path,fn(contents.get(f.path)));f.stat.mtime++;}
 },fileManager:{processFrontMatter:async(f,fn)=>{fn({});}}};
 app.vault.getFolderByPath=p=>{const found=app.vault.getAbstractFileByPath(p);return found instanceof TFolder?found:null;};
 const all={financeFolderPath:'Finance',baseCurrency:'JPY',users:[{id:'default',name:'Me',folder:'Finance'}],ledgerNames:{ledger:'Ledger ',archive:'Ledger sources '},...settings};
 return {app,files,contents,settings:all,service:new DataService(app,all)};
}

test('two panes deleting the same one of two identical old rows remove one row, not both',async()=>{
 const {files,contents,service,app,settings}=vault({'Finance/2026-09.md':`${legacy}\n${legacy}\n`});
 const file=files.get('Finance/2026-09.md');
 const paneA=(await service.parseMonthlyFile(file)).transactions[0];
 const paneB=(await new DataService(app,settings).parseMonthlyFile(file)).transactions[0];
 service.updateMonthlyFileVisuals=async()=>{};
 await service.deleteTransaction(paneA);
 await assert.rejects(service.deleteTransaction(paneB));
 assert.equal(contents.get(file.path).split('\n').filter(line=>line===legacy).length,1);
});
test('splitting several identical old rows at once splits each of them',()=>{
 const rows=[1,2,3].map(sourceLine=>({...tx,sourceRow:legacy,sourceLine,sourcePath:'a',sourceCopies:3}));
 L.rowChanged(rows,rows[0]);
 assert.deepEqual(rows.map(row=>row.sourceCopies),[3,2,2]);
 assert.equal(L.locateTransaction(['x','changed',legacy,legacy],rows[1]),2);
});

test('a refund is matched to the purchase on its own card, whichever card comes first in the ledger',()=>{
 const buy=(id,paymentMethod)=>({id,date:'2026-12-01',description:'UNIQLO',amount:5000,currency:'JPY',category:'购物消费',paymentMethod});
 const rows=[{...buy('','B'),id:undefined},{...buy('','B'),id:undefined,amount:-5000}];
 assert.equal(L.matchTwins(rows,[buy('csv-a','A'),buy('csv-b','B')]).size,0,'the purchase on B is already entered and stays a purchase');
 const refund=[{...buy('','A'),id:undefined},{...buy('','B'),id:undefined,amount:-5000}];
 assert.equal(L.matchTwins(refund,[buy('csv-b','B')]).get(1)?.id,'csv-b','a purchase on A does not stand in the way of correcting B');
});

const monthly='---\ntags: [monthly]\n---\n# 2026-09\n\nA good month.\n';
test('an ordinary monthly note in the ledger folder is left alone; the entry gets a ledger of its own',async()=>{
 const {contents,service}=vault({'Finance/2026-09.md':monthly});
 await service.appendBatchToMonthlyReport('2026-09',[tx],'default');
 assert.equal(contents.get('Finance/2026-09.md'),monthly);
 assert.match(contents.get('Finance/Ledger 2026-09.md'),/Coffee/);
});
test('an old ledger without the prefix is still written to',async()=>{
 for(const text of [legacy+'\n','---\ntotal_expense: 0\n---\n\n# x\n','| 日期 | 描述 | 分类 |\n','']){
  const {files,contents,service}=vault({'Finance/2026-09.md':text});
  await service.appendBatchToMonthlyReport('2026-09',[{...tx,description:'New'}],'default');
  assert.match(contents.get('Finance/2026-09.md'),/New/);assert.equal(files.size,1);
 }
});
test('renaming ledgers leaves ordinary monthly notes out',async()=>{
 const {app,settings,service}=vault({'Finance/2026-08.md':legacy,'Finance/2026-09.md':monthly});
 const plugin=new Plugin();Object.assign(plugin,{app,settings,dataService:service});
 assert.deepEqual(plain((await plugin.bareLedgerRenames()).map(item=>item.to)),['Finance/Ledger 2026-08.md']);
});
test('links follow only the ledgers that were renamed',()=>{
 const {app,files,settings}=vault({'Finance/2026-08.md':legacy,'Finance/2026-09.md':legacy,'Note.md':''});
 const plugin=new Plugin();Object.assign(plugin,{app,settings});
 app.metadataCache={getFileCache:f=>f.path==='Note.md'?{links:[{link:'Finance/2026-08'},{link:'Finance/2026-09'}]}:null,getFirstLinkpathDest:p=>files.get(p+'.md')};
 const plan=['08','09'].map(m=>({file:files.get(`Finance/2026-${m}.md`),to:`Finance/Ledger 2026-${m}.md`}));
 const all=plugin.linkRewritesFor(plan).rewrites.get(files.get('Note.md'));
 assert.deepEqual([...plugin.linksOf(all,new Set([plan[0].file]))],[['Finance/2026-08','Finance/Ledger 2026-08']]);
});

const three=[{id:'a',name:'A',folder:'A'},{id:'b',name:'B',folder:'B'},{id:'c',name:'C',folder:'C'}];
test('an even split that stops half-way is taken back, so entering it again does not repeat it',async()=>{
 const {app,contents,service}=vault({},{users:three});
 const process=app.vault.process;
 app.vault.process=async(file,fn)=>{if(file.path.startsWith('C/'))throw Error('write failed');await process(file,fn);};
 await assert.rejects(service.appendSplit('2026-09',tx,['a','b','c']),/write failed/);
 assert.doesNotMatch([...contents.values()].join('\n'),/Coffee/);
 app.vault.process=process;
 await service.appendSplit('2026-09',tx,['a','b','c']);
 assert.equal([...contents.values()].join('\n').match(/\| Coffee \|/g).length,3);
});
test('an entry that was saved is not reported as failed when only its report could not be refreshed',async()=>{
 const {contents,service}=vault();
 service.updateMonthlyFileVisuals=async()=>{throw Error('report failed');};
 notices.length=0;
 await service.appendBatchToMonthlyReport('2026-09',[tx],'default');
 assert.match(contents.get('Finance/Ledger 2026-09.md'),/Coffee/);
 assert.equal(notices.length,1);
});
test('a split looks in the file the entry came from, also after the first member moved to another folder',async()=>{
 const {files,contents,service}=vault({'Finance/Ledger 2026-09.md':legacy+'\n','Mine/Ledger 2026-09.md':legacy+'\n'},{users:[{id:'default',name:'Me',folder:'Mine'},{id:'b',name:'B',folder:'B'}]});
 const row=(await service.parseMonthlyFile(files.get('Mine/Ledger 2026-09.md'))).transactions[0];
 await service.splitTransaction(row,[{userId:'b',amount:250}]);
 assert.equal(contents.get('Finance/Ledger 2026-09.md'),legacy+'\n');
 assert.match(contents.get('Mine/Ledger 2026-09.md'),/250\.00/);
});

const view=(extra={})=>Object.assign(Object.create(DashboardView.prototype),{chartScope:'month',currentDate:new Date(2026,9,1),selectedUserId:'all'},extra);
test('after moving to another month, the list and new entries are in that month',()=>{
 const v=view({selectedTransactionDate:'2026-10'});
 v.adjustDate(1);
 assert.equal(v.viewedPeriod(),'2026-11');
 v.chartScope='year';assert.equal(v.viewedPeriod(),'2026');
 v.chartScope='day';assert.equal(v.viewedPeriod(),'2026-11-01');
});
test('one month on from the 31st is the next month, and back again',()=>{
 const v=view({currentDate:new Date(2026,0,31)});
 v.adjustDate(1);assert.equal(v.viewedPeriod(),'2026-02');
 v.currentDate=new Date(2026,11,31);v.adjustDate(-1);assert.equal(v.viewedPeriod(),'2026-11');
 v.currentDate=new Date(2028,1,29);v.chartScope='year';v.adjustDate(1);assert.equal(v.currentDate.getMonth(),1);
});
test('an entry goes to the member shown when it was entered, not the one shown when the rate arrives',async()=>{
 const saved=[];
 const v=view({selectedUserId:'a'});
 v.plugin={settings:{currentUser:'a',users:three,baseCurrency:'JPY'},dataService:{appendBatchToMonthlyReport:async(month,rows,userId)=>saved.push([month,userId]),appendSplit:async(month,row,ids)=>saved.push([month,...ids])}};
 v.rateFor=async()=>{v.selectedUserId='b';return {baseAmount:1,rate:1};};
 const entry={date:'2026-09-19',description:'x',category:'Food',amount:1,currency:'USD',paymentMethod:'Cash'};
 assert.equal(await v.enter(entry),true);
 assert.equal(await v.enter(entry,['a','c']),true);
 assert.deepEqual(plain(saved),[['2026-09','a'],['2026-09','a','c']]);
 v.plugin.dataService.appendBatchToMonthlyReport=async()=>{throw Error('disk full');};
 notices.length=0;
 assert.equal(await v.enter(entry),false,'the form keeps what was typed');
 assert.deepEqual(notices,['disk full']);
});

test('a past entry without a rate is not copied to the daily note as 0',async()=>{
 const {files,contents,service}=vault({},{dailyJournalEnabled:true,dailyJournalFolderPath:'Daily',dailyJournalFilePattern:'YYYY-MM-DD'});
 await service.appendToDailyNote('2026-09-19',[{...tx,id:'none',currency:'USD',noRate:'USD',baseAmount:0}]);
 assert.equal(files.has('Daily/2026-09-19.md'),false);
 await service.appendToDailyNote('2026-09-19',[{...tx,id:'none',currency:'USD',rate:150,baseAmount:75000}]);
 assert.match(contents.get('Daily/2026-09-19.md'),/75000\.00/);
});

test('settings of the old plugin that could not be read are asked for again next time',async()=>{
 const start=async read=>{
  const plugin=new Plugin(),saved=[];
  Object.assign(plugin,{manifest:{id:'ai-accounting',dir:'x'},loadData:async()=>null,saveData:async data=>saved.push(data)});
  plugin.app={secretStorage:{getSecret:()=>null,setSecret(){}},workspace:{onLayoutReady:fn=>fn()},vault:{configDir:'.obsidian',adapter:{exists:async()=>true,read}}};
  await plugin.loadSettings();
  return {plugin,saved};
 };
 notices.length=0;
 const failed=await start(async()=>{throw Error('not downloaded yet');});
 assert.equal(failed.saved.length,0,'nothing is saved over the chance to import');
 assert.equal(notices.length,1);
 const next=await start(async()=>JSON.stringify({financeFolderPath:'Old/Finances'}));
 assert.equal(next.plugin.settings.financeFolderPath,'Old/Finances');
 assert.equal(next.saved.length,1);
});

const {migrateSettings,moveKeys}=load('src/services/migrate.ts');
const store=init=>{const m={...init};return {m,getSecret:n=>m[n]??null,setSecret:(n,v)=>{m[n]=v;}};};
const keyFor=(svc,keys)=>keys.getSecret(svc.ai.secretName||'custom-ai-api-key');
test('a service at an address of its own never falls back to the key of another address',()=>{
 const services=[{id:'b',enabled:true,ai:{provider:'custom',model:'m',baseUrl:'https://b.example/v1',secretName:'ai-accounting-endpoint-b'}},
  {id:'d',enabled:true,ai:{provider:'deepseek',model:'m',baseUrl:'https://proxy.example/v1',secretName:'ai-accounting-endpoint-d'}}];
 const keys=store({'custom-ai-api-key':'key-of-a','deepseek-api-key':'official'});
 moveKeys(services,keys);
 assert.equal(keyFor(services[0],keys),null);assert.equal(services[1].ai.secretName,'ai-accounting-endpoint-d');
});
test('an old service without a key does not pick up the key moved for another address',()=>{
 const s=migrateSettings({apiEndpoints:[{id:'1',name:'A',endpoint:'https://a.example/v1',apiKey:'a-test',model:'m',enabled:true},{id:'2',name:'B',endpoint:'https://b.example/v1',apiKey:'',model:'m',enabled:true}]},{users:[],aiServices:[]});
 const keys=store({});
 moveKeys(s.aiServices,keys);
 assert.equal(keyFor(s.aiServices[0],keys),'a-test');assert.equal(keyFor(s.aiServices[1],keys),null);
});
const {readKey,resolveProvider}=load('src/vendor/rex-ai-kit/index.ts');
test('an old service at its own address that was given the shared key name keeps reading that key, also after a reload',()=>{
 for(const [provider,name] of [['deepseek','deepseek-api-key'],['openai','openai-api-key'],['custom','custom-ai-api-key'],['gemini','gemini-api-key']]){
  const defaults={users:[],aiServices:[]},at='https://proxy.example/v1';
  const s=migrateSettings({apiEndpoints:[{id:'1',name:'Chosen',provider,endpoint:at,apiKeySecret:name,model:'m',enabled:true},{id:'2',name:'Never',provider,endpoint:'https://other.example/v1',model:'m',enabled:true}]},defaults);
  const keys=store({[name]:'chosen-test'});
  const readNow=svc=>readKey(keys,resolveProvider(svc.ai)); // what a request does
  const check=(services,when)=>{
   assert.equal(services[0].ai.provider,provider);assert.equal(services[0].ai.baseUrl,at);
   assert.equal(services[0].ai.secretName,name,`${provider} ${when}: the choice is on record`);
   assert.equal(readNow(services[0],keys),'chosen-test',`${provider} ${when}`);
   assert.equal(readNow(services[1],keys),null,`${provider} ${when}: never chosen`);
  };
  moveKeys(s.aiServices,keys);check(s.aiServices,'after the update');
  const again=migrateSettings(JSON.parse(JSON.stringify(s)),defaults);
  assert.equal(moveKeys(again.aiServices,keys),false);check(again.aiServices,'after a reload');
 }
});
