'use strict';
function parsePrice(value){const m=String(value??'').trim().match(/^(\d{1,7})(?:[.,](\d{1,2}))?$/);if(!m)return null;const cents=Number(m[1])*100+Number((m[2]||'').padEnd(2,'0'));return Number.isSafeInteger(cents)&&cents>=1&&cents<=100000000?cents:null;}
function parseDays(value){const m=String(value??'').trim().match(/^(\d{1,4})(?:\s*dias?)?$/i);const n=m?Number(m[1]):0;return n>=1&&n<=3650?n:null;}
function parseColor(value){const m=String(value??'').trim().match(/^#?([0-9a-f]{6})$/i);return m?parseInt(m[1],16):null;}
function imageUrl(value){const s=String(value??'').trim();if(!s)return null;try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password&&s.length<=500?s:false;}catch{return false;}}
module.exports={parsePrice,parseDays,parseColor,imageUrl};
