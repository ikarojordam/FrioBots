'use strict';
const {safeRequestId}=require('./cart-state.cjs');
const {isOrderId}=require('./orders-pix.cjs');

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
// Visit only documented diagnostic containers. Payer fields and raw response
// bodies stay out of persisted diagnostics.
function diagnosticNodes(root){
 const nodes=[];
 function visit(value,depth){
  if(value===null||typeof value!=='object'||depth>10||nodes.length>=48)return;
  if(Array.isArray(value)){
   for(const entry of value.slice(0,12))visit(entry,depth+1);
   return;
  }
  nodes.push(value);
  for(const child of [value.error,value.errors,value.cause,value.details,value.data,value.order,value.transactions,value.payments]){
   visit(child,depth+1);
  }
 }
 visit(root,0);
 return nodes;
}
function providerDiagnostic(data){
 const object=data!==null&&typeof data==='object'&&!Array.isArray(data);
 if(!object)return {provider_code:null,provider_causes:[],field_hints:[],body_format:'non_object'};
 const nodes=diagnosticNodes(data);
 const providerCode=safeCode(data.error)||safeCode(data.code)||safeCode(data.error?.code);
 const codes=[...new Set(nodes.flatMap(n=>[safeCode(n.code),safeCode(n.error)]).filter(code=>code&&code!==providerCode))].slice(0,12);
 const details=[...new Set(nodes.map(n=>safeCode(n.status_detail)).filter(Boolean))].slice(0,12);
 const texts=nodes.flatMap(n=>[n.message,n.description,n.field,n.code,n.details]).filter(v=>typeof v==='string').map(v=>v.slice(0,2000));
 const hints=FIELD_PATTERNS.filter(([,r])=>texts.some(t=>r.test(t))).map(([name])=>name);
 return {provider_code:providerCode,provider_causes:codes,field_hints:hints,body_format:'object',...(details.length?{status_details:details}:{})};
}
function formatPaymentDiagnostic(event){
 if(!event)return 'Nenhum diagnóstico de emissão foi registrado para este pedido.';
 const detail=event.detail||{};
 const terms=[detail.reason,detail.status,detail.provider_code,...(Array.isArray(detail.provider_causes)?detail.provider_causes:[]),...(Array.isArray(detail.status_details)?detail.status_details:[])]
  .map(safeCode).filter(Boolean);
 const http=Number.isInteger(detail.http_status)&&detail.http_status>=400&&detail.http_status<=599?`HTTP ${detail.http_status}`:null;
 const code=[...new Set([http,...terms].filter(Boolean))].slice(0,8);
 const hints=Array.isArray(detail.field_hints)?FIELD_PATTERNS.map(([name])=>name).filter(name=>detail.field_hints.includes(name)):[];
 const requestId=safeRequestId(detail.request_id);
 const orderId=isOrderId(detail.provider_order_id)?detail.provider_order_id:null;
 const references=[orderId&&`Ordem Mercado Pago \`${orderId}\``,requestId&&`ID da solicitação \`${requestId}\``];
 return [safeCode(event.action),...code,...hints,...references].filter(Boolean).join(' • ')||'Evento de pagamento registrado sem código de erro.';
}
module.exports={providerDiagnostic,formatPaymentDiagnostic};
