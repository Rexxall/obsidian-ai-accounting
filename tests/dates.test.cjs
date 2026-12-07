const {test}=require('node:test'),assert=require('node:assert/strict');
const {localDate,weekOf}=require('./load.cjs').load('src/services/dates.ts');
test('the local date, not the UTC one',()=>{
 assert.equal(localDate(new Date(2026,11,7,0,30)),'2026-12-07');
 assert.equal(localDate(new Date(2026,0,1,23,59)),'2026-01-01');
});
test('a week runs Monday to Sunday and includes the Monday whatever the time of day',()=>{
 assert.deepEqual({...weekOf(new Date(2026,11,7,14,0))},{start:'2026-12-07',end:'2026-12-13'});
 assert.deepEqual({...weekOf(new Date(2026,11,13,23,0))},{start:'2026-12-07',end:'2026-12-13'});
 assert.deepEqual({...weekOf(new Date(2027,0,1,8,0))},{start:'2026-12-28',end:'2027-01-03'});
});
