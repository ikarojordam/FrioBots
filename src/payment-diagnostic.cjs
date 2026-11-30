'use strict';
// Do not log raw provider messages: they can echo personal data or credentials.
// Only documented-looking short codes and fixed field labels are emitted.
const FIELD_PATTERNS = [
 ['payer.identification', /(?:identification|document|cpf|cnpj)/i],
 ['payer.email', /(?:e[-_ ]?mail)/i],
 ['payer.name', /(?:first_name|last_name|payer[. _-]?name)/i],
 ['payer', /(?:\bpayer\b|pagador)/i],
 ['payment_method_id', /(?:payment_method|payment method|m[eé]todo de pagamento)/i],
 ['transaction_amount', /(?:transaction_amount|\bamount\b|valor)/i],
 ['external_reference', /external_reference/i],
 ['description', /\bdescription\b|descri[cç][aã]o/i],
 ['date_of_expiration', /(?:date_of_expiration|expiration|expira)/i],
 ['notification_url', /notification_url/i],
 ['idempotency', /idempotenc/i],
 ['collector/account', /(?:collector|\baccount\b|conta recebedora)/i],
 ['pix', /\bpix\b/i],
 ['currency', /currency|moeda/i],
 ['authorization', /(?:unauthorized|forbidden|permission|authorization)/i],
];
function safeCode(v){
 if(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=99999999)return String(v);
 if(typeof v!=='string')return null;
 // Exclude long IDs, token-like strings and arbitrary text.
 if(/^\d{1,8}$/.test(v))return v;
 if(/^[a-z][a-z_]{0,47}$/i.test(v)&&!/^app_usr/i.test(v))return v;
 return null;
}
function providerDiagnostic(data){
 const object=data!==null&&typeof data==='object'&&!Array.isArray(data);
 if(!object)return {provider_code:null,provider_causes:[],field_hints:[],body_format:'non_object'};
 const nodes=[data,data.order,...(Array.isArray(data.transactions?.payments)?data.transactions.payments.slice(0,4):[])].filter(x=>x&&typeof x==='object');
 const causes=nodes.flatMap(n=>[...(Array.isArray(n.cause)?n.cause:[]),...(Array.isArray(n.errors)?n.errors:[])]).slice(0,12);
 const details=[...new Set([...nodes.map(n=>safeCode(n.status_detail)),...causes.map(c=>safeCode(c?.status_detail)),...causes.map(c=>safeCode(c?.details?.status_detail))].filter(Boolean))];
 const texts=[data.message,...causes.flatMap(c=>[c?.description,c?.message,c?.field,c?.code,c?.details?.message,typeof c?.details==='string'?c.details:null])].filter(v=>typeof v==='string').map(v=>v.slice(0,2000));
 const hints=FIELD_PATTERNS.filter(([,r])=>texts.some(t=>r.test(t))).map(([name])=>name);
 return {provider_code:safeCode(data.error),provider_causes:[...new Set(causes.map(c=>safeCode(c?.code)).filter(Boolean))],field_hints:hints,body_format:'object',...(details.length?{status_details:details}:{})};
}
function formatPaymentDiagnostic(event){
 if(!event)return 'Nenhum diagnóstico de emissão foi registrado para este pedido.';
 const detail=event.detail||{};
 const terms=[detail.reason,detail.provider_code,...(Array.isArray(detail.provider_causes)?detail.provider_causes:[]),...(Array.isArray(detail.status_details)?detail.status_details:[])]
  .map(safeCode).filter(Boolean);
 const http=Number.isInteger(detail.http_status)&&detail.http_status>=400&&detail.http_status<=599?`HTTP ${detail.http_status}`:null;
 const code=[...new Set([http,...terms].filter(Boolean))].slice(0,8);
 return [safeCode(event.action),...code].filter(Boolean).join(' • ')||'Evento de pagamento registrado sem código de erro.';
}
module.exports={providerDiagnostic,formatPaymentDiagnostic};
