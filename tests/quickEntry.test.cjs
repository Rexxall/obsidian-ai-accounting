const {test}=require('node:test'),assert=require('node:assert/strict');
const {parseQuickEntry,knownMethods}=require('./load.cjs').load('src/services/quickEntry.ts');
const {learn}=require('./load.cjs').load('src/services/categorize.ts');
const plain=x=>JSON.parse(JSON.stringify(x));
const memory=learn([{description:'Kamo River Coffee',category:'餐饮美食 / 咖啡'},{description:'さくらベーカリー',category:'餐饮美食 / 早餐'}]);
const ctx={today:'2026-12-07',currency:'JPY',methods:['PayPay','JCB信用卡','现金'],categories:memory.categories,memory};
const p=(line,c=ctx)=>plain(parseQuickEntry(line,c));

test('date, shop, amount with its currency, and a payment method in one line',()=>{
 const e=p('昨天 便利店午饭 680円 PayPay');
 assert.equal(e.date,'2026-12-06');assert.equal(e.amount,680);assert.equal(e.currency,'JPY');assert.equal(e.paymentMethod,'PayPay');
 assert.equal(e.description,'便利店午饭');assert.equal(e.category,'餐饮美食 / 午餐');assert.equal(e.categoryFrom,'word');
 assert.deepEqual(e.said,{date:true,currency:true,method:true});
});
test('nothing said means today, the default currency and no method',()=>{
 const e=p('午饭 34');
 assert.equal(e.date,'2026-12-07');assert.equal(e.amount,34);assert.equal(e.currency,'JPY');assert.equal(e.paymentMethod,'');
 assert.deepEqual(e.said,{date:false,currency:false,method:false});
});
test('a shop filed before gets the same category again',()=>{
 const e=p('Kamo River Coffee 620 现金');
 assert.equal(e.category,'餐饮美食 / 咖啡');assert.equal(e.categoryFrom,'history');assert.equal(e.paymentMethod,'现金');
});
test('the amount touching words, symbols and currency words',()=>{
 assert.equal(p('午饭680円').amount,680);assert.equal(p('午饭680円').description,'午饭');
 assert.deepEqual([p('coffee $4.50').amount,p('coffee $4.50').currency],[4.5,'USD']);
 assert.deepEqual([p('taxi 25 元').amount,p('taxi 25 元').currency],[25,'CNY']);
 assert.equal(p('book 1,540').amount,1540);
 assert.equal(p('rent 3k').amount,3000);
});
test('¥ follows the report side of yen and yuan: CNY when the default is CNY, else JPY',()=>{
 assert.equal(p('lunch ¥680').currency,'JPY');
 assert.equal(p('lunch ¥30',{...ctx,currency:'CNY'}).currency,'CNY');
});
test('a count inside a word is not the amount; the last amount is',()=>{
 const e=p('12/3 さくらベーカリー クロワッサン 2個 ¥480 PayPay');
 assert.equal(e.amount,480);assert.equal(e.date,'2026-12-03');assert.match(e.description,/2個/);
 assert.equal(e.category,'餐饮美食 / 早餐');
});
test('dates: M/D, M月D日, D号, ISO, Japanese words; a later day without a year is last year',()=>{
 assert.equal(p('12月5日 书 792').date,'2026-12-05');
 assert.equal(p('5号 书 792').date,'2026-12-05');
 assert.equal(p('2026-11-30 书 792').date,'2026-11-30');
 assert.equal(p('一昨日 本 792').date,'2026-12-05');
 assert.equal(p('12/25 gift 3000').date,'2025-12-25');
 assert.equal(p('2/30 x 10').date,'2026-12-07','an impossible date is left as words');
});
test('a payment method spelled as the ledger already has it',()=>{
 assert.equal(p('lunch 680 credit card').paymentMethod,'');// two words are not one method
 assert.equal(p('lunch 680 信用卡').paymentMethod,'JCB信用卡');
 assert.equal(p('lunch 680 suica').paymentMethod,'Suica');
 assert.equal(plain(parseQuickEntry('lunch 680 cash',{...ctx,methods:[]},true)).paymentMethod,'Cash');
});
test('refund words make it a refund',()=>{
 const e=p('退款 青空ドラッグ 968');assert.equal(e.kind,'refund');assert.equal(e.amount,968);
});
test('no amount gives null so nothing is saved',()=>{
 assert.equal(p('便利店').amount,null);
});
test('known payment methods, most used first',()=>{
 assert.deepEqual(plain(knownMethods([{paymentMethod:'现金'},{paymentMethod:'PayPay'},{paymentMethod:'PayPay'},{paymentMethod:'未分类'},{paymentMethod:''}])),['PayPay','现金']);
});

// 2026-12-11 review
test('HK$ and NT$ stay with the number; a decimal comma is a decimal',()=>{
 let e=p('coffee HK$50');assert.equal(e.amount,50);assert.equal(e.currency,'HKD');assert.equal(e.description,'coffee');
 e=p('train NT$100');assert.equal(e.amount,100);assert.equal(e.currency,'TWD');assert.equal(e.description,'train');
 e=p('coffee 12,50 EUR');assert.equal(e.amount,12.5);assert.equal(e.currency,'EUR');assert.equal(e.description,'coffee');
 e=p('ramen 1,540');assert.equal(e.amount,1540,'a thousands comma is still a thousands comma');
});
test('refund only as a word; a remembered income category is not used for spending',()=>{
 let e=p('nonrefundable ticket 100 USD');assert.equal(e.amount,100);assert.equal(e.kind,'expense','not a refund');
 const m=learn([{description:'ACME',category:'收入 / 工资'}]);
 e=p('ACME lunch 26',{...ctx,memory:m,categories:m.categories});
 assert.ok(!String(e.category).startsWith('收入'),'lunch at ACME is not pay');
});
test('a day without a month is the latest such day: this month, or last month if it has not come yet',()=>{
 assert.equal(p('30号 咖啡 20',{...ctx,today:'2026-12-11'}).date,'2026-11-30');
 assert.equal(p('5号 咖啡 20',{...ctx,today:'2026-12-11'}).date,'2026-12-05');
 assert.equal(p('31日 咖啡 20',{...ctx,today:'2026-12-11'}).date,'2026-10-31','November has no 31st');
});

// 2026-12-11 re-review
test('a comma between a date and a number is not a decimal comma; English income categories are not used for spending',()=>{
 const e=p('2 coffees 12/5,20 EUR',{...ctx,today:'2026-12-11'});
 assert.equal(e.date,'2026-12-05');assert.equal(e.amount,20);assert.equal(e.currency,'EUR');
 const m=learn([{description:'ACME',category:'Income / Salary'}]);
 const lunch=p('ACME lunch 26',{...ctx,memory:m,categories:m.categories});
 assert.ok(!/^Income/i.test(String(lunch.category)));
});

// 2026-12-11 re-review round 2.
test('AMAZON_REFUND is a refund; "12,50 ice" is not a decimal comma but "coffee12,50 EUR" is; ACME lunch is not pay',()=>{
 assert.equal(p('AMAZON_REFUND 50 USD',ctx).kind,'refund');
 assert.equal(p('coffee12,50 EUR',ctx).amount,12.5);
 assert.notEqual(p('coffee 12,50 ice',ctx).amount,12.5);
 const lunch=p('ACME lunch 26',{...ctx,categories:['Income / ACME','餐饮美食']});
 assert.ok(!/^Income/i.test(String(lunch.category)));
});

test('a decimal comma is read only in a number of its own: 12月5,20 EUR, PS5,20 EUR and 买2,50 元 keep their amount',()=>{
 const c={...ctx,today:'2026-12-11'};
 const a=p('12月5,20 EUR',c); assert.equal(a.date,'2026-12-05'); assert.equal(a.amount,20);
 assert.equal(p('PS5,20 EUR',c).amount,20);
 assert.equal(p('买2,50 元',c).amount,50);
 assert.equal(p('coffee 12,50 EUR',c).amount,12.5);
 assert.notEqual(p('coffee 12,50 ICE',c).amount,12.5,'ICE is not a currency');
});

test('final review: hk$ and nt$ in lower case, €12,50, 12,50 euros and 12,50 块 are read right',()=>{
 const c={...ctx,today:'2026-12-11'};
 const hk=p('lunch hk$50',c); assert.equal(hk.amount,50); assert.equal(hk.currency,'HKD');
 assert.equal(p('lunch nt$100',c).currency,'TWD');
 const eur=p('coffee €12,50',c); assert.equal(eur.amount,12.5); assert.equal(eur.currency,'EUR');
 assert.equal(p('coffee 12,50 euros',c).amount,12.5);
 const cny=p('午饭 12,50 块',c); assert.equal(cny.amount,12.5); assert.equal(cny.currency,'CNY');
 assert.equal(p('PS5,20 EUR',c).amount,20,'still a name');
 assert.equal(p('2 coffees 12/5,20 EUR',c).amount,20,'still a date');
});

test('bus$50 and rent$100 keep the whole word and use the dollar amount',()=>{
 for(const [word,amount] of [['bus',50],['rent',100]]){
  const e=p(`${word}$${amount}`);
  assert.deepEqual([e.description,e.amount,e.currency],[word,amount,'USD']);
  const counted=p(`2 ${word}$${amount}`);
  assert.deepEqual([counted.amount,counted.currency],[amount,'USD']);
 }
 assert.equal(p('bus us$50').description,'bus');
 assert.equal(p('午饭HK$50').currency,'HKD');
 assert.equal(p('rent nt$100').currency,'TWD');
});
