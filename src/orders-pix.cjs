'use strict';
// Official Checkout Transparente Orders API. No invented payer identity.
const pix=require('./direct-pix.cjs');
const isOrderId=x=>typeof x==='string'&&/^ORD[A-Z0-9]{16,60}$/.test(x);
const isTxId=x=>typeof x==='string'&&/^PAY[A-Z0-9]{16,60}$/.test(x);
const marker=o=>String(o?.preference_id||'');
const pendingMarker='pix-order:generating';
const reviewMarker='pix-order:review';
const orderId=o=>marker(o).startsWith('pix-order:')&&isOrderId(marker(o).slice(10))?marker(o).slice(10):null;
const owns=o=>[pendingMarker,reviewMarker].includes(marker(o))||!!orderId(o);
function cents(x){if(typeof x!=='string'&&!Number.isSafeInteger(x))return null;const s=String(x);if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(s))return null;const [a,b='']=s.split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));return Number.isSafeInteger(n)?n:null;}
function body(o,email){pix.body(o,email);const amount=(o.price_cents/100).toFixed(2);return {type:'online',total_amount:amount,external_reference:o.id,processing_mode:'automatic',transactions:{payments:[{amount,payment_method:{id:'pix',type:'bank_transfer'},expiration_time:'PT30M'}]},payer:{email}};}
// A create response may omit account and currency; always GET the order before rendering or reconciling.
function transaction(data,o){if(!data||!isOrderId(data.id)||data.external_reference!==o.id||data.type!=='online'||data.processing_mode!=='automatic'||cents(data.total_amount)!==o.price_cents)return null;if(orderId(o)&&data.id!==orderId(o))return null;const p=data.transactions?.payments;if(!Array.isArray(p)||p.length!==1||!isTxId(p[0]?.id)||cents(p[0].amount)!==o.price_cents||p[0].payment_method?.id!=='pix'||p[0].payment_method?.type!=='bank_transfer')return null;return p[0];}
function verified(data,o){const p=transaction(data,o);if(!p||String(data.user_id??'')!==String(o.collector_id)||!(data.currency==='BRL'||data.country_code==='BRA')||(data.currency&&data.currency!=='BRL')||(data.country_code&&data.country_code!=='BRA')||data.live_mode===false)return null;return p;}
function liveTicket(value,reference){try{if(typeof value!=='string'||value.length>1000)return null;const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!['www.mercadopago.com.br','mercadopago.com.br'].includes(u.hostname))return null;const m=u.pathname.match(/^\/payments\/(\d{1,25})\/ticket$/);if(!m||(pix.validId(reference)&&String(reference)!==m[1]))return null;return {url:u.href,id:m[1]};}catch{return null;}}
function display(data,o,legacy){const p=verified(data,o);if(!p||data.status!=='action_required'||data.status_detail!=='waiting_transfer'||p.status!=='action_required'||p.status_detail!=='waiting_transfer')return null;const t=liveTicket(p.payment_method.ticket_url,p.reference_id);if(!t||!pix.matchesPayment(legacy,o,true)||String(legacy.id)!==t.id||!['pending','in_process'].includes(legacy.status))return null;const d=pix.displayData(legacy,o,true);if(!d||d.code!==p.payment_method.qr_code)return null;const expiry=Date.parse(p.date_of_expiration);if(Number.isFinite(expiry)&&expiry<=Date.now())return null;return {code:d.code,url:t.url,expiry:Number.isFinite(expiry)?expiry:d.expiry};}
function numericPaymentId(p){if(pix.validId(p?.reference_id))return String(p.reference_id);return liveTicket(p?.payment_method?.ticket_url,p?.reference_id)?.id||null;}
function accredited(data,o){const p=verified(data,o);return !!(p&&data.status==='processed'&&data.status_detail==='accredited'&&p.status==='processed'&&p.status_detail==='accredited'&&cents(data.total_paid_amount)===o.price_cents&&cents(p.paid_amount)===o.price_cents&&numericPaymentId(p));}
module.exports={isOrderId,orderId,owns,pendingMarker,reviewMarker,cents,body,transaction,verified,liveTicket,display,accredited,numericPaymentId};
