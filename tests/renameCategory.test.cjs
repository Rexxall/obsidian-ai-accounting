const {test}=require('node:test'),assert=require('node:assert/strict');
const {load}=require('./load.cjs');

class TFile{constructor(path){this.path=path;this.basename=path.split('/').pop().replace(/\.md$/,'');this.extension='md';this.stat={mtime:1};}}
class TFolder{constructor(children){this.children=children;}}
const notices=[];
const {DataService}=load('src/services/DataService.ts',{TFile,TFolder,Notice:class{constructor(m){notices.push(m);}}});
const {renderTransaction}=load('src/services/ledger.ts');

const row=(id,category,description='Lunch')=>renderTransaction({id,date:'2026-12-01',description,category,amount:10,currency:'CNY',rate:1,baseAmount:10,paymentMethod:'Cash'});
async function rename(rows,from,to){
 const file=new TFile('Finance/账本 2026-12.md'),folder=new TFolder([file]);
 let text='| 日期 | 描述 | 分类 | 原始金额 | 币种 | 汇率 (CNY) | 本币金额 (CNY) | 支付方式 |\n| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n'+rows.join('\n')+'\n';
 const app={vault:{getAbstractFileByPath:p=>p==='Finance'?folder:p===file.path?file:null,read:async()=>text,process:async(f,fn)=>{text=fn(text);file.stat.mtime++;}},fileManager:{processFrontMatter:async(f,fn)=>fn({})}};
 const service=new DataService(app,{financeFolderPath:'Finance',baseCurrency:'CNY',users:[],ledgerNames:{ledger:'账本 '}});
 await service.updateCategoryBatch(from,to);
 const stats=await service.parseMonthlyFile(file);
 return {text,categories:Array.from(stats.transactions,t=>t.category),transactions:stats.transactions};
}

test('Renaming a category reaches entries the plugin wrote, with their IDs kept',async()=>{
 const r=await rename([row('a','餐饮'),row('b','餐饮 / 午餐'),row('c','餐饮美食 / 午餐')],'餐饮','吃饭');
 assert.deepEqual(r.categories,['吃饭','吃饭 / 午餐','餐饮美食 / 午餐']);
 assert.deepEqual(Array.from(r.transactions,t=>t.id),['a','b','c']);
});
test('Renaming a subcategory from the chart leaves its siblings alone, however the separator was typed',async()=>{
 const r=await rename([row('a','餐饮 / 午餐'),row('b','餐饮/午餐'),row('c','餐饮>午餐'),row('d','餐饮 / 晚餐'),row('e','餐饮：午餐 / 外带')],'餐饮 / 午餐','餐饮 / 中饭');
 assert.deepEqual(r.categories,['餐饮 / 中饭','餐饮 / 中饭','餐饮 / 中饭','餐饮 / 晚餐','餐饮 / 中饭 / 外带']);
});
test('The chart names 一般 and 其他支出 rename the entries they stand for',async()=>{
 assert.deepEqual((await rename([row('a','餐饮'),row('b','餐饮 / 午餐')],'餐饮 / 一般','餐饮 / 杂')).categories,['餐饮 / 杂','餐饮 / 午餐']);
 assert.deepEqual((await rename([row('a',''),row('b','其他支出 / 一般')],'其他支出','杂项')).categories,['杂项','杂项 / 一般']);
});
test('Renaming keeps descriptions with a pipe, rows typed by hand and every other cell',async()=>{
 const hand='| 2026-12-02 | A \\| B | Food | 5.00 | CNY | 1 | 5.00 | Cash |';
 const r=await rename([row('a','Food','x|y & z'),hand],'Food','Eat|Out');
 assert.deepEqual(r.categories,['Eat|Out','Eat|Out']);
 assert.deepEqual(Array.from(r.transactions,t=>t.description),['x|y & z','A | B']);
 assert.ok(r.text.includes('| 2026-12-02 | A \\| B | Eat&#124;Out | 5.00 | CNY | 1 | 5.00 | Cash |'));
});
