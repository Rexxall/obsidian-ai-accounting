const {test}=require('node:test'),assert=require('node:assert/strict');
const {feedbackUrl,platformName}=require('./load.cjs').load('src/services/feedback.ts',{},{URLSearchParams});
test('a feedback link opens the issue form with only the three versions filled in',()=>{
 const url=new URL(feedbackUrl('Rexxall/obsidian-ai-accounting','bug',{pluginVersion:'0.10.0',obsidianVersion:'1.13.2',os:'iOS'}));
 assert.equal(url.origin+url.pathname,'https://github.com/Rexxall/obsidian-ai-accounting/issues/new');
 assert.deepEqual(Object.fromEntries(url.searchParams),{template:'2-bug.yml','plugin-version':'0.10.0','obsidian-version':'1.13.2',os:'iOS'});
 assert.equal(new URL(feedbackUrl('a/b','feature',{pluginVersion:'1',obsidianVersion:'1',os:''})).searchParams.get('template'),'3-feature.yml');
});
test('the platform name prefers the mobile app over the desktop system',()=>{
 assert.equal(platformName({isMacOS:true,isIosApp:true}),'iOS');
 assert.equal(platformName({isAndroidApp:true,isLinux:true}),'Android');
 assert.equal(platformName({}),'');
});
