'use strict';
// Official Checkout Transparente Orders API. No invented payer identity.
const pix=require('./direct-pix.cjs');
const {createHash}=require('node:crypto');
const isOrderId=x=>typeof x==='string'&&/^ORD[A-Z0-9]{16,60}$/.test(x);
const isTxId=x=>typeof x==='string'&&/^PAY[A-Z0-9]{16,60}$/.test(x);
const marker=o=>String(o?.preference_id||'');
const pendingMarker='pix-order:generating';
const reviewMarker='pix-order:review';
const orderId=o=>marker(o).startsWith('pix-order:')&&isOrderId(marker(o).slice(10))?marker(o).slice(10):null;
const owns=o=>[pendingMarker,reviewMarker].includes(marker(o))||!!orderId(o);
const {cents}=pix;
const validityMinutes=30;
function errorOrderId(response){
 return [response?.order?.id,response?.id,response?.data?.order?.id,response?.data?.id].find(isOrderId)||null;
}
function body(o,email){
 pix.body(o,email);
 const amount=(o.price_cents/100).toFixed(2),expiry=`PT${validityMinutes}M`;
 return {type:'online',total_amount:amount,external_reference:o.id,processing_mode:'manual',expiration_time:expiry,transactions:{payments:[{amount,payment_method:{id:'pix',type:'bank_transfer'},expiration_time:expiry}]},payer:{email}};
}
// A create response may omit account and currency; always GET the order before rendering or reconciling.
function transaction(data,o){if(!data||!isOrderId(data.id)||data.external_reference!==o.id||data.type!=='online'||!['manual','automatic'].includes(data.processing_mode)||cents(data.total_amount)!==o.price_cents)return null;if(orderId(o)&&data.id!==orderId(o))return null;const p=data.transactions?.payments;if(!Array.isArray(p)||p.length!==1||!isTxId(p[0]?.id)||cents(p[0].amount)!==o.price_cents||p[0].payment_method?.id!=='pix'||p[0].payment_method?.type!=='bank_transfer')return null;return p[0];}
function verified(data,o){const p=transaction(data,o);if(!p||String(data.user_id??'')!==String(o.collector_id)||!(data.currency==='BRL'||data.country_code==='BRA')||(data.currency&&data.currency!=='BRL')||(data.country_code&&data.country_code!=='BRA')||data.live_mode===false)return null;return p;}
function readyToProcess(data,tx,now=Date.now()){
 if(data.processing_mode!=='manual'||data.status!=='created'||data.status_detail!=='created'||tx.status!=='created'||!['created','ready_to_process'].includes(tx.status_detail))return false;
 if([data.total_paid_amount,tx.paid_amount].some(amount=>amount!=null&&cents(amount)!==0))return false;
 const created=Date.parse(data.created_date);
 const expires=Date.parse(data.date_of_expiration);
 return Number.isFinite(created)&&created<=now&&now<created+validityMinutes*60_000&&(!Number.isFinite(expires)||now<expires);
}
function processingKey(id){
 const hash=createHash('sha256').update('frio-pix:process:'+id).digest('hex');
 const variant=(8|(parseInt(hash[16],16)&3)).toString(16);
 return `${hash.slice(0,8)}-${hash.slice(8,12)}-8${hash.slice(13,16)}-${variant}${hash.slice(17,20)}-${hash.slice(20,32)}`;
}
function liveTicket(value,reference){try{if(typeof value!=='string'||value.length>1000)return null;const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!['www.mercadopago.com.br','mercadopago.com.br'].includes(u.hostname))return null;const m=u.pathname.match(/^\/payments\/(\d{1,25})\/ticket$/);if(!m||(pix.validId(reference)&&String(reference)!==m[1]))return null;return {url:u.href,id:m[1]};}catch{return null;}}
// The authenticated Orders response carries the Pix data. A sandbox ticket
// explicitly disqualifies the order, including responses without live_mode.
function live(data,tx){
 const url=tx.payment_method.ticket_url;
 const ticket=liveTicket(url,tx.reference_id);
 return url ? Boolean(ticket) : data.live_mode===true;
}
function display(data,o){
 const tx=verified(data,o);
 const waiting=status=>status.status==='action_required'&&['waiting_transfer','waiting_payment'].includes(status.status_detail);
 if(!tx||!live(data,tx)||!waiting(data)||!waiting(tx))return null;
 const {qr_code:code,ticket_url:url}=tx.payment_method;
 if(!pix.validCode(code))return null;
 const expiry=Date.parse(tx.date_of_expiration||data.date_of_expiration);
 if(Number.isFinite(expiry)&&expiry<=Date.now())return null;
 return {code,url:liveTicket(url,tx.reference_id)?.url||null,expiry:Number.isFinite(expiry)?expiry:null};
}
function numericPaymentId(p){
 const url=p?.payment_method?.ticket_url;
 if(url)return liveTicket(url,p.reference_id)?.id||null;
 return pix.validId(p?.reference_id)?String(p.reference_id):null;
}
function accredited(data,o){
 const p=verified(data,o);
 return Boolean(p&&data.status==='processed'&&data.status_detail==='accredited'&&p.status==='processed'&&p.status_detail==='accredited'&&cents(data.total_paid_amount)===o.price_cents&&cents(p.paid_amount)===o.price_cents);
}
module.exports={isOrderId,orderId,errorOrderId,owns,pendingMarker,reviewMarker,cents,body,transaction,verified,readyToProcess,processingKey,liveTicket,live,display,accredited,numericPaymentId};
