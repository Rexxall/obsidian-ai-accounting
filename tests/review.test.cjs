const {test}=require('node:test'),assert=require('node:assert/strict');
const {reviewMonth,previousMonth}=require('./load.cjs').load('src/services/review.ts');
const plain=x=>JSON.parse(JSON.stringify(x));
const r=(date,category,baseAmount,description='x')=>({date,category,baseAmount,amount:baseAmount,description});
const rows=[
 r('2026-11-02','餐饮美食 / 早餐',500),r('2026-11-05','居家生活 / 房租',68000),r('2026-11-20','购物消费 / 服饰',4000),
 r('2026-12-01','餐饮美食 / 早餐',600),r('2026-12-03','餐饮美食 / 买菜',4000),r('2026-12-05','居家生活 / 房租',68000),
 r('2026-12-06','医疗保健 / 药品',-900),r('2026-12-06','转账 / 自己账户之间',5000),r('2026-12-06','收入 / 工资',200000),
 r('2026-12-20','休闲娱乐 / 电影',1900)];

test('a finished month is compared with the whole month before',()=>{
 const v=plain(reviewMonth('2026-12',rows,'2027-01-10'));
 assert.equal(v.previous,'2026-11');assert.equal(v.upToDay,null);assert.equal(v.daysLeft,null);
 assert.equal(v.total,73600);assert.equal(v.before,72500);assert.equal(v.delta,1100);assert.equal(v.percent,2);
});
test('a running month is compared with the same days of the month before; transfers and income are not spending',()=>{
 const v=plain(reviewMonth('2026-12',rows,'2026-12-07'));
 assert.equal(v.upToDay,7);assert.equal(v.daysLeft,25);
 assert.equal(v.total,71700,'Dec 1–7: 600 + 4000 + 68000 − 900; the film on the 20th is later');
 assert.equal(v.before,68500,'Nov 1–7 only, not the clothes on the 20th');
 assert.deepEqual(v.changes.map(c=>[c.category,c.delta]),[['餐饮美食',4100],['医疗保健',-900]]);
 assert.deepEqual(v.largest.map(x=>x.baseAmount),[68000,4000,600]);
});
test('nothing the month before gives no percentage',()=>{
 assert.equal(reviewMonth('2026-11',rows,'2026-12-07').percent,null);
});
test('the month before January is December of the year before',()=>{
 assert.equal(previousMonth('2027-01'),'2026-12');
 assert.equal(reviewMonth('2026-03',[r('2026-02-28','a',10),r('2026-03-31','a',20)],'2026-03-31').before,10,'day 31 of March meets day 28 of February');
});
