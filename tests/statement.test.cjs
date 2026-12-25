const {test}=require('node:test'),assert=require('node:assert/strict');
const {readStatement,decodeStatement,parseCsv,normalizeDate,parseAmount}=require('./load.cjs').load('src/services/statement.ts',{},{TextDecoder});
const {learn,fromHistory,merchantKey,readCategoryReply}=require('./load.cjs').load('src/services/categorize.ts');
const plain=x=>JSON.parse(JSON.stringify(x));

const alipay=`------------------------------------------------------------------------------------
导出信息：
姓名：示例
------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------
交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,
2026-10-03 12:30:11,餐饮美食,全家便利店,fam***@m.com,饭团和咖啡,支出,18.50,花呗,交易成功,2026100322001,T1,,
2026-10-04 09:00:00,日用百货,某某超市,,洗衣液,支出,"1,029.00",招商银行储蓄卡(1234),交易关闭,2026100422002,T2,,
2026-10-05 10:00:00,退款,某某商城,,耳机退款,收入,199.00,余额,退款成功,2026100522003,T3,,
2026-10-06 18:00:00,转账红包,张三,,红包,收入,50.00,余额,交易成功,2026100622004,T4,,
2026-10-07 08:00:00,投资理财,余额宝,,余额宝-转入,不计收支,500.00,余额,交易成功,2026100722005,T5,,
`;
const wechat=`微信支付账单明细,,,,,,,,,,
微信昵称：[示例],,,,,,,,,,
----------------------微信支付账单明细列表--------------------,,,,,,,,,,
交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注
2026-10-08 07:45:00,商户消费,瑞幸咖啡,生椰拿铁,支出,¥13.90,零钱,支付成功,4200001,1,/
2026-10-08 20:10:00,微信红包,李四,/,收入,¥8.88,/,已存入零钱,1000001,/,/
2026-10-09 11:00:00,零钱提现,招商银行(1234),/,/,¥200.00,招商银行(1234),提现已到账,1000002,/,/
`;
const smbc=`年月日,お引出し,お預入れ,お取り扱い内容,残高
2026/10/01,,250000,給料,512000
2026/10/02,3300,,カ－ド\u3000セブンイレブン,508700
2026/10/27,"12,000",,ﾃﾞﾝｷ\u3000トウキヨウデンリヨク,496700
`;
const rakuten=`"利用日","利用店名・商品名","利用者","支払方法","利用金額","支払手数料","支払総額"
"2026/10/12","ローソン\u3000新宿三丁目店","本人","1回払い","598","0","598"
"2026/10/15","ＪＲ東日本モバイルＳｕｉｃａ","本人","1回払い","3,000","0","3,000"
`;
const generic=`Date,Description,Amount
10/03/2026,COFFEE,-4.50
2026-10-04,PAYROLL,2000
2026-10-05,GROCERY STORE,-82.10
2026-10-06,REFUND GROCERY,12.00
`;

test('Alipay: preamble skipped, closed rows dropped, income left out, refund negative, 不计收支 a transfer',()=>{
 const s=readStatement(alipay,'JPY');
 assert.equal(s.source,'alipay');
 assert.deepEqual(plain(s.rows),[
  {date:'2026-10-03',description:'全家便利店 · 饭团和咖啡',amount:18.5,currency:'CNY',paymentMethod:'花呗',hint:'餐饮美食'},
  {date:'2026-10-05',description:'某某商城 · 耳机退款',amount:-199,currency:'CNY',paymentMethod:'余额',hint:'退款'},
  {date:'2026-10-07',description:'余额宝 · 余额宝-转入',amount:500,currency:'CNY',paymentMethod:'余额',hint:'转账'}]);
 assert.equal(s.income,1); assert.equal(s.skipped,1);
});
test('Alipay files in GB18030 are decoded',()=>{
 const gbk=new Uint8Array([0xd6,0xa7,0xb3,0xf6]); // 支出
 assert.equal(decodeStatement(gbk),'支出');
 assert.equal(decodeStatement(new TextEncoder().encode('﻿交易时间')),'交易时间');
});
test('WeChat Pay: ¥ amounts, red packets received left out, withdrawals are transfers',()=>{
 const s=readStatement(wechat,'JPY');
 assert.equal(s.source,'wechat');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount,r.currency,r.paymentMethod,r.hint])),[['瑞幸咖啡 · 生椰拿铁',13.9,'CNY','零钱',''],['招商银行(1234)',200,'CNY','招商银行(1234)','转账']]);
 assert.equal(s.income,1);
});
test('a Japanese bank: withdrawals are spending in yen, deposits are income',()=>{
 const s=readStatement(smbc,'CNY');
 assert.equal(s.source,'bank');
 assert.deepEqual(plain(s.rows.map(r=>[r.date,r.description,r.amount,r.currency])),[['2026-10-02','カ－ド\u3000セブンイレブン',3300,'JPY'],['2026-10-27','ﾃﾞﾝｷ\u3000トウキヨウデンリヨク',12000,'JPY']]);
 assert.equal(s.income,1);
});
test('a Japanese card statement with quoted cells',()=>{
 const s=readStatement(rakuten,'CNY','楽天カード');
 assert.equal(s.source,'card');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount,r.currency,r.paymentMethod])),[['ローソン\u3000新宿三丁目店',598,'JPY','楽天カード'],['ＪＲ東日本モバイルＳｕｉｃａ',3000,'JPY','楽天カード']]);
});
test('a signed amount column: negatives are spending, a positive refund is a refund, other positives are income',()=>{
 const s=readStatement(generic,'USD','Visa');
 assert.deepEqual(plain(s.rows.map(r=>[r.date,r.description,r.amount,r.currency])),[['2026-10-05','GROCERY STORE',82.1,'USD'],['2026-10-06','REFUND GROCERY',-12,'USD']]);
 assert.equal(s.income,1);
 assert.deepEqual(plain(readStatement('Date,Description,Amount\n2026-10-05,SHOP,30\n','USD').rows.map(r=>r.amount)),[30]);
 assert.equal(s.skipped,1); // 10/03/2026 is not a date this reader trusts
});

test('a card export of positive charges with one negative refund keeps the charges as spending',()=>{
 const card='Date,Description,Amount\n2026-11-02,SAKURA BAKERY,480\n2026-11-03,AOZORA DRUG,968\n2026-11-05,HOSHIZORA BOOKS,792\n2026-11-20,REFUND AOZORA DRUG,-968\n';
 const s=readStatement(card,'JPY');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['SAKURA BAKERY',480],['AOZORA DRUG',968],['HOSHIZORA BOOKS',792],['REFUND AOZORA DRUG',-968]]);
 assert.equal(s.income,0);
});
test('a file that is not a statement gives no rows',()=>{
 assert.equal(readStatement('a,b\n1,2\n','CNY').rows.length,0);
 assert.equal(readStatement('','CNY').rows.length,0);
});
test('CSV quoting, line breaks in cells and tabs',()=>{
 assert.deepEqual(plain(parseCsv('a,"b,c","d ""e"""\r\n1,"x\ny",3')),[['a','b,c','d "e"'],['1','x\ny','3']]);
 assert.deepEqual(plain(parseCsv('a\tb\n1\t2')),[['a','b'],['1','2']]);
});
test('dates and amounts in the forms statements use',()=>{
 assert.equal(normalizeDate('2026/11/3 12:00'),'2026-11-03');
 assert.equal(normalizeDate('2026年11月3日'),'2026-11-03');
 assert.equal(normalizeDate('20261103'),'2026-11-03');
 assert.equal(normalizeDate('26/11/03'),'2026-11-03');
 assert.equal(normalizeDate('2026-02-30'),'');
 assert.equal(parseAmount('¥1,234.50'),1234.5);
 assert.equal(parseAmount('(35.00)'),-35);
 assert.equal(parseAmount('１２００円'),1200);
 assert.equal(parseAmount('▲500'),-500);
 assert.equal(parseAmount('/'),null);
});

test('your own ledger files a known shop again, exactly or inside a longer description',()=>{
 const m=learn([{description:'FamilyMart 新宿店',category:'餐饮美食 / 便利店'},{description:'familymart新宿店',category:'餐饮美食 / 便利店'},{description:'FamilyMart 新宿店',category:'购物消费 / 日用'},{description:'瑞幸咖啡',category:'餐饮美食 / 咖啡'},{description:'x',category:'其他支出 / 一般'}]);
 assert.equal(fromHistory('FAMILYMART 新宿店 #12',m),'餐饮美食 / 便利店');
 assert.equal(fromHistory('瑞幸咖啡 · 生椰拿铁',m),'餐饮美食 / 咖啡');
 assert.equal(fromHistory('Lawson',m),null);
 assert.deepEqual(plain(m.categories),['其他支出 / 一般','购物消费 / 日用','餐饮美食 / 便利店','餐饮美食 / 咖啡']);
 assert.equal(merchantKey('ＦａｍｉｌｙＭａｒｔ\u3000１２'),'familymart');
});
test('the AI reply is held to the rows asked about and to short plain categories',()=>{
 const got=readCategoryReply([{i:0,category:'餐饮美食/咖啡'},{i:'2',category:'交通出行 / 地铁'},{i:5,category:'不该有'},{i:1,category:{x:1}},{i:3,category:'x'.repeat(41)},null],new Set([0,1,2,3]));
 assert.deepEqual([...got],[[0,'餐饮美食 / 咖啡'],[2,'交通出行 / 地铁']]);
});
test('income rows are kept aside with positive amounts, for the import to enter when chosen',()=>{
 const a=readStatement(alipay,'CNY');assert.deepEqual(plain(a.incomeRows.map(r=>[r.date,r.amount,r.description])),[['2026-10-06',50,'张三 · 红包']]);
 const w=readStatement(wechat,'CNY');assert.deepEqual(plain(w.incomeRows.map(r=>[r.amount,r.currency])),[[8.88,'CNY']]);
 const b=readStatement(smbc,'JPY','三井住友银行');assert.deepEqual(plain(b.incomeRows.map(r=>[r.date,r.amount,r.currency,r.description,r.paymentMethod])),[['2026-10-01',250000,'JPY','給料','三井住友银行']]);
 const g=readStatement(generic,'USD');assert.deepEqual(plain(g.incomeRows.map(r=>[r.description,r.amount])),[['PAYROLL',2000]]);
 assert.ok([a,w,b,g].every(s=>s.rows.every(r=>!s.incomeRows.includes(r))),'income never lands among the spending rows');
});

// Which way one signed amount column runs. Every row made up.
test('a bank export with more deposits than withdrawals still reads deposits as money in',()=>{
 // A running balance, as most bank exports have.
 const bank='Date,Description,Amount,Balance\n2026-11-01,TRANSFER FROM SAVINGS,30000,130000\n2026-11-03,SIDE JOB,12000,142000\n2026-11-08,GIFT FROM FAMILY,5000,147000\n2026-11-12,HARUKAZE MART,-2400,144600\n';
 const s=readStatement(bank,'JPY');
 assert.equal(s.signFrom,'balance');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['HARUKAZE MART',2400]]);
 assert.equal(s.income,3);
 // No balance, but pay is among the positives.
 const words=readStatement('Date,Description,Amount\n2026-11-01,PAYROLL NOVEMBER,250000\n2026-11-03,TRANSFER IN,12000\n2026-11-12,HARUKAZE MART,-2400\n','JPY');
 assert.equal(words.signFrom,'words');
 assert.deepEqual(plain(words.rows.map(r=>[r.description,r.amount])),[['HARUKAZE MART',2400]]);
 assert.equal(words.income,2);
});
test('a running balance decides the sign, oldest first or newest first',()=>{
 const oldest='Date,Description,Amount,Balance\n2026-11-01,DEPOSIT,250000,300000\n2026-11-02,MIDORI CAFE,-650,299350\n2026-11-05,POINT BACK,1200,300550\n2026-11-09,TRANSFER IN,8000,308550\n';
 const a=readStatement(oldest,'JPY');
 assert.equal(a.signFrom,'balance');
 assert.deepEqual(plain(a.rows.map(r=>[r.description,r.amount])),[['MIDORI CAFE',650]]);
 assert.equal(a.income,3);
 const newest=['Date,Description,Amount,Balance',...oldest.trim().split('\n').slice(1).reverse()].join('\n');
 const b=readStatement(newest,'JPY');
 assert.equal(b.signFrom,'balance');
 assert.deepEqual(plain(b.rows.map(r=>[r.description,r.amount])),[['MIDORI CAFE',650]]);
 const jp='取引日,摘要,金額,残高\n2026/11/01,フリコミ,30000,80000\n2026/11/02,カード,-1500,78500\n2026/11/04,フリコミ,2000,80500\n';
 const j=readStatement(jp,'CNY');
 assert.equal(j.signFrom,'balance');
 assert.deepEqual(plain(j.rows.map(r=>[r.amount,r.currency])),[[1500,'JPY']]);
});
test('a card export with a refund still reads charges as spending, with or without the word refund',()=>{
 const named='Date,Description,Amount\n2026-11-02,SAKURA BAKERY,480\n2026-11-20,REFUND SAKURA BAKERY,-480\n2026-11-21,RETURN UMI SHOES,-3200\n2026-11-22,CREDIT ADJUSTMENT,-100\n';
 const s=readStatement(named,'JPY');
 assert.equal(s.signFrom,'words');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['SAKURA BAKERY',480],['REFUND SAKURA BAKERY',-480],['RETURN UMI SHOES',-3200],['CREDIT ADJUSTMENT',-100]]);
 assert.equal(s.income,0);
 // 利用金額 names a card statement; refunds outnumbering charges do not turn it round.
 const jp='利用日,利用店名・商品名,利用金額\n2026/11/02,ツキ書店,1200\n2026/11/05,ツキ書店,-1200\n2026/11/06,ほしぞら薬局,-300\n';
 const j=readStatement(jp,'CNY');
 assert.equal(j.signFrom,'card');
 assert.deepEqual(plain(j.rows.map(r=>r.amount)),[1200,-1200,-300]);
 assert.equal(j.income,0);
});
test('a file of spending only: positive charges or negative withdrawals, both spending',()=>{
 const pos=readStatement('Date,Description,Amount\n2026-11-01,A,100\n2026-11-02,B,200\n','JPY');
 assert.deepEqual(plain(pos.rows.map(r=>r.amount)),[100,200]);assert.equal(pos.income,0);assert.equal(pos.signed,true);
 const neg=readStatement('Date,Description,Amount\n2026-11-01,A,-100\n2026-11-02,B,-200\n','JPY');
 assert.deepEqual(plain(neg.rows.map(r=>r.amount)),[100,200]);assert.equal(neg.income,0);
});
test('with nothing else to go on, negatives are spending as in 0.10.1, and flip reads the file the other way round',()=>{
 // More deposits than withdrawals and no balance: 0.10.1 read the deposits as money in, and so does this.
 const plainFile='Date,Description,Amount\n2026-11-01,NAMI CO,30000\n2026-11-03,YAMA CO,12000\n2026-11-05,SORA CO,5000\n2026-11-08,UMI CO,8000\n2026-11-12,HARUKAZE MART,-2400\n';
 const s=readStatement(plainFile,'JPY');
 assert.equal(s.signFrom,'negatives');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['HARUKAZE MART',2400]]);
 assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[30000,12000,5000,8000]);
 const f=readStatement(plainFile,'JPY','',{flip:true});
 assert.equal(f.flipped,true);
 assert.deepEqual(plain(f.rows.map(r=>r.amount)),[30000,12000,5000,8000,-2400]);
 assert.equal(f.income,0);
 const back=readStatement('Date,Description,Amount\n2026-11-01,A,100\n','JPY','',{flip:true});
 assert.deepEqual(plain(back.incomeRows.map(r=>r.amount)),[100]);
 const sm=readStatement(smbc,'JPY','',{flip:true});
 assert.equal(sm.flipped,undefined,'separate columns are never flipped');assert.equal(sm.signed,undefined);
});
test('a type column whose values are not money in or out (Card payment, ATM, 振込) leaves the sign to decide, as in 0.10.1',()=>{
 const en='Date,Transaction Type,Description,Amount\n2026-11-01,Card payment,KAZE CAFE,-12.50\n2026-11-02,Faster payment,RENT,-400\n2026-11-25,Faster payment,ACME LTD PAYROLL,2000\n';
 const e=readStatement(en,'GBP');
 // What 0.10.1 read: two payments as spending, the pay as income; none of them a transfer.
 assert.deepEqual(plain(e.rows.map(r=>[r.description,r.amount,r.hint])),[['KAZE CAFE',12.5,''],['RENT',400,'']]);
 assert.deepEqual(plain(e.incomeRows.map(r=>[r.description,r.amount])),[['ACME LTD PAYROLL',2000]]);
 assert.equal(e.signed,true,'the review offers Flip for these rows');
 const ef=readStatement(en,'GBP','',{flip:true});
 assert.deepEqual(plain(ef.rows.map(r=>r.amount)),[-12.5,-400,2000]);
 const jp='取引日,取引区分,摘要,金額,残高\n2026/11/01,振込,キュウリョウ,200000,300000\n2026/11/02,カード,ミナト,-1500,298500\n2026/11/03,ATM,ATM,-10000,288500\n';
 const j=readStatement(jp,'CNY');
 assert.deepEqual(plain(j.rows.map(r=>[r.description,r.amount,r.currency,r.hint])),[['ミナト',1500,'JPY',''],['ATM',10000,'JPY','']]);
 assert.deepEqual(plain(j.incomeRows.map(r=>r.description)),['キュウリョウ']);
 // A plain direction word still says which sign the file uses: DEBIT is +5 here, so -20 is money back (Flip reads
 // it the other way). 0.10.1 read both rows as transfers.
 const mixed=readStatement('Date,Type,Description,Amount\n2026-11-01,DEBIT,A,5\n2026-11-02,ATM,B,-20\n','USD');
 assert.deepEqual(plain(mixed.rows.map(r=>[r.description,r.amount])),[['A',5],['B',-20]]);
});
test('a Traditional Chinese 金額 column without a currency column is not read as yen',()=>{
 const s=readStatement('日期,摘要,金額\n2026/11/01,便利商店,-120\n2026/11/02,薪水,30000\n','TWD');
 assert.deepEqual(plain(s.rows.map(r=>r.currency)),['TWD']);
 // Japanese words in the header still mean yen.
 assert.equal(readStatement('取引日,摘要,金額\n2026/11/02,カード,-1500\n','CNY').rows[0].currency,'JPY');
});
test('a direction column in Japanese or English says which way each row went',()=>{
 const jp='取引日,取引区分,摘要,金額\n2026/11/01,入金,キュウリョウ,200000\n2026/11/02,出金,ATM,10000\n2026/11/03,振込出金,ヤチン,70000\n';
 const j=readStatement(jp,'CNY');
 assert.deepEqual(plain(j.rows.map(r=>[r.description,r.amount,r.hint])),[['ATM',10000,''],['ヤチン',70000,'']]);
 assert.equal(j.income,1);
 const en='Date,Description,Type,Amount\n2026-11-01,PAYCHECK,CREDIT,1500\n2026-11-02,KAZE CAFE,DEBIT,4.5\n';
 const e=readStatement(en,'USD');
 assert.deepEqual(plain(e.rows.map(r=>[r.description,r.amount,r.hint])),[['KAZE CAFE',4.5,'']]);
 assert.equal(e.income,1);
 const both='年月日,取引区分,お引出し,お預入れ,お取り扱い内容\n2026/11/01,振込,,5000,ヒカリ\n2026/11/02,カード,800,,ミナト\n';
 const b=readStatement(both,'CNY');
 assert.deepEqual(plain(b.rows.map(r=>[r.description,r.amount])),[['ミナト',800]]);assert.equal(b.income,1);
});

// 2026-12-11 review: files 0.10.1 read correctly read the same way again. Expected values are 0.10.1's own output.
test('a Type column (read since 0.10.1) still files a row it cannot place as a transfer, kept away from AI',()=>{
 const s=readStatement('Date,Type,Description,Amount\n2026-12-01,Transfer,To own savings,-500\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount,r.hint])),[['To own savings',500,'转账']]);
});
test('cancelled rows and loan interest do not decide which sign is spending',()=>{
 const st=readStatement('Date,Description,Amount,Status\n2026-12-01,SHOP,-25,posted\n2026-12-02,DEPOSIT,500,posted\n2026-12-03,REFUND,-10,cancelled\n','USD');
 assert.deepEqual(plain(st.rows.map(r=>[r.description,r.amount])),[['SHOP',25]]);
 assert.deepEqual(plain(st.incomeRows.map(r=>[r.description,r.amount])),[['DEPOSIT',500]]);
 const li=readStatement('Date,Description,Amount\n2026-12-01,SHOP,-25\n2026-12-02,DEPOSIT,500\n2026-12-03,LOAN INTEREST,-10\n','USD');
 assert.deepEqual(plain(li.rows.map(r=>[r.description,r.amount])),[['SHOP',25],['LOAN INTEREST',10]]);
 assert.deepEqual(plain(li.incomeRows.map(r=>r.description)),['DEPOSIT']);
});
test('separate Debit and Credit columns win over a type column, and labelled rows tell the sign of the others',()=>{
 const dc=readStatement('Date,Transaction Type,Description,Amount,Debit,Credit\n2026-12-01,ATM,CASH,20,20,\n2026-12-02,Transfer,DEP,500,,500\n','USD');
 assert.deepEqual(plain(dc.rows.map(r=>[r.description,r.amount])),[['CASH',20]]);
 assert.deepEqual(plain(dc.incomeRows.map(r=>[r.description,r.amount])),[['DEP',500]]);
 const lab=readStatement('Date,Transaction Type,Description,Amount\n2026-12-01,Debit,SHOP,-25\n2026-12-02,Transfer in,DEP,500\n','USD');
 assert.deepEqual(plain(lab.rows.map(r=>[r.description,r.amount])),[['SHOP',25]]);
 assert.deepEqual(plain(lab.incomeRows.map(r=>[r.description,r.amount])),[['DEP',500]]);
});
test('a 利用者 column alone does not make a bank file a card statement; the balance decides',()=>{
 const s=readStatement('Date,利用者,Description,Amount,Balance\n2026-12-01,本人,A,-10,100\n2026-12-02,本人,B,500,600\n2026-12-03,本人,C,-20,580\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['A',10],['C',20]]);
 assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])),[['B',500]]);
});

// 2026-12-11 re-review
test('a Type column: transfer words are transfers, other values follow the sign (Purchase, Direct deposit)',()=>{
 const s=readStatement('Date,Type,Description,Amount\n2026-12-01,Purchase,SHOP,-25\n2026-12-02,Direct deposit,SALARY,500\n2026-12-03,Transfer,To own savings,-100\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount,r.hint])),[['SHOP',25,''],['To own savings',100,'转账']]);
 assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])),[['SALARY',500]]);
 // With Debit and Credit columns too, the type column still marks a transfer.
 const dc=readStatement('Date,Type,Description,Amount,Debit,Credit\n2026-12-01,Transfer,To own savings,-500,500,\n','USD');
 assert.deepEqual(plain(dc.rows.map(r=>[r.description,r.amount,r.hint])),[['To own savings',500,'转账']]);
});
test('ご利用先 marks a card statement; a row with an unreadable date has no say in the sign',()=>{
 const c=readStatement('日付,ご利用先,金額\n2026/12/01,SHOP,2000\n2026/12/02,SHOP,-50\n','JPY');
 assert.deepEqual(plain(c.rows.map(r=>r.amount)),[2000,-50]);assert.equal(c.income,0);
 const v=readStatement('Date,Transaction Type,Description,Amount\ninvalid,Debit,VOID,1\n2026-12-01,Purchase,SHOP,-25\n2026-12-02,Deposit,PAYROLL,500\n','USD');
 assert.deepEqual(plain(v.rows.map(r=>[r.description,r.amount])),[['SHOP',25]]);
 assert.deepEqual(plain(v.incomeRows.map(r=>r.description)),['PAYROLL']);
});
test('"refund" as a word only, and a running balance counts even when every amount is positive',()=>{
 const n=readStatement('Date,Description,Amount\n2026-12-01,NONREFUNDABLE TICKET,-25\n2026-12-02,DEPOSIT,500\n','USD');
 assert.deepEqual(plain(n.rows.map(r=>[r.description,r.amount])),[['NONREFUNDABLE TICKET',25]]);
 assert.deepEqual(plain(n.incomeRows.map(r=>r.description)),['DEPOSIT']);
 const b=readStatement('Date,Description,Amount,Balance\n2026-12-01,A,500,600\n2026-12-02,B,75,675\n2026-12-03,C,18,693\n','USD');
 assert.equal(b.rows.length,0);assert.deepEqual(plain(b.incomeRows.map(r=>r.amount)),[500,75,18]);
});
test('European decimals: "12,50" is 12.50 and "1.234,56" is 1234.56; "1,540" is still 1540',()=>{
 assert.equal(parseAmount('12,50'),12.5);
 assert.equal(parseAmount('1.234,56'),1234.56);
 assert.equal(parseAmount('-1.234,56'),-1234.56);
 assert.equal(parseAmount('1,540'),1540);
 assert.equal(parseAmount('1,234.56'),1234.56);
 assert.equal(parseAmount('12.50'),12.5);
});

// 2026-12-11 re-review round 2.
test('an all-positive file with a Credit label still reads Purchase as spending (as 0.11.0)',()=>{
 const s=readStatement('Date,Type,Description,Amount\n2026-12-01,Credit,Salary,500\n2026-12-02,Purchase,Lunch,25\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['Lunch',25]]);
 assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])),[['Salary',500]]);
});
test('"Transfer fee" is a charge; a Transfer under "Transaction Type" stays a transfer and never goes to AI',()=>{
 const s=readStatement('Date,Type,Description,Amount\n2026-12-01,Transfer fee,BANK,-15\n2026-12-02,Purchase,SHOP,-25\n','USD');
 assert.equal(s.rows.find(r=>r.description==='BANK').hint===undefined||s.rows.find(r=>r.description==='BANK').hint!=='转账',true);
 const t=readStatement('Date,Transaction Type,Description,Amount\n2026-12-01,Transfer,To own savings,-500\n2026-12-02,Purchase,SHOP,-25\n','USD');
 assert.equal(t.rows.find(r=>r.description==='To own savings').hint,'转账');
});
test('three deposits with a rising balance are money in, oldest first',()=>{
 const s=readStatement('Date,Description,Amount,Balance\n2026-12-01,DEP,100,500\n2026-12-02,DEP,100,600\n2026-12-03,DEP,100,700\n','USD');
 assert.equal(s.incomeRows.length,3);
 assert.equal(s.rows.length,0);
});
test('a refund written AMAZON_REFUND is a refund',()=>{
 const s=readStatement('Date,Description,Amount\n2026-12-01,SHOP,-100\n2026-12-02,AMAZON_REFUND,30\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['SHOP',100],['AMAZON_REFUND',-30]]);
});

test('a transfer written negative still says the file writes money out as negative',()=>{
 const st=plain(readStatement('Date,Type,Description,Amount\n2026-12-01,Transfer,Own,-500\n2026-12-02,Credit,Salary,500\n2026-12-03,Deposit,Bonus,200\n','JPY'));
 assert.ok(st.incomeRows.some(r=>r.description==='Bonus'),'Bonus is money in');
 assert.ok(!st.rows.some(r=>r.description==='Bonus'));
});

// 2026-12-11 final review: a type that is not a plain direction never turns a signed row around
test('ATM Deposit, ATM入金 and 一括支払 follow their sign; one 薪 in a shop name does not turn a file around',()=>{
 const en=plain(readStatement('Date,Description,Transaction Type,Amount\n2026-12-01,ATM Cash Deposit,ATM Deposit,500.00\n2026-12-02,Supermarket,Card Payment,-80.00\n2026-12-03,Coffee Shop,Card Payment,-5.00\n','USD'));
 assert.deepEqual(en.rows.map(r=>[r.description,r.amount]),[['Supermarket',80],['Coffee Shop',5]]);
 assert.deepEqual(en.incomeRows.map(r=>[r.description,r.amount]),[['ATM Cash Deposit',500]]);
 const ja=plain(readStatement('取引日,摘要,取引区分,取引金額,残高\n2026/12/01,ATM現金入金,ATM入金,50000,150000\n2026/12/02,コンビニ,カード,-1000,149000\n2026/12/03,スーパー,振込,-3000,146000\n','JPY'));
 assert.deepEqual(ja.rows.map(r=>[r.description,r.amount]),[['コンビニ',1000],['スーパー',3000]]);
 const card=plain(readStatement('利用日,ご利用先,取引区分,利用金額\n2026/12/01,Amazon,一括支払,3000\n2026/12/02,Amazon 返品,一括支払,-3000\n','JPY'));
 assert.deepEqual(card.rows.map(r=>r.amount),[3000,-3000]);
 assert.equal(card.signed,true,'Flip is offered');
 const wood=plain(readStatement('Date,Description,Amount\n2026-12-01,薪火烤肉,-120.00\n2026-12-02,全家便利店,-15.00\n2026-12-03,咖啡,-30.00\n','CNY'));
 assert.deepEqual(wood.rows.map(r=>r.amount),[120,15,30]);
});

test('Status marks a refund in a signed Amount column',()=>{
 const bank=readStatement('Date,Type,Description,Amount,Status\n2026-12-01,Debit,BUS,-25,posted\n2026-12-02,Credit,SHOP,30,refund\n2026-12-03,Credit,PAY,500,posted\n','USD');
 assert.deepEqual(plain(bank.rows.map(r=>[r.description,r.amount])),[['BUS',25],['SHOP',-30]]);
 assert.deepEqual(plain(bank.incomeRows.map(r=>[r.description,r.amount])),[['PAY',500]]);
 assert.equal(bank.income,1);
 const card=readStatement('Date,Description,Amount,Status\n2026-12-01,BUS,25,posted\n2026-12-02,SHOP,-30,Refund\n','USD');
 assert.deepEqual(plain(card.rows.map(r=>[r.description,r.amount])),[['BUS',25],['SHOP',-30]]);
 assert.equal(card.income,0);
 const posted=readStatement('Date,Type,Description,Amount,Status\n2026-12-01,Expense,SHOP,20,no refund\n','USD');
 assert.equal(posted.rows[0].amount,20);
});
for(const [type,status] of [['Expense','refund'],['Debit','Refunded']]){
 test(type+' with Status='+status+' refunds a positive Amount',()=>{
  const s=readStatement('Date,Type,Description,Amount,Status\n2026-12-01,'+type+',SHOP,30,'+status+'\n','USD');
  assert.deepEqual(plain(s.rows.map(r=>r.amount)),[-30]);
  assert.equal(s.income,0);
 });
}
test('Income and Expense keep their direction with negative amounts',()=>{
 const s=readStatement('Date,Type,Description,Amount\n2026-12-01,Expense,BUS,25\n2026-12-02,Income,SALARY,-500\n2026-12-03,EXPENSE,SHOP,-20\n','USD');
 assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])),[['SALARY',500]]);
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['BUS',25],['SHOP',20]]);
 assert.equal(s.income,1);
 const merchant=readStatement('Date,Type,Merchant,Amount\n2026-12-01,Expense,BUS,-25\n2026-12-02,Income,REFUND SHOP,30\n','USD');
 assert.deepEqual(plain(merchant.rows.map(r=>r.amount)),[25,-30]);
 const returned=readStatement('Date,Type,Description,Amount\n2026-12-01,Expense,BUS,25\n2026-12-02,Expense,REFUND SHOP,-30\n','USD');
 assert.deepEqual(plain(returned.rows.map(r=>r.amount)),[25,-30]);
 assert.equal(s.signed,undefined,'no signs to flip when every direction is explicit');
});
test('Expense refunds follow the majority sign, even with a single Income',()=>{
 const s=readStatement('Date,Type,Description,Amount\n2026-12-01,Expense,BUS,25\n2026-12-02,Income,SALARY,-500\n2026-12-03,EXPENSE,SHOP,-20\n2026-12-04,Expense,CAFE,5\n','USD');
 assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])),[['SALARY',500]]);
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['BUS',25],['SHOP',-20],['CAFE',5]]);
 assert.equal(s.income,1);
});
test('Status refunds do not vote on the Expense sign',()=>{
 const s=readStatement('Date,Type,Description,Amount,Status\n'+
  '2026-12-01,Expense,BUS,25,posted\n'+
  '2026-12-02,Expense,SHOP,-20,refund\n'+
  '2026-12-03,Expense,C,-5,refund\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['BUS',25],['SHOP',-20],['C',-5]]);
});
test('Refund descriptions do not vote on the Expense sign',()=>{
 const s=readStatement('Date,Type,Description,Amount\n'+
  '2026-12-01,Expense,BUS,25\n'+
  '2026-12-02,Expense,REFUND SHOP,-20\n'+
  '2026-12-03,Expense,REFUND C,-5\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount])),[['BUS',25],['REFUND SHOP',-20],['REFUND C',-5]]);
});
test('Income reversals stay in income for either majority sign',()=>{
 for(const sign of [1,-1]){
  const s=readStatement('Date,Type,Description,Amount,Status\n'+
   '2026-12-01,Income,ADJUSTMENT,'+(-500*sign)+',posted\n'+
   '2026-12-02,Income,PAY,'+(30*sign)+',posted\n'+
   '2026-12-03,income,BONUS,'+(20*sign)+',posted\n'+
   '2026-12-04,Income,VOID,'+(-10*sign)+',cancelled\n','USD');
  assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[-500,30,20]);
  assert.equal(s.income,3);
  assert.equal(s.rows.length,0);
 }
});
test('Expense and Income use independent signs and keep ties unchanged',()=>{
 const csv='Date,Type,Description,Amount\n2026-12-01,Expense,BUS,25\n2026-12-02,Expense,SHOP,-20\n2026-12-03,Income,PAY,30\n2026-12-04,Income,ADJUSTMENT,-10\n';
 const tied=readStatement(csv,'USD');
 assert.deepEqual(plain(tied.rows.map(r=>r.amount)),[25,20]);
 assert.deepEqual(plain(tied.incomeRows.map(r=>r.amount)),[30,10]);
 const s=readStatement(csv+'2026-12-05,Expense,CAFE,-5\n2026-12-06,Income,BONUS,10\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[-25,20,5]);
 assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[30,-10,10]);
});
test('A reversed Income marked refund stays in income',()=>{
 const s=readStatement('Date,Type,Description,Amount,Status\n2026-12-01,Income,PAY,100,posted\n2026-12-02,Income,BONUS,20,posted\n2026-12-03,Income,SHOP,-10,refund\n','USD');
 assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[100,20,-10]);
 assert.equal(s.rows.length,0);
});
test('empty Debit and Credit fall back to Type and Amount per row',()=>{
 const s=readStatement('Date,Type,Description,Amount,Debit,Credit\n2026-12-01,Purchase,BUS,-25,,\n2026-12-02,Direct deposit,PAY,500,,\n2026-12-03,Transfer,SAVINGS,-50,,\n2026-12-04,Credit,SHOP,-99,12,\n2026-12-05,Debit,BONUS,99,,40\n2026-12-06,Expense,EMPTY,,,\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>[r.description,r.amount,r.hint])),[['BUS',25,''],['SAVINGS',50,'转账'],['SHOP',12,'']]);
 assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])),[['PAY',500],['BONUS',40]]);
 assert.equal(s.skipped,1);
 assert.equal(s.signed,undefined);
 const jp=readStatement('取引日,取引区分,摘要,取引金額,出金,入金\n2026-12-01,出金,ATM,-20,,\n','JPY');
 assert.equal(jp.skipped,1,'keep the existing bank layout outside English Type/Amount/Debit/Credit');
});
test('mixed Amount rows learn the sign from populated Debit or Credit',()=>{
 const header='Date,Type,Description,Amount,Debit,Credit,Status\n';
 for(const example of ['Purchase,BUS,-25,25,','Deposit,BONUS,40,,40']){
  const csv=header+'2026-12-01,Deposit,PAY,500,,,posted\n2026-12-02,'+example+',posted\n2026-12-03,Purchase,VOID,25,25,,cancelled\n';
  const s=readStatement(csv,'USD','',{flip:true});
  assert.deepEqual(plain(s.incomeRows.map(r=>[r.description,r.amount])).slice(0,1),[['PAY',500]]);
  assert.equal(s.signed,undefined);
  assert.equal(s.flipped,undefined);
 }
 const card=readStatement(header+'2026-12-01,Purchase,BUS,25,25,,posted\n2026-12-02,Return,SHOP,-30,,,posted\n','USD');
 assert.deepEqual(plain(card.rows.map(r=>r.amount)),[25,-30]);
});
test('mixed Amount rows can flip when column signs are missing or conflict',()=>{
 const header='Date,Type,Description,Amount,Debit,Credit\n';
 for(const extra of ['', '2026-12-02,Purchase,BUS,,25,\n2026-12-03,Deposit,BONUS,,,40\n',
  '2026-12-02,Purchase,BUS,-25,25,\n2026-12-03,Deposit,BONUS,-40,,40\n']){
  const csv=header+'2026-12-01,Deposit,PAY,500,,\n'+extra;
  const before=readStatement(csv,'USD');
  assert.equal(before.signed,true);
  assert.equal(before.rows[0].amount,500);
  const after=readStatement(csv,'USD','',{flip:true});
  assert.equal(after.flipped,true);
  assert.deepEqual(plain(after.rows.map(r=>r.amount)),extra?[25]:[]);
  assert.deepEqual(plain(after.incomeRows.map(r=>r.amount)),extra?[500,40]:[500]);
 }
 const fixed=readStatement(header+'2026-12-01,Expense,BUS,25,,\n2026-12-02,Deposit,BONUS,,,40\n','USD');
 assert.equal(fixed.signed,undefined);
});
test('Running balances outweigh the majority sign of Income',()=>{
 const s=readStatement('Date,Type,Description,Amount,Balance\n2026-12-01,Income,Pay,100,1100\n2026-12-02,Income,Adjustment,-20,1080\n2026-12-03,Income,Correction,-10,1070','USD');
 assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[100,-20,-10]);
 assert.equal(s.incomeRows.reduce((sum,r)=>sum+r.amount,0),70);
 assert.equal(s.signed,undefined);
});
test('Populated Debit columns outweigh the fallback Expense sign',()=>{
 const s=readStatement('Date,Type,Description,Amount,Debit,Credit\n2026-12-01,Expense,Food,25,25,\n2026-12-02,Expense,Fare,5,5,\n2026-12-03,Expense,Shop,-20,,','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[25,5,-20]);
 assert.equal(s.rows.reduce((sum,r)=>sum+r.amount,0),10);
});
test('A balance that follows Income never turns a plain Expense into a refund',()=>{
 const s=readStatement('Date,Type,Description,Amount,Balance\n2026-12-02,Income,Pay,500,1500\n2026-12-03,Income,Bonus,100,1600\n2026-12-04,Income,Correction,-10,1590\n2026-12-05,Expense,Fare,12,1578','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[12]);
 assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[500,100,-10]);
});
test('One labelled Expense does not send pay to the AI, and a purchase about payroll is spending',()=>{
 const header='Date,Type,Description,Amount,Debit,Credit\n';
 const pay=readStatement(header+'2026-12-01,Direct deposit,ACME payroll,500,,\n2026-12-02,Expense,Food,25,,\n2026-12-03,Purchase,Fare,,5,\n','USD');
 const row=[...pay.rows,...pay.incomeRows].find(r=>r.description==='ACME payroll');
 assert.equal(row.localOnly,true);
 assert.deepEqual(plain(pay.incomeRows.map(r=>r.amount)),[500]);
 const fee=readStatement(header+'2026-12-01,Purchase,Payroll service fee,25,,\n2026-12-02,Purchase,Food,,5,\n','USD');
 assert.deepEqual(plain(fee.rows.map(r=>r.amount)),[25,5]);
 assert.equal(fee.income,0);
});

// 2026-12-26 fixes. All rows are made up.
const alipayHead='交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注\n';
const amounts=s=>plain(s.rows.map(r=>[r.description,r.amount,r.hint]));
test('Alipay: a refund marked 不计收支 comes off spending when its purchase is counted',()=>{
 const s=readStatement(alipayHead
  +'2026-12-05 10:00:00,退款,某某商城,/,退款-耳机,不计收支,30.00,余额,退款成功,2026120188_1,T1,\n'
  +'2026-12-01 10:00:00,数码,某某商城,/,耳机,支出,100.00,余额,交易成功,2026120188,T1,\n'
  +'2026-12-02 10:00:00,投资理财,余额宝,/,余额宝-转入,不计收支,500.00,余额,交易成功,2026120199,,\n','CNY');
 assert.deepEqual(amounts(s).map(r=>r[1]),[-30,100,500]);
 assert.equal(s.rows[0].hint,'退款');
 assert.equal(s.rows[2].hint,'转账');
 assert.equal(readStatement(alipayHead+'2026-12-05 10:00:00,退款,某某商城,/,退款-耳机,不计收支,30.00,余额,退款成功,2026110188_1,T0,\n','CNY').rows[0].amount,-30,'bought in an earlier month');
});
test('Alipay: a full refund of a closed purchase leaves nothing, by either order number',()=>{
 for(const [refundOrder,refundShop,order,shop] of [['2026120188_1','/','2026120188','/'],['99','T1','2026120188','T1']]){
  const s=readStatement(alipayHead
   +`2026-12-05 10:00:00,退款,一卡通,/,退款-充值,不计收支,50.00,余额宝,退款成功,${refundOrder}\t,${refundShop}\t,\n`
   +`2026-12-01 10:00:00,交通出行,一卡通,/,充值,支出,50.00,余额宝,交易关闭,${order}\t,${shop}\t,\n`,'CNY');
  assert.deepEqual(amounts(s),[]);
  assert.equal(s.skipped,2);
 }
});
test('Debit and Credit columns: a refund paid in and a negative debit come off spending',()=>{
 const s=readStatement('Date,Description,Debit,Credit\n2026-12-01,SHOP,100,\n2026-12-02,REFUND SHOP,,30\n2026-12-03,FARE,20,\n2026-12-04,FARE CORRECTION,-20,\n2026-12-05,ACME PAY,,500\n2026-12-06,PAY CORRECTION,,-40\n2026-12-07,ACME PAY,,60\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[100,-30,20,-20]);
 assert.deepEqual(plain(s.incomeRows.map(r=>r.amount)),[500,-40,60]);
 const jp=readStatement('日付,摘要,お引出し,お預入れ,残高\n2026/12/01,ミセ,3000,,7000\n2026/12/02,ミセ 返金,,1000,8000\n','JPY');
 assert.deepEqual(plain(jp.rows.map(r=>r.amount)),[3000,-1000]);
 assert.equal(jp.income,0);
 const byStatus=readStatement('Date,Description,Debit,Credit,Status\n2026-12-02,SHOP,,30,Refunded\n','USD');
 assert.deepEqual(plain(byStatus.rows.map(r=>r.amount)),[-30]);
});
test('A bank that writes every debit with a minus still lists spending',()=>{
 const s=readStatement('Date,Description,Debit,Credit\n2026-12-01,SHOP,-100,\n2026-12-02,FARE,-20,\n2026-12-03,FARE CORRECTION,20,\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[100,20,-20]);
 assert.deepEqual(plain(readStatement('Date,Description,Debit,Credit\n2026-12-01,REFUND SHOP,-30,\n','USD').rows.map(r=>r.amount)),[-30]);
});
test('A statement of pay alone is income, with or without a type column',()=>{
 for(const csv of ['Date,Type,Description,Amount\n2026-12-01,Direct deposit,ACME Payroll,5000\n','Date,Type,Description,Amount\n2026-12-01,Direct Deposit,ACME,5000\n','Date,Type,Description,Amount\n2026-12-01,Deposit,ACME,5000\n','Date,Description,Amount\n2026-12-01,ACME PAYROLL,5000\n2026-12-15,ACME PAYROLL,5000\n','日期,摘要,金额\n2026-12-01,某某公司 工资,5000\n']){
  const s=readStatement(csv,'USD');
  assert.equal(s.rows.length,0,csv);
  assert.equal(s.incomeRows[0].amount,5000);
  assert.equal(readStatement(csv,'USD','',{flip:true}).incomeRows.length,0,'Flip still turns it round');
 }
});
test('Fees and purchases that mention payroll stay spending in a file without minus signs',()=>{
 for(const row of ['Purchase,Payroll service fee','Card payment,PAYROLL CAFE','Other,Payroll service fee','Fee,ACME payroll']){
  const s=readStatement('Date,Type,Description,Amount\n2026-12-01,'+row+',25\n','USD');
  assert.deepEqual(plain(s.rows.map(r=>r.amount)),[25],row);
 }
 assert.equal(readStatement('日期,摘要,金额\n2026-12-01,工资卡 手续费,5\n','CNY').rows.length,1);
});
const bytes=hex=>new Uint8Array(hex.match(/../g).map(h=>parseInt(h,16)));
test('Shift_JIS statements from Japanese banks and cards are read, and GB18030 ones still are',()=>{
 const bank=decodeStatement(bytes('93fa95742c934597762c82a888f88f6f82b52c82a8976193fc82ea2c8e638d820a323032362f31322f30312c835283938372836a2c3638302c2c393332300a'));
 assert.deepEqual(plain(readStatement(bank,'CNY').rows.map(r=>[r.description,r.amount,r.currency])),[['コンビニ',680,'JPY']]);
 const card=readStatement(decodeStatement(bytes('82b29798977093fa2c82b297989770935896bc2c979897708be08a7a0a323032362f31322f30312c967b89ae2c313530300a')),'CNY');
 assert.equal(card.source,'card');
 assert.deepEqual(plain(card.rows.map(r=>[r.description,r.amount])),[['本屋',1500]]);
 const alipayFile=readStatement(decodeStatement(bytes('bdbbd2d7cab1bce42cbdbbd2d7b7d6c0e02cbdbbd2d7b6d4b7bd2cc9ccc6b7cbb5c3f72ccad52fd6a72cbdf0b6ee2cbdbbd2d7d7b4ccac0a323032362d31322d30312031303a30303a30302cb2cdd2fbc3c0cab32cc4b3c4b3c3e6b9dd2ccee7b7b92cd6a7b3f62c31382e35302cbdbbd2d7b3c9b9a60a')),'USD');
 assert.equal(alipayFile.source,'alipay');
 assert.deepEqual(plain(alipayFile.rows.map(r=>[r.description,r.amount])),[['某某面馆 · 午饭',18.5]]);
});
test('Refund rows have no say in which sign a Debit column normally has',()=>{
 const s=readStatement('Date,Description,Debit,Credit\n2026-12-01,SHOP,-100,\n2026-12-02,REFUND SHOP,30,\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[100,-30]);
});
test('Debit and Credit columns: a refund named only in the type column comes off spending',()=>{
 const s=readStatement('Date,Type,Description,Debit,Credit,Status\n2026-12-01,Purchase,SHOP,100,,Completed\n2026-12-02,Refund,SHOP,,30,Completed\n','USD');
 assert.deepEqual(plain(s.rows.map(r=>r.amount)),[100,-30]);
 assert.equal(s.income,0);
});
test('Alipay: a refund marked 收入 is told by its category too',()=>{
 const s=readStatement(alipayHead+'2026-12-05 10:00:00,退款,某某商城,/,鞋,收入,30.00,余额,交易成功,88_1,T1,\n','CNY');
 assert.deepEqual([s.rows.map(r=>r.amount),s.income].map(plain),[[-30],0]);
});
test('Alipay: a dash is not an order number, and a closed purchase without one still drops its refund',()=>{
 const other=readStatement(alipayHead
  +'2026-12-05 10:00:00,退款,乙店,/,退款-包,不计收支,20.00,余额,退款成功,B1_1,-,\n'
  +'2026-12-02 10:00:00,数码,乙店,/,包,支出,80.00,余额,交易成功,B1,-,\n'
  +'2026-12-01 10:00:00,数码,甲店,/,鞋,支出,100.00,余额,交易关闭,A1,-,\n','CNY');
 assert.deepEqual(amounts(other).map(r=>r[1]),[-20,80]);
 const full=refund=>readStatement(alipayHead
  +`2026-12-05 10:00:00,退款,甲店,/,退款-鞋,不计收支,${refund},余额,退款成功,/,/,\n`
  +'2026-12-01 10:00:00,数码,甲店,/,鞋,支出,100.00,余额,交易关闭,/,/,\n','CNY').rows.length;
 assert.deepEqual([full('100.00'),full('40.00')],[0,1]);
});
