const {test}=require('node:test'),assert=require('node:assert/strict');
const {localDate,weekOf,entryDateFor}=require('./load.cjs').load('src/services/dates.ts');
test('the local date, not the UTC one',()=>{
 assert.equal(localDate(new Date(2026,11,7,0,30)),'2026-12-07');
 assert.equal(localDate(new Date(2026,0,1,23,59)),'2026-01-01');
});
test('a week runs Monday to Sunday and includes the Monday whatever the time of day',()=>{
 assert.deepEqual({...weekOf(new Date(2026,11,7,14,0))},{start:'2026-12-07',end:'2026-12-13'});
 assert.deepEqual({...weekOf(new Date(2026,11,13,23,0))},{start:'2026-12-07',end:'2026-12-13'});
 assert.deepEqual({...weekOf(new Date(2027,0,1,8,0))},{start:'2026-12-28',end:'2027-01-03'});
});
test('a new entry in a period view is dated today when today is in that period',()=>{
 assert.equal(entryDateFor('month','2026-12','2026-12-07'),'2026-12-07');
 assert.equal(entryDateFor('month','2026-11','2026-12-07'),'2026-11-01');
 assert.equal(entryDateFor('year','2026','2026-12-07'),'2026-12-07');
 assert.equal(entryDateFor('year','2025','2026-12-07'),'2025-01-01');
 assert.equal(entryDateFor('day','2026-12-03','2026-12-07'),'2026-12-03');
});
