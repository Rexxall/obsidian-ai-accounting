// data.json that cannot be read: never written over unseen, and taken back once it is whole again.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {load}=require('./load.cjs');
const stub=class{};
const views={Plugin:stub,ItemView:stub,PluginSettingTab:stub,SettingPage:stub,Modal:stub,BasesView:stub,Component:stub,TFile:stub,TFolder:stub,normalizePath:p=>p,getLinkpath:l=>l};
const Plugin=load('src/main.ts',views,{TextDecoder,Uint8Array,ArrayBuffer,window:{setTimeout:fn=>setTimeout(fn,0),clearTimeout}}).default;
const SAVED=JSON.stringify({financeFolderPath:'My/Money',baseCurrency:'JPY',ledgerNames:{ledger:'Ledger ',archive:'Ledger sources '},users:[],aiServices:[],drafts:[{id:'old',hash:'h1',rows:[]}]});
async function start(text,locked=false){
 const files=new Map(text===null?[]:[['plug/data.json',text]]),plugin=new Plugin();
 Object.assign(plugin,{manifest:{id:'ai-accounting',dir:'plug'},
  loadData:async()=>{if(!files.has('plug/data.json'))return null;try{return locked?undefined:JSON.parse(files.get('plug/data.json'));}catch{return undefined;}},
  saveData:async data=>{files.set('plug/data.json',JSON.stringify(data));}});
 plugin.app={secretStorage:{getSecret:()=>null,setSecret(){}},workspace:{onLayoutReady:fn=>fn()},vault:{configDir:'cfg',adapter:{
  exists:async p=>files.has(p),read:async p=>files.get(p),
  readBinary:async p=>{if(locked)throw Error('EACCES');return new TextEncoder().encode(files.get(p));},
  writeBinary:async(p,bytes)=>{files.set(p,new TextDecoder().decode(bytes));}}}};
 await plugin.loadSettings();
 return {plugin,files,copies:()=>[...files].filter(([p])=>p.includes('unreadable')).map(([,t])=>t)};
}
test('a settings file that cannot be read is left alone at the start and copied before the first save',async()=>{
 const half=SAVED.slice(0,60),x=await start(half);
 assert.deepEqual([...x.files],[['plug/data.json',half]],'starting writes nothing');
 await x.plugin.saveSettings();await x.plugin.saveSettings();
 assert.deepEqual(x.copies(),[half]);
 assert.notEqual(x.files.get('plug/data.json'),half);
});
test('a settings file that can be neither read nor copied is left alone',async()=>{
 const x=await start(SAVED,true);
 await x.plugin.saveSettings();
 assert.deepEqual([...x.files],[['plug/data.json',SAVED]]);
});
test('once the file is whole again its settings come back in the object the services hold, with drafts made meanwhile',async()=>{
 const x=await start(SAVED.slice(0,60)),held=x.plugin.settings;
 x.files.set('plug/data.json',SAVED);
 x.plugin.settings.drafts.push({id:'new',hash:'h2',rows:[]});
 await x.plugin.saveSettings();
 assert.equal(x.plugin.settings,held);
 assert.equal(held.financeFolderPath,'My/Money');
 assert.equal([...held.drafts].map(d=>d.id).sort().join(),'new,old');
 assert.equal(JSON.parse(x.files.get('plug/data.json')).financeFolderPath,'My/Money');
 assert.deepEqual(x.copies(),[]);
});
test('a new install starts without a copy',async()=>{
 const x=await start(null);await x.plugin.saveSettings();
 assert.deepEqual([...x.files.keys()],['plug/data.json']);
});
