'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
test('commerce is integrated into original client and router',()=>{
 const s=read('src/index.js');
 assert.match(s,/createCommerce\(\{ client, app, isDeveloper \}\)/);
 assert.match(s,/interactionRouter\.register\('commerce', commerce\.matches, commerce\.handle\)/);
 assert.match(s,/\.\.\.commerce\.commands/);
 assert.match(s,/commerce\.start\(\)/);
 assert.match(s,/eco:home/);
 assert.ok(s.split('\n').length>15000);
});
test('payment approval uses signed webhook and independent payment lookup',()=>{
 const s=read('src/commerce.cjs');
 for(const token of ['signatureOK','/v1/payments/','frio_confirm_payment','if(!prod)','external_reference','collector_id'])assert.ok(s.includes(token));
});
test('shared SQL preserves existing verifications and guards duplicate licenses',()=>{
 const s=read('ecosystem.sql');
 assert.doesNotMatch(s,/\b(?:drop|truncate)\s+table\b/i);
 assert.match(s,/for update/i);
 assert.match(s,/payment_id text unique/);
 assert.match(s,/order_id uuid unique/);
 assert.match(s,/enable row level security/);
});
test('music dependencies removed; independent voice connection kept',()=>{
 const p=JSON.parse(read('package.json'));
 assert.equal(p.dependencies['play-dl'],undefined);
 assert.equal(p.dependencies['ffmpeg-static'],undefined);
 assert.ok(p.dependencies['@discordjs/voice']);
});
