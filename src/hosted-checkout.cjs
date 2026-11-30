'use strict';

const {cents}=require('./direct-pix.cjs');
const generating='checkout:generating';
const validPreferenceId=id=>typeof id==='string'&&/^[\w-]{1,120}$/.test(id);

function body(order,title,methods,notificationUrl){
 if(!Array.isArray(methods)||!methods.some(method=>method.id==='pix'&&method.status==='active')){
  throw Error('Pix indisponível na conta recebedora');
 }
 const expiresAt=new Date(Date.now()+30*60*1000).toISOString();
 const excluded=methods.filter(method=>method.id!=='pix'&&typeof method.id==='string');
 return {
  items:[{id:order.product,title,quantity:1,currency_id:'BRL',unit_price:order.price_cents/100}],
  external_reference:order.id,
  expires:true,
  expiration_date_to:expiresAt,
  payment_methods:{excluded_payment_methods:excluded.map(({id})=>({id})),installments:1},
  ...(notificationUrl?{notification_url:notificationUrl}:{}),
 };
}

function verified(preference,order){
 if(!validPreferenceId(preference?.id)||preference.external_reference!==order.id||String(preference.collector_id)!==order.collector_id)return false;
 const items=preference.items;
 if(!Array.isArray(items)||items.length!==1)return false;
 const [item]=items;
 return item.id===order.product&&item.currency_id==='BRL'&&item.quantity===1&&cents(item.unit_price)===order.price_cents;
}

function url(preference,order){
 if(!verified(preference,order)||typeof preference.init_point!=='string'||preference.init_point.length>1000)return null;
 try{
  const link=new URL(preference.init_point);
  return link.protocol==='https:'&&!link.username&&!link.password&&!link.port&&
   ['www.mercadopago.com.br','mercadopago.com.br','www.mercadopago.com','mercadopago.com'].includes(link.hostname)&&
   ['/checkout/v1/redirect','/checkout/pay','/mla/checkout/pay','/mla/checkout/start','/checkout/start'].includes(link.pathname)&&
   link.searchParams.get('pref_id')===preference.id?link.href:null;
 }catch{return null;}
}

module.exports={generating,validPreferenceId,body,verified,url};
