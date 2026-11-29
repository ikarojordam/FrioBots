'use strict';
const validId=x=>/^\d{1,25}$/.test(String(x||''));
const marker=o=>String(o.preference_id||'');
const direct=o=>marker(o)==='pix:generating'||/^pix:\d{1,25}$/.test(marker(o));
const paymentId=o=>/^pix:\d{1,25}$/.test(marker(o))?marker(o).slice(4):null;
const validEmail=x=>typeof x==='string'&&x.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x);
function matchesPayment(p,o,live){return validId(p?.id)&&p.external_reference===o.id&&p.payment_method_id==='pix'&&String(p.collector_id)===String(o.collector_id)&&p.currency_id==='BRL'&&Math.round(Number(p.transaction_amount)*100)===o.price_cents&&p.live_mode===live&&(!paymentId(o)||paymentId(o)===String(p.id));}
// Accept only the provider's HTTPS ticket for this exact payment; never fabricate a URL.
function ticketUrl(value,id){try{if(typeof value!=='string'||value.length>1000)return null;const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!['www.mercadopago.com.br','mercadopago.com.br'].includes(u.hostname)||u.pathname!==`/payments/${id}/ticket`)return null;return u.href;}catch{return null;}}
function displayData(p,o,live){if(!matchesPayment(p,o,live)||!['pending','in_process'].includes(p.status))return null;const t=p.point_of_interaction?.transaction_data;const code=t?.qr_code;if(typeof code!=='string'||code.length<20||code.length>1600||!/^000201[\x20-\x7e]+$/.test(code)||/[`<>]/.test(code))return null;const expiry=Date.parse(p.date_of_expiration);if(Number.isFinite(expiry)&&expiry<=Date.now())return null;return {code,expiry:Number.isFinite(expiry)?expiry:null,url:ticketUrl(t.ticket_url,String(p.id))};}
function body(o,email){if(!validEmail(email))throw Error('E-mail inválido');if(!Number.isSafeInteger(o.price_cents)||o.price_cents<=0||!['security','tickets'].includes(o.product))throw Error('Pedido inválido');return {transaction_amount:o.price_cents/100,description:`Frio ${o.product==='security'?'Security':'Tickets'} • ${o.days} dias`,payment_method_id:'pix',external_reference:o.id,payer:{email}};}
module.exports={direct,paymentId,validEmail,matchesPayment,displayData,body,validId};
