'use strict';
const crypto=require('node:crypto');
const pix=require('./direct-pix.cjs');
const ordersPix=require('./orders-pix.cjs');
const {providerDiagnostic,formatPaymentDiagnostic}=require('./payment-diagnostic.cjs');
const {parseGuildReference,cartStage,providerOutcome,safeRequestId}=require('./cart-state.cjs');
const {paymentEnvironment,paymentStatus}=require('./payment-mode.cjs');
const {createShopSettings,EVENTS,ROLES}=require('./shop-settings.cjs');
const {cartError}=require('./cart-errors.cjs');
const {parsePrice,parseDays,parseColor,imageUrl}=require('./catalog.cjs');
const {SlashCommandBuilder,EmbedBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,ModalBuilder,TextInputBuilder,TextInputStyle,MessageFlags,PermissionFlagsBits,AttachmentBuilder,ChannelType}=require('discord.js');
const {integrationDb,integrationConfigured,result,audit}=require('./ecosystem.cjs');
function createCommerce({client,app,isDeveloper}) {
const configured=integrationConfigured();
const release=require('../package.json').version;
const db=configured?integrationDb():null;
const isDev=isDeveloper;
const TOKEN=String(process.env.FRIO_MP_ACCESS_TOKEN||'').trim(), SECRET=process.env.MP_WEBHOOK_SECRET, BASE=String(process.env.PUBLIC_BASE_URL||'').replace(/\/$/,'');
const webhookEnabled=Boolean(SECRET&&BASE.startsWith('https://')); 
// Ambiente explícito: o prefixo APP_USR não prova que a credencial é de produção.
const paymentEnv=paymentEnvironment();
const mode=paymentEnv.mode;
const prod=mode==='production', demoMode=mode==='test';
const shopSettings=createShopSettings({db,result,audit,client,PermissionFlagsBits,ChannelType});
const validProduct=p=>['security','tickets'].includes(p);
const label=p=>p==='security'?'Frio Security':'Frio Tickets';
const money=c=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(c/100);
const now=()=>new Date().toISOString(); const snow=s=>/^\d{17,22}$/.test(String(s)); const uuid=s=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s));
const safe=s=>String(s??'').replace(/[@`<>]/g,'').slice(0,160);
const b=(id,text,style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(id).setLabel(text).setStyle(style);
const link=(url,text)=>new ButtonBuilder().setURL(url).setLabel(text).setStyle(ButtonStyle.Link);
const row=(...buttons)=>new ActionRowBuilder().addComponents(...buttons);
const emb=(title,desc,color=0x3879E9)=>new EmbedBuilder().setTitle(title).setDescription(desc).setColor(color).setFooter({text:'Frio Applications • Manager'}).setTimestamp();
const privateFlags=MessageFlags.Ephemeral;
const V2=32768;
const json=c=>typeof c?.toJSON==='function'?c.toJSON():c;
function v2(payload){
 if(typeof payload==='string'||!payload?.embeds?.length||payload.files?.length)return payload;
 const {embeds,components=[],content,flags=0,...rest}=payload;
 const children=[];
 for(const raw of embeds){const e=json(raw);const heading=e.title?'## '+e.title+'\n':'';children.push({type:10,content:(heading+(e.description||'')).slice(0,4000)||'Frio Applications'});}
 if(content)children.push({type:10,content:String(content).slice(0,2000)});
 if(components.length)children.push({type:14,divider:true,spacing:1},...components.map(json));
 children.push({type:10,content:'-# Frio Applications • Manager'});
 return {...rest,flags:Number(flags)|V2,components:[{type:17,accent_color:json(embeds[0]).color||0x3879E9,components:children}],allowedMentions:{parse:[]}};
}
const reply=(i,p)=>{const out=v2(p);return i.reply({...out,flags:Number(out.flags||0)|(i.inGuild()?privateFlags:0)});};
const edit=(i,p)=>i.editReply(v2(p));
const defer=i=>i.deferReply(i.inGuild()?{flags:privateFlags}:{});

async function auditFor(action,actor,o,detail={}){const entry={actor_id:actor||null,owner_id:o.owner_id||o.buyer_id||null,guild_id:o.guild_id||null,product:o.product||null,order_id:o.order_id||(o.buyer_id?o.id:null),license_id:o.owner_id?o.id:null,detail};await audit(db,action,entry);void shopSettings.emit(action,entry,detail.store_guild_id?detail:null);}
async function dm(uid,payload,kind,protect=true){try{const user=await client.users.fetch(uid);const msg=await user.send({...v2(payload),allowedMentions:{parse:[]}});await result(db.from('frio_dm').insert({message_id:msg.id,channel_id:msg.channelId,recipient_id:uid,kind,protected:protect}));await audit(db,'DM_SENT',{owner_id:uid,detail:{kind,message_id:msg.id}});return true;}catch(e){await audit(db,'DM_FAILED',{owner_id:uid,detail:{kind,code:String(e.code||'send_failed')}}).catch(()=>{});return false;}}
async function mp(path,opts={}){if(!TOKEN)throw Error('MP não configurado');const res=await fetch('https://api.mercadopago.com'+path,{...opts,headers:{Authorization:`Bearer ${TOKEN}`,'Content-Type':'application/json','Accept':'application/json',...opts.headers},signal:AbortSignal.timeout(12000)});let data;try{data=await res.json();}catch{data=null;}if(!res.ok){const e=Error(`Mercado Pago HTTP ${res.status}`);e.providerBody=data;e.httpStatus=res.status;e.providerDiagnostic=providerDiagnostic(data);e.providerCode=e.providerDiagnostic.provider_code;e.requestId=safeRequestId(res.headers.get('x-request-id'));throw e;}if(data===null)throw Error('Resposta JSON inválida do provedor');return data;}
async function payConfig(){return result(db.from('frio_payment_config').select('*').eq('id',1).maybeSingle());}
async function guildId(input){const ref=parseGuildReference(input);if(!ref)throw Error('Informe o ID ou um convite válido do Discord.');if(ref.kind==='id')return ref.value;let invite;try{invite=await client.fetchInvite(ref.value);}catch{throw Error('Convite inválido, expirado ou indisponível. Confira o convite.');}if(!snow(invite.guild?.id))throw Error('Convite sem servidor.');return invite.guild.id;}
async function license(id){if(!uuid(id))return null;return result(db.from('frio_licenses').select('*').eq('id',id).is('deleted_at',null).maybeSingle());}
async function product(p){return result(db.from('frio_products').select('*').eq('product',p).maybeSingle());}
function invite(p,gid){const bits=p.product==='security'?PermissionFlagsBits.ViewAuditLog|PermissionFlagsBits.ManageChannels|PermissionFlagsBits.ManageRoles|PermissionFlagsBits.KickMembers|PermissionFlagsBits.BanMembers|PermissionFlagsBits.ModerateMembers|PermissionFlagsBits.ManageMessages|PermissionFlagsBits.ViewChannel|PermissionFlagsBits.SendMessages|PermissionFlagsBits.ReadMessageHistory|PermissionFlagsBits.EmbedLinks|PermissionFlagsBits.AttachFiles:PermissionFlagsBits.ViewChannel|PermissionFlagsBits.SendMessages|PermissionFlagsBits.ManageChannels|PermissionFlagsBits.ManageThreads|PermissionFlagsBits.CreatePrivateThreads|PermissionFlagsBits.SendMessagesInThreads|PermissionFlagsBits.ReadMessageHistory|PermissionFlagsBits.EmbedLinks|PermissionFlagsBits.AttachFiles|PermissionFlagsBits.ManageMessages;return 'https://discord.com/oauth2/authorize?'+new URLSearchParams({client_id:p.client_id,scope:'bot applications.commands',permissions:String(bits),guild_id:gid,disable_guild_select:'true'});}
// A demonstration QR is intentionally not a BR Code or a payable Pix.
const DEMO_PREFIX='demo-pix:';
const isDemo=o=>String(o.preference_id||'').startsWith(DEMO_PREFIX);
const demoText=o=>'FRIO-TESTE-SEM-VALOR:'+o.id;
const orderLocks=new Set();
function orderView(o){
 const stage=cartStage(o);
 const demo=isDemo(o),terminal=['paid','test_paid','cancelled','failed','refunded','charged_back'].includes(o.status);
 const titles={created:'Seu carrinho',method:'Escolha a forma de pagamento',checkout:'Pagamento iniciado',pending:'Aguardando confirmação do Pix',generating:'Verificando emissão do Pix',review:'Emissão em análise',paid:'Pagamento aprovado',test_paid:'Simulação aprovada',cancelled:'Compra cancelada',failed:'Cobrança não emitida',refunded:'Pagamento reembolsado',charged_back:'Pagamento contestado'};
 let desc=`**Produto:** ${label(o.product)}\n**Plano:** ${safe(o.plan_name||'Premium')} • ${o.days} dias\n**Valor:** ${money(o.price_cents)}\n**Pedido:** \`${o.id}\`\n**Servidor:** ${o.guild_id?`\`${o.guild_id}\``:"A definir após o pagamento"}`;
 const components=[];
 if(stage==='created') {desc+='\n\nConfira os dados antes de finalizar. Nenhuma cobrança foi criada.';components.push(row(b(`eco:cartfinish:${o.id}`,'Finalizar compra',ButtonStyle.Success),b(`eco:cartcancel:${o.id}`,'Cancelar compra',ButtonStyle.Danger)));}
 if(stage==='method'){desc+='\n\nSelecione Pix para continuar.';components.push(row(b(`eco:cartpix:${o.id}`,'Pagar com Pix',ButtonStyle.Primary),b(`eco:cartback:${o.id}`,'Voltar'),b(`eco:cartcancel:${o.id}`,'Cancelar compra',ButtonStyle.Danger)));}
 if(demo&&o.status==='pending'){desc+=`\n\n**Pix demonstrativo — NÃO PAGÁVEL**\nEste código apenas testa a interface, não transfere dinheiro.\n\`\`\`\n${demoText(o)}\n\`\`\``; if(demoMode)components.push(row(b(`eco:carttestapprove:${o.id}`,'Simular aprovação',ButtonStyle.Success),b(`eco:cartcancel:${o.id}`,'Cancelar teste',ButtonStyle.Danger)));else components.push(row(b(`eco:cartcancel:${o.id}`,'Encerrar pedido de teste',ButtonStyle.Danger)));}
 else if(['checkout','pending'].includes(o.status)){
  if(pix.direct(o)||ordersPix.owns(o)){desc+='\n\nA emissão ainda precisa ser validada. Não gere outro pedido enquanto houver uma cobrança em análise.';components.push(row(b(`eco:check:${o.id}`,'Consultar pedido')));}
  else if(o.checkout_url){desc+='\n\nEste pedido foi aberto em uma versão anterior. Consulte o pagamento.';components.push(row(b(`eco:check:${o.id}`,'Consultar pagamento')));}
  else {desc+='\n\nNão há dados de pagamento disponíveis para este pedido. Consulte a equipe se o problema persistir.';components.push(row(b(`eco:check:${o.id}`,'Consultar pedido')));}
 }
 if(['paid','test_paid'].includes(o.status)&&!o.guild_id){
  desc+='\n\nInforme o ID do servidor de destino para concluir.';
  components.push(row(b(`eco:cartdestination:${o.id}`,'Informar servidor',ButtonStyle.Primary)));
 }else if(o.status==='paid'){
  desc+='\n\nPagamento confirmado. Consulte sua licença na área de clientes.';
  components.push(row(b(`eco:check:${o.id}`,'Consultar licença'),b('eco:storemanage','Gerenciar meu bot')));
 }
 if(o.status==='failed'){desc+='\n\nA tentativa foi encerrada. Se precisar de ajuda, envie o ID deste pedido à equipe para consultar o diagnóstico.';components.push(row(b(`eco:cartcancel:${o.id}`,'Fechar carrinho',ButtonStyle.Danger)));}
 if(o.status==='test_paid')desc+='\n\nFluxo de demonstração concluído. Nenhuma cobrança ou licença real foi criada.';
 if(demoMode&&!demo&&o.status!=='paid')desc+='\n\n**Ambiente de teste.**';
 if(!prod&&!demoMode&&!terminal)desc+='\n\n**Pagamento indisponível: aguarde a configuração do responsável.**';
 if(o.status==='cancelled')components.push(row(b(`eco:cartcancel:${o.id}`,'Excluir tópico encerrado',ButtonStyle.Danger)));
 if(terminal)components.push(row(b('eco:clientorders','Meus pedidos')));
 return {embeds:[emb(titles[stage]||'Pedido • '+safe(stage),desc,o.status==='paid'||o.status==='test_paid'?0x22A06B:o.status==='cancelled'?0xAD4343:0x3879E9)],components};
}
async function renderCart(o){if(o.deleted_at)return v2({embeds:[emb('Pedido excluído','Consulte seus outros pedidos na área de clientes.')]});const payload=v2(orderView(o));if(demoMode&&isDemo(o)&&o.status==='pending'){
 try{const png=await require('qrcode').toBuffer(demoText(o),{width:320,margin:3,errorCorrectionLevel:'M'});payload.components[0].components.splice(1,0,{type:12,items:[{media:{url:'attachment://pix-demonstracao.png'},description:'QR demonstrativo, sem valor de pagamento'}]});payload.files=[new AttachmentBuilder(png,{name:'pix-demonstracao.png'})];}catch(e){console.warn('[CART_QR]',e.code||e.message);}
 }else if(prod&&(pix.paymentId(o)||ordersPix.orderId(o))&&['pending','checkout'].includes(o.status)){
 try{const data=ordersPix.orderId(o)
  ?ordersPix.display(await mp('/v1/orders/'+ordersPix.orderId(o)),o)
  :pix.displayData(await mp('/v1/payments/'+pix.paymentId(o)),o,true);
 if(data){const children=payload.components[0].components;children[0].content=children[0].content.replace(/^## [^\n]+/,'## Aguardando pagamento').replace('A emissão ainda precisa ser validada. Não gere outro pedido enquanto houver uma cobrança em análise.','Cobrança validada pelo provedor.');children.splice(1,0,{type:10,content:'**Pix copia e cola**\n```\n'+data.code+'\n```'+(data.expiry?'\nVencimento: <t:'+Math.floor(data.expiry/1000)+':F>':'')});try{const png=await require('qrcode').toBuffer(data.code,{width:420,margin:3,errorCorrectionLevel:'M'});children.splice(1,0,{type:12,items:[{media:{url:'attachment://pix.png'},description:'QR Code Pix da cobrança'}]});payload.files=[new AttachmentBuilder(png,{name:'pix.png'})];}catch(e){console.warn('[CART_QR]',e.code||'render_failed');}}else{payload.components[0].components.splice(1,0,{type:10,content:'Não há um Pix pendente válido para exibir. Consulte o pagamento.'});}}catch{payload.components[0].components.splice(1,0,{type:10,content:'Ainda não consegui validar o Pix com o provedor. Consulte o pagamento; nenhuma nova cobrança será criada.'});}
 }else if(o.status==='paid'&&o.guild_id){
 try{const l=await result(db.from('frio_licenses').select('*').eq('order_id',o.id).is('deleted_at',null).maybeSingle());if(l&&l.owner_id===o.buyer_id&&l.state!=='revoked'&&Date.parse(l.expires_at)>Date.now()){
 const p=await product(l.product);if(p&&snow(p.client_id)&&snow(l.guild_id)){payload.components[0].components.push({type:14,divider:true,spacing:1},{type:10,content:'**Sua licença foi liberada.** Use o botão abaixo para autorizar a aplicação no servidor vinculado.'},json(row(link(invite(p,l.guild_id),'Adicionar meu bot'))));}
 }}catch(e){console.warn('[CART_LICENSE]',e.code||'lookup_failed');}
 }return payload;}
// Cart threads are private, tied to the order and recovered from the existing audit table.
const carts=require('./cart-threads.cjs').createCartThreads({
 client, ChannelType, PermissionFlagsBits, render:renderCart, refresh:order=>readOrder(order.id),
 load:async o=>{const rows=await result(db.from('frio_audit').select('detail').eq('order_id',o.id).eq('action','ORDER_THREAD_CREATED').order('id',{ascending:false}).limit(1));return rows?.[0]?.detail||null;},
 record:(o,detail)=>auditFor('ORDER_THREAD_CREATED',o.buyer_id,o,detail),
 failure:(o,reason)=>auditFor('ORDER_THREAD_FAILED',o.buyer_id,o,{reason:String(reason).slice(0,120),store_guild_id:o.store_guild_id||null}),
 onOpen:async(o,thread)=>{await shopSettings.mention(thread,'open');}
});
// The durable panel is the original bot message, never an ephemeral copy.
async function finishCartReply(i,o,cart,synced){
 if(synced&&i.user.id===o.buyer_id&&i.channelId===cart?.thread_id&&i.guildId===cart?.store_guild_id&&i.channel?.type===ChannelType.PrivateThread&&i.channel?.parentId===cart.parent_id){try{await i.deleteReply();return;}catch(e){console.warn('[CART_ACK]',e.code||'delete_failed');return edit(i,'Carrinho atualizado na mensagem original.');}}
 return edit(i,synced?cartView(o,cart):'Não consegui atualizar o painel do carrinho. Consulte novamente ou procure a equipe.');
}
function cartView(o,cart){
 const title=o.status==='paid'?'Pagamento aprovado':o.status==='cancelled'?'Compra cancelada':o.status==='failed'?'Pedido não concluído':'Carrinho aberto';
 const status=({created:'Aguardando finalização',pending:'Emissão / pagamento em verificação',checkout:'Pagamento iniciado',paid:'Pago',cancelled:'Cancelado',failed:'Falhou',test_paid:'Simulação concluída',refunded:'Reembolsado',charged_back:'Contestado'})[o.status]||'Consulte o carrinho';
 const desc=`**Produto:** ${label(o.product)}\n**Pedido:** \`${o.id.slice(0,8)}\`\n**Status:** ${status}\n\nContinue no tópico privado. Os controles de compra e o Pix ficam exclusivamente no carrinho.`;
 return {embeds:[emb(title,desc)],components:cart?.thread_id?[row(link(`https://discord.com/channels/${cart.store_guild_id}/${cart.thread_id}`,'Ir para o carrinho'))]:[]};
}
function inCart(i,o,cart){return i.user.id===o.buyer_id&&i.channelId===cart?.thread_id&&i.guildId===cart?.store_guild_id&&i.channel?.type===ChannelType.PrivateThread&&i.channel?.parentId===cart.parent_id;}

async function generate(o){const p=await product(o.product);return {embeds:[emb('Pagamento aprovado • sua licença',`**Produto:** ${label(o.product)}\n**Pedido:** \`${o.order_id}\`\n**Licença:** \`${o.id}\`\n**Servidor:** \`${o.guild_id}\`\n**Validade:** <t:${Math.floor(Date.parse(o.expires_at)/1000)}:F>\n**Status:** ${o.state}\nUse Gerar meu bot para abrir a autorização do Discord. A autorização precisa ser concluída por alguém com permissão de gerenciar o servidor. A licença só ativa após o produto validar o vínculo.` ,0x22A06B)],components:[row(link(invite(p,o.guild_id),'Gerar meu bot'),b(`eco:license:${o.id}`,'Gerenciar meu bot'))]};}
async function notifyPaid(id){const o=await result(db.from('frio_orders').select('*').eq('id',id).maybeSingle());if(!o||o.status!=='paid'||o.notified_at||o.deleted_at)return;const l=o.guild_id?await result(db.from('frio_licenses').select('*').eq('order_id',id).is('deleted_at',null).maybeSingle()):null;const claimed=await result(db.from('frio_orders').update({notified_at:now()}).eq('id',id).eq('status','paid').is('deleted_at',null).is('notified_at',null).filter('guild_id',o.guild_id?'eq':'is',o.guild_id||'null').select('id'));if(!claimed.length)return;await carts.sync(o);const cart=await carts.lookup(o);void shopSettings.emit('PAYMENT_APPROVED',{order_id:o.id,owner_id:o.buyer_id,product:o.product,guild_id:o.guild_id,detail:{amount_cents:o.price_cents}},cart);if(cart){try{const thread=await client.channels.fetch(cart.thread_id);if(thread?.type===ChannelType.PrivateThread&&thread.guildId===cart.store_guild_id&&thread.ownerId===client.user.id)await shopSettings.mention(thread,'paid');}catch{}}if(!o.guild_id){await dm(o.buyer_id,orderView(o),'payment_destination');return;}if(!l)return;await shopSettings.grant(o,l);if(l.owner_id!==o.buyer_id)return;const delivered=await dm(o.buyer_id,await generate(l),'license_backup');if(delivered)await auditFor('ORDER_DELIVERY_CONFIRMED',null,o); // Keep the receipt and authorization available until Discord auto-archives the private thread.
}
async function approvePayment(o,id){
 const status=await result(db.rpc('frio_confirm_payment',{p_order:o.id,p_payment:id,p_cents:o.price_cents,p_collector:o.collector_id}));
 if(['paid','already_paid'].includes(status))await notifyPaid(o.id);
 else await auditFor('PAYMENT_REVIEW_REQUIRED',null,o,{status,payment_id:id});
}
async function reversePayment(o,status){
 const reversed=await result(db.rpc('frio_reverse_payment',{p_order:o.id,p_payment:o.payment_id,p_status:status}));
 if(reversed)await carts.sync({...o,status});
}
async function confirmPayment(id,verifiedOrderId=null,transactionId=null){
 if(!prod||!pix.validId(id))return;
 const p=await mp('/v1/payments/'+id);
 if(String(p.id)!==String(id)||!uuid(p.external_reference))return;
 const o=await readOrder(p.external_reference);
 if(!o||isDemo(o)||(!o.checkout_url&&!pix.direct(o)&&!ordersPix.owns(o)))return;
 if(ordersPix.owns(o)&&(!verifiedOrderId||ordersPix.orderId(o)!==verifiedOrderId))return;
 const direct=pix.direct(o)||ordersPix.owns(o);
 const matches=direct?pix.matchesPayment(p,o,true):
  String(p.collector_id)===o.collector_id&&p.currency_id==='BRL'&&pix.cents(p.transaction_amount)===o.price_cents&&p.live_mode===true;
 if(!matches){await auditFor('PAYMENT_MISMATCH',null,o,{payment_id:String(p.id)});return;}
 if(o.status==='paid'&&o.payment_id===String(p.id)&&['refunded','charged_back','cancelled'].includes(p.status)){
  await reversePayment(o,p.status);
  return;
 }
 if(pix.direct(o)&&['cancelled','rejected','refunded','charged_back'].includes(p.status)&&['pending','checkout'].includes(o.status)){
  const fresh=await cartPatch(o,{status:p.status==='rejected'?'failed':p.status});
  if(fresh){await auditFor('PIX_CLOSED',null,fresh,{payment_id:String(p.id),status:p.status});await carts.sync(fresh);}
  return;
 }
 if(p.status==='approved'&&['pending','checkout','paid','created'].includes(o.status))await approvePayment(o,o.status==='paid'?String(p.id):(transactionId||String(p.id)));
}
function signatureOK(req){if(!SECRET)return false;const id=String(req.query['data.id']||'').toLowerCase();const rid=String(req.get('x-request-id')||'');const parts=Object.fromEntries(String(req.get('x-signature')||'').split(',').map(s=>s.trim().split('=')));if(!id||!rid||!parts.ts||!/^\d+$/.test(parts.ts)||!/^\w{64}$/.test(parts.v1||''))return false;const h=crypto.createHmac('sha256',SECRET).update(`id:${id};request-id:${rid};ts:${parts.ts};`).digest('hex');const a=Buffer.from(h),z=Buffer.from(parts.v1);return a.length===z.length&&crypto.timingSafeEqual(a,z);}
app.post('/webhooks/frio-mercadopago',async(req,res)=>{
 if(!configured||!webhookEnabled||!TOKEN||!prod)return res.sendStatus(503);
 if(!signatureOK(req))return res.sendStatus(401);
 try{
  const id=String(req.query['data.id']);
  if(ordersPix.isOrderId(id)){
   const provider=await mp('/v1/orders/'+id);
   if(provider.id!==id)return res.sendStatus(503);
   const o=await readOrder(provider.external_reference);
   if(o&&ordersPix.owns(o))await reconcileOrdersPix(o,provider);
  }else await confirmPayment(id);
  return res.sendStatus(200);
 }catch(e){console.warn('[WEBHOOK]',e.message);return res.sendStatus(503);}
});
app.get('/health/commerce',(_q,res)=>res.json({ok:client.isReady(),product:'manager',release,checkout:'discord_pix',paymentConfigured:!!TOKEN,webhookEnabled,paymentConfirmation:'polling',mode:prod?'production':demoMode?'test':'disabled',modeReason:paymentEnv.reason}));
// Reconciliation works without public URL/webhook. Bounded rotating pages avoid starving older orders.
const POLL_INTERVAL=60000, POLL_BATCH=12;
let polling=false,pendingOffset=0,paidOffset=0;
const processingPix=new Map();
async function processOrdersPix(o,externalId){
 const path='/v1/orders/'+externalId;
 const inflight=processingPix.get(externalId);
 if(inflight)return inflight;
 const request=(async()=>{
  try{
   await mp(path+'/process',{method:'POST',headers:{'X-Idempotency-Key':ordersPix.processingKey(externalId)}});
  }catch(error){
   const detail={provider_order_id:externalId,http_status:error.httpStatus||null,request_id:error.requestId||null,
    reason:'pix_process_not_confirmed',...error.providerDiagnostic};
   console.warn('[PIX_PROCESS]',JSON.stringify({order_id:o.id,...detail}));
   await auditFor('PIX_PROCESS_UNCONFIRMED',null,o,detail);
  }
  // Read the same order after /process, including when its response times out.
  return mp(path);
 })();
 processingPix.set(externalId,request);
 try{return await request;}finally{processingPix.delete(externalId);}
}
async function reconcileOrdersPix(o,provider=null){
 if(!prod||!ordersPix.owns(o))return;
 let externalId=ordersPix.orderId(o);
 let refreshCart=false;
 if(!externalId){
  if(!['pending','checkout'].includes(o.status))return;
  if(!provider){
   const begin=new Date(Date.now()-29*86400000).toISOString(),end=new Date().toISOString();
   const query=new URLSearchParams({begin_date:begin,end_date:end,external_reference:o.id,type:'online',page:'1',page_size:'20'});
   const found=await mp('/v1/orders?'+query);
   const candidates=(Array.isArray(found.data)?found.data:[]).filter(x=>ordersPix.isOrderId(x?.id)&&x.external_reference===o.id);
   const ids=[...new Set(candidates.map(x=>x.id))];
   if(ids.length!==1){if(ids.length>1)console.warn('[PIX_ORDER_REVIEW]',JSON.stringify({order_id:o.id,reason:'multiple_orders'}));return;}
   provider=await mp('/v1/orders/'+ids[0]);
   if(provider.id!==ids[0])return;
  }
  if(!ordersPix.verified(provider,o))return;
  const recovered=await cartPatch(o,{preference_id:'pix-order:'+provider.id});
  if(!recovered)return;
  o=recovered;
  externalId=provider.id;
  await auditFor('PIX_RECOVERED',null,o,{provider_order_id:externalId});
  refreshCart=true;
 }
 provider??=await mp('/v1/orders/'+externalId);
 let tx=ordersPix.verified(provider,o);
 if(!tx){await auditFor('PAYMENT_MISMATCH',null,o,{provider_order_id:externalId});return;}
 if(['pending','checkout'].includes(o.status)&&ordersPix.readyToProcess(provider,tx)){
  provider=await processOrdersPix(o,externalId);
  tx=ordersPix.verified(provider,o);
  if(!tx){await auditFor('PAYMENT_MISMATCH',null,o,{provider_order_id:externalId});return;}
  refreshCart=true;
 }
 const legacyId=ordersPix.numericPaymentId(tx);
 if(o.status==='paid'){
  const linked=o.payment_id===tx.id||o.payment_id===legacyId;
  const status=provider.status;
  if(linked&&status===tx.status&&['refunded','charged_back'].includes(status)){
   await reversePayment(o,status);
  }else if(legacyId&&legacyId===o.payment_id){
   await confirmPayment(legacyId,externalId);
  }else if(linked){
   await notifyPaid(o.id);
  }
  return;
 }
 if(!['pending','checkout'].includes(o.status))return;
 const reversed=provider.status===tx.status&&['refunded','charged_back'].includes(provider.status);
 const outcome=reversed&&ordersPix.live(provider,tx)?provider.status:providerOutcome(provider,tx);
 if(outcome){
  const fresh=await cartPatch(o,{status:outcome});
  if(fresh){await auditFor('PIX_CLOSED',null,fresh,{provider_order_id:externalId,status:provider.status,...providerDiagnostic(provider)});await carts.sync(fresh);}
  return;
 }
 if(ordersPix.accredited(provider,o)){
  if(ordersPix.live(provider,tx))await approvePayment(o,tx.id);
  else if(legacyId)await confirmPayment(legacyId,externalId,tx.id);
  else console.warn('[PIX_ORDER_REVIEW]',JSON.stringify({order_id:o.id,reason:'live_environment_unverified'}));
 }
 if(refreshCart)await carts.sync(o);
}
async function searchOrderPayments(o){
 if(ordersPix.owns(o)){await reconcileOrdersPix(o);return;}
 if(pix.paymentId(o)){await confirmPayment(pix.paymentId(o));return;}
 const query=new URLSearchParams({external_reference:o.id,sort:'date_created',criteria:'desc',range:'date_created',begin_date:'NOW-365DAYS',end_date:'NOW',limit:'20'});
 const data=await mp('/v1/payments/search?'+query);
 const payments=Array.isArray(data.results)?data.results:[];
 if(pix.direct(o)){
  const ids=[...new Set(payments.filter(p=>pix.matchesPayment(p,o,prod)).map(p=>String(p.id)))];
  if(ids.length!==1){if(ids.length>1)console.warn('[PIX_ORDER_REVIEW]',JSON.stringify({order_id:o.id,reason:'multiple_payments'}));return;}
  const fresh=await cartPatch(o,{preference_id:'pix:'+ids[0]});
  if(fresh){await auditFor('PIX_RECOVERED',null,fresh,{payment_id:ids[0]});await carts.sync(fresh);await confirmPayment(ids[0]);}
  return;
 }
 for(const p of payments)if(p.status==='approved')await confirmPayment(String(p.id));
}
async function reconcile(){
 if(!configured||polling||!TOKEN||!prod||!client.isReady())return;
 polling=true;
 try{
  const pending=await result(db.from('frio_orders').select('*').in('status',['checkout','pending']).or('checkout_url.not.is.null,preference_id.like.pix:*,preference_id.like.pix-order:*').order('created_at',{ascending:true}).order('id',{ascending:true}).range(pendingOffset,pendingOffset+POLL_BATCH-1));
  pendingOffset=pending.length<POLL_BATCH?0:pendingOffset+pending.length;
  for(const o of pending){try{await searchOrderPayments(o);}catch(e){console.warn('[RECONCILE]',e.message);}}
  // Also verify previously approved transactions in batches for refunds/chargebacks.
  const paid=await result(db.from('frio_orders').select('*').eq('status','paid').not('payment_id','is',null).order('created_at',{ascending:false}).order('id',{ascending:true}).range(paidOffset,paidOffset+3));
  paidOffset=paid.length<4?0:paidOffset+paid.length;
  for(const o of paid){try{if(ordersPix.owns(o))await reconcileOrdersPix(o);else await confirmPayment(String(o.payment_id));}catch(e){console.warn('[RECONCILE_PAID]',e.message);}}
  const unsent=await result(db.from('frio_orders').select('id').eq('status','paid').is('deleted_at',null).is('notified_at',null).limit(10));
  for(const o of unsent){try{await notifyPaid(o.id);}catch(e){console.warn('[RECONCILE_DM]',e.message);}}
 }catch(e){console.warn('[RECONCILE]',e.message);}finally{polling=false;}
}
// The public shop is a permanent Components V2 message, not a purchase slash command.
const commands=[new SlashCommandBuilder().setName('loja_config').setDescription('Abrir a central da loja de bots (DEV)')];
const textDisplay=content=>({type:10,content});
async function plans(k){return result(db.from('frio_product_plans').select('*').eq('product',k).order('days',{ascending:true}).limit(25));}
async function planById(id){return uuid(id)?result(db.from('frio_product_plans').select('*').eq('id',id).maybeSingle()):null;}
async function registered(k){return result(db.from('frio_applications').select('*').eq('product',k).maybeSingle());}
async function ensureProduct(k,actor){
 const reg=await registered(k),old=await product(k);
 if(!old&&reg?.client_id){await result(db.from('frio_products').upsert({product:k,client_id:reg.client_id,price_cents:1,days:30,enabled:false},{onConflict:'product',ignoreDuplicates:true}));}
 if(old&&reg?.client_id&&old.client_id!==reg.client_id){await result(db.from('frio_products').update({client_id:reg.client_id}).eq('product',k));await audit(db,'APPLICATION_ID_SYNCED',{actor_id:actor,product:k,detail:{before:old.client_id,after:reg.client_id}});}
 return product(k);
}
function storefront(p,items){
 const available=p.enabled?items.filter(x=>x.enabled):[];
 const descriptions=available.map(x=>`**${safe(x.name)}** — ${money(x.price_cents)} • ${x.days} dias`);
 const components=[textDisplay('# '+(p.store_title||label(p.product))+'\n'+(p.store_description||(p.product==='security'?'Proteção, monitoramento e auditoria.':'Atendimento, tickets e automações.'))),{type:14,divider:true,spacing:1}];
 if(p.store_banner)components.push({type:12,items:[{media:{url:p.store_banner}}]});
 components.push(textDisplay(descriptions.join('\n')||'Indisponível no momento.'));
 if(available.length)components.push(selectRow('eco:planselect:'+p.product,'Selecione um plano',available.map(x=>[x.name,x.id,`${money(x.price_cents)} • ${x.days} dias`])));
 components.push(row(b('eco:storehelp','Como funciona')),textDisplay('-# Compra privada • Frio Applications'));
 return {flags:V2,components:[{type:17,accent_color:p.store_color??0x3879E9,components:components.map(json)}],allowedMentions:{parse:[]}};
}
async function refreshStore(k){const p=await product(k);if(!p?.store_channel_id||!p.store_message_id)return false;try{const ch=await client.channels.fetch(p.store_channel_id);const msg=await ch.messages.fetch(p.store_message_id);if(msg.author.id!==client.user.id)return false;await msg.edit(storefront(p,await plans(k)));return true;}catch(e){console.warn('[STOREFRONT_REFRESH]',e.code||e.message);return false;}}
function customerHub(){return {flags:V2,components:[{type:17,accent_color:0x3879E9,components:[textDisplay('# Frio Applications | Área de clientes\nGerencie suas licenças e consulte seus pedidos. A resposta é privada e exclusiva da sua conta.'),{type:14,divider:true,spacing:1},textDisplay('**Gerenciar meu bot**\nConsulte validade, estado, autorização, transferência e configurações da sua instalação.\n\n**Meus pedidos**\nAcompanhe pagamentos e recupere o acesso após a confirmação.'),{type:1,components:[{type:2,style:1,custom_id:'eco:storemanage',label:'Gerenciar meu bot'},{type:2,style:2,custom_id:'eco:clientorders',label:'Meus pedidos'}]},textDisplay('-# Frio Applications • Central do cliente')]}],allowedMentions:{parse:[]}};}
async function publishStorefront(i,channel,kind='store',k){
 if(!i.guildId||!channel||channel.guildId!==i.guildId||![ChannelType.GuildText,ChannelType.GuildAnnouncement].includes(channel.type))return edit(i,'Escolha um canal de texto deste servidor.');
 if(kind==='store'&&channel.type!==ChannelType.GuildText)return edit(i,'A vitrine precisa de um canal de texto comum para criar tópicos privados.');
 const me=i.guild.members.me||await i.guild.members.fetchMe();const permissions=channel.permissionsFor(me);
 if(!permissions?.has(PermissionFlagsBits.ViewChannel)||!permissions?.has(PermissionFlagsBits.SendMessages))return edit(i,'O bot não pode enviar mensagens neste canal.');
 if(kind==='store'&&!carts.canCreate(channel,me))return edit(i,'Para publicar a vitrine, o bot precisa de Ver canal, Enviar mensagens, Criar tópicos privados, Enviar mensagens em tópicos, Ler histórico e Anexar arquivos.');
 if(kind==='clients'){const msg=await channel.send(customerHub());await audit(db,'CUSTOMER_HUB_PUBLISHED',{actor_id:i.user.id,guild_id:i.guildId,detail:{channel_id:channel.id,message_id:msg.id}});return edit(i,`Área de clientes publicada em <#${channel.id}>.`);}
 const p=validProduct(k)?await product(k):null;if(!p)return edit(i,'Configure a aplicação primeiro.');
 if(p.store_channel_id===channel.id&&await refreshStore(k))return edit(i,'Vitrine existente atualizada.');
 const msg=await channel.send(storefront(p,await plans(k)));
 try{await result(db.from('frio_products').update({store_channel_id:channel.id,store_message_id:msg.id}).eq('product',k));}catch(e){await msg.delete().catch(()=>{});throw e;}
 // A publicação antiga deixa de aceitar novas compras. Remove apenas mensagem própria.
 if(p.store_message_id&&p.store_channel_id){try{const old=await client.channels.fetch(p.store_channel_id);const oldMsg=await old.messages.fetch(p.store_message_id);if(oldMsg.author.id===client.user.id)await oldMsg.delete();}catch{}}
 await audit(db,'STOREFRONT_PUBLISHED',{actor_id:i.user.id,guild_id:i.guildId,product:k,detail:{channel_id:channel.id,message_id:msg.id}});
 return edit(i,`Vitrine de ${label(k)} publicada em <#${channel.id}>.`);
}
async function productPreview(i,k,id){
 await defer(i);const [item,plan]=await Promise.all([validProduct(k)?product(k):null,planById(id)]);
 if(!item?.enabled||!plan?.enabled||plan.product!==k||item.store_message_id!==i.message?.id)return edit(i,'Plano indisponível. Abra a vitrine atualizada.');
 const cfg=await payConfig();const enabled=demoMode||!!(prod&&cfg?.enabled&&TOKEN);
 return edit(i,{embeds:[emb(label(k),`**Plano:** ${safe(plan.name)} • ${plan.days} dias\n**Valor:** ${money(plan.price_cents)}\n**Status:** ${enabled?'Disponível':'Pagamento indisponível'}${!enabled?'\nDiagnóstico: '+paymentStatus(paymentEnv,cfg):''}${demoMode?'\nModo de teste.':prod?'':'\nPagamento ainda não habilitado.'}\nEscolha Comprar para abrir seu carrinho privado.`)],components:[row(b(`eco:storebuy:${plan.id}:${plan.price_cents}:${plan.days}`,'Comprar',ButtonStyle.Success).setDisabled(!enabled))]});
}
async function createOrder(i,planId,expectedPrice,expectedDays){
 await defer(i);let stage='plan';
 try {
 const plan=await planById(planId);
 if(!plan?.enabled||plan.price_cents!==Number(expectedPrice)||plan.days!==Number(expectedDays))return edit(i,'O plano mudou ou foi desativado. Selecione novamente na vitrine.');
 stage='catalog';
 const [item,reg]=await Promise.all([product(plan.product),registered(plan.product)]);if(reg&&item?.client_id!==reg.client_id)return edit(i,'A aplicação precisa ser sincronizada no catálogo pela equipe.');
 const p=item?{...item,price_cents:plan.price_cents,days:plan.days,plan_name:plan.name}:null;const cfg=await payConfig();
 if(!p?.enabled||(prod&&(!cfg?.enabled||!TOKEN))||(!prod&&!demoMode))return edit(i,'Loja ou pagamento ainda não configurado. '+paymentStatus(paymentEnv,cfg));
 stage='permissions';
 const parent=i.guildId&&i.channelId===item.store_channel_id?await client.channels.fetch(item.store_channel_id).catch(()=>null):null;
 const meInGuild=i.guild?.members.me||await i.guild?.members.fetchMe().catch(()=>null);
 if(!parent||parent.guildId!==i.guildId||!carts.canCreate(parent,meInGuild))return edit(i,'Não foi possível abrir o carrinho. Peça à equipe para permitir Criar tópicos privados, Enviar mensagens em tópicos, Ler histórico e Anexar arquivos no canal da vitrine (canal de texto comum). Nenhuma cobrança foi criada.');
 const findDraft=()=>result(db.from('frio_orders').select('*').eq('product',p.product).eq('buyer_id',i.user.id).is('guild_id',null).eq('status','created').maybeSingle());
 stage='draft';
 let o=await findDraft(),created=false;
 if(!o){const draft={id:crypto.randomUUID(),buyer_id:i.user.id,product:p.product,guild_id:null,price_cents:p.price_cents,days:p.days,plan_name:p.plan_name,collector_id:cfg?.collector_id||'DEMO'};try{const rows=await result(db.from('frio_orders').insert(draft).select('*'));o=rows[0];created=true;}catch(e){if(e.message!=='23505')throw e;o=await findDraft();}}
 if(!o)return edit(i,'Não consegui registrar o carrinho. Tente novamente.');
 if(o.price_cents!==p.price_cents||o.days!==p.days)return edit(i,'Já existe um carrinho deste produto com outro plano. Abra Meus pedidos e cancele o anterior primeiro.');
 if(prod&&o.collector_id!==cfg.collector_id){const updated=await cartPatch(o,{collector_id:cfg.collector_id});if(!updated)return edit(i,'Carrinho alterado. Abra novamente.');o=updated;await auditFor('ORDER_COLLECTOR_UPDATED',i.user.id,o);}
 stage='audit';
 if(created)await auditFor('ORDER_CREATED',i.user.id,o,{store_guild_id:i.guildId,amount_cents:o.price_cents});
 stage='thread';
 const cart=await carts.open({...o,status:'created',store_guild_id:i.guildId},parent,meInGuild,i.guildId);
 if(!cart){if(created)await result(db.from('frio_orders').update({status:'failed'}).eq('id',o.id).eq('status','created').is('guild_id',null));return edit(i,'Não consegui abrir o tópico privado. Nenhuma cobrança foi criada. Confira as permissões do canal e os logs do Manager.');}
 stage='response';
 await edit(i,cartView(o,cart));if(created)await dm(i.user.id,cartView(o,cart),'order_created',false).catch(e=>console.warn('[CART_DM]',e.code||e.message));
 }catch(e){const diagnostic=cartError(e,stage);console.warn('[CART_OPEN]',JSON.stringify({stage,code:diagnostic.code,guild:i.guildId,user:i.user.id}));return edit(i,{content:diagnostic.message,components:[]});}
}
async function readOrder(id){return uuid(id)?result(db.from('frio_orders').select('*').eq('id',id).maybeSingle()):null;}
async function cartPatch(o,patch){let q=db.from('frio_orders').update(patch).eq('id',o.id).eq('status',o.status).is('deleted_at',null);q=o.preference_id==null?q.is('preference_id',null):q.eq('preference_id',o.preference_id);const rows=await result(q.select('*'));return rows[0]||null;}
async function cartAction(i,action,id){
 const o=await readOrder(id);if(!o||o.deleted_at||o.buyer_id!==i.user.id)return edit(i,'Carrinho indisponível.');
 const cart=await carts.lookup(o);if(!cart)return edit(i,'Carrinho indisponível. Consulte a equipe.');
 if(!inCart(i,o,cart))return edit(i,cartView(o,cart));
 if(orderLocks.has(id))return edit(i,'Aguarde a ação anterior terminar.');orderLocks.add(id);
 try{const current=await readOrder(id);if(!current||current.buyer_id!==i.user.id)return edit(i,'Sem acesso.');let fresh;
  if(['cartfinish','cartserver','cartback'].includes(action)){
   if(current.status!=='created')return edit(i,cartView(current,cart));
   fresh=await cartPatch(current,{preference_id:action==='cartback'?null:'cart:method'});
   if(fresh)await auditFor(action==='cartback'?'CART_BACK':'CART_FINALIZE_OPENED',i.user.id,fresh);
  }else if(action==='cartcancel'){
   if(!(current.status==='created'||(isDemo(current)&&current.status==='pending')||current.status==='failed'||current.status==='cancelled'))return edit(i,'Existe uma cobrança em análise ou já iniciada. Consulte a equipe antes de fechar o carrinho.');
   fresh=current.status==='cancelled'?current:await cartPatch(current,{status:'cancelled'});if(fresh){if(current.status!=='cancelled')await auditFor('ORDER_CANCELLED',i.user.id,fresh);await edit(i,'Compra cancelada.');if(await carts.remove(fresh,cart))await auditFor('ORDER_THREAD_DELETED',i.user.id,fresh);else await edit(i,'Compra cancelada, mas não consegui excluir o tópico. Avise a equipe.');return;}
  }else if(action==='carttestapprove'){
   if(prod||!isDemo(current)||current.status!=='pending'||!demoMode)return edit(i,'Simulação indisponível.');
   fresh=await cartPatch(current,{status:'test_paid'});if(fresh)await auditFor('DEMO_PAYMENT_APPROVED',i.user.id,fresh,{simulation:true});
  }else if(['cartpix','cartpixform'].includes(action)){
   if(current.status!=='created'||current.preference_id!=='cart:method')return finishCartReply(i,current,cart,await carts.sync(current,cart));
   if(demoMode){
    fresh=await cartPatch(current,{status:'pending',preference_id:DEMO_PREFIX+current.id,guild_id:null});
    if(fresh)await auditFor('DEMO_PIX_CREATED',i.user.id,fresh,{simulation:true});
   }else{
    const cfg=await payConfig();
    if(!prod||!TOKEN||!cfg?.enabled||cfg.collector_id!==current.collector_id)return edit(i,'Pix indisponível. Confira a configuração do Mercado Pago com a equipe.');
    if(action!=='cartpixform')return edit(i,'Clique em Pagar com Pix para informar o e-mail de cobrança.');
    const email=i.fields.getTextInputValue('value').trim();
    if(!pix.validEmail(email))return edit(i,'E-mail inválido. Clique em Pagar com Pix para tentar novamente.');
    try{
     const account=await mp('/users/me');
     if(String(account.id)!==cfg.collector_id||account.tags?.includes('test_user')){
      await auditFor('CHECKOUT_SETUP_FAILED',i.user.id,current,{reason:'collector_mismatch'});
      return edit(i,'A equipe precisa conectar a conta de produção do Mercado Pago.');
     }
    }catch(e){
     await auditFor('CHECKOUT_SETUP_FAILED',i.user.id,current,{http_status:e.httpStatus||null,reason:'account_check_failed',...e.providerDiagnostic});
     return edit(i,'Não foi possível validar a conta do Mercado Pago. Tente novamente em instantes.');
    }
    const body=ordersPix.body(current,email);
    const generating=await cartPatch(current,{status:'pending',preference_id:ordersPix.pendingMarker,guild_id:null});
    if(!generating)return edit(i,'O pedido mudou. Consulte novamente.');
    let provider;
    try{
     provider=await mp('/v1/orders',{method:'POST',headers:{'X-Idempotency-Key':generating.id},body:JSON.stringify(body)});
    }catch(e){
     const providerId=ordersPix.errorOrderId(e.providerBody);
     const rejected=[400,401,403,404,422].includes(e.httpStatus)&&!providerId;
     const diagnostic={
      http_status:e.httpStatus||null,reason:e.httpStatus?'provider_error':'request_not_confirmed',
      provider_order_id:providerId,request_id:e.requestId||null,...e.providerDiagnostic,
     };
     const changed=await cartPatch(generating,rejected?{status:'failed'}:{preference_id:ordersPix.reviewMarker});
     console.warn('[PIX_CREATE]',JSON.stringify({order_id:id,...diagnostic}));
     await auditFor(rejected?'PIX_CREATION_REJECTED':'PIX_CREATION_UNCERTAIN',i.user.id,changed||generating,diagnostic);
     if(rejected&&changed){
      await carts.sync(changed,cart);
      return edit(i,'O Mercado Pago recusou a emissão (HTTP '+e.httpStatus+'). O DEV pode consultar o motivo em Vendas.');
     }
     const attempt=changed||await readOrder(id);
     if(attempt&&['pending','checkout'].includes(attempt.status)&&(providerId||e.httpStatus===402)){
      try{
       if(providerId){
        const found=await mp('/v1/orders/'+providerId);
        if(found.id===providerId)await reconcileOrdersPix(attempt,found);
       }else{
        await reconcileOrdersPix(attempt);
       }
      }catch(error){console.warn('[PIX_ORDER_REVIEW]',error.httpStatus||'verification_pending');}
     }
     fresh=await readOrder(id);
     if(!fresh||fresh.deleted_at)return edit(i,'Pedido indisponível. Consulte Meus pedidos.');
     const synced=await carts.sync(fresh,cart);
     if(fresh.status==='failed')return edit(i,'O Mercado Pago encerrou esta tentativa de Pix sem emitir a cobrança. O DEV pode consultar o motivo em Vendas.');
     if(fresh.status==='cancelled')return edit(i,'O Mercado Pago confirmou o cancelamento desta tentativa de Pix.');
     if(['paid','refunded','charged_back'].includes(fresh.status)||ordersPix.orderId(fresh))return finishCartReply(i,fresh,cart,synced);
     if(!synced)return edit(i,'A emissão ainda está em análise. Acompanhe o pedido em Meus pedidos.');
     return edit(i,'A emissão ainda está em análise. Use Consultar pedido no carrinho.');
    }
    if(!ordersPix.transaction(provider,generating)){
     fresh=await cartPatch(generating,{preference_id:ordersPix.reviewMarker})||await readOrder(id);
     await auditFor('PIX_CREATION_UNCERTAIN',i.user.id,fresh||generating,{reason:'unexpected_response'});
    }else{
     fresh=await cartPatch(generating,{preference_id:'pix-order:'+provider.id})||await readOrder(id);
     if(fresh){
      await auditFor('PIX_CREATED',i.user.id,fresh,{provider_order_id:provider.id});
      if(provider.processing_mode==='manual'||providerOutcome(provider,provider.transactions.payments[0])||provider.status==='processed'){
       try{
        await reconcileOrdersPix(fresh);
        fresh=await readOrder(id);
       }catch(error){console.warn('[PIX_ORDER_REVIEW]',error.httpStatus||'verification_pending');}
      }
     }
    }
   }
  }
  if(!fresh)return edit(i,'O pedido mudou. Consulte novamente.');
  if(fresh.status==='paid')return finishCartReply(i,fresh,cart,await carts.sync(fresh,cart));
  const synced=await carts.sync(fresh,cart);await finishCartReply(i,fresh,cart,synced);
  if(['test_paid','cancelled'].includes(fresh.status)){if(fresh.guild_id&&synced&&await carts.close(fresh,cart))await auditFor('ORDER_THREAD_ARCHIVED',i.user.id,fresh);if(fresh.status==='test_paid')await dm(fresh.buyer_id,orderView(fresh),'demo_receipt',false);}
  else if(fresh.status==='checkout'||(fresh.status==='pending'&&(pix.paymentId(fresh)||ordersPix.orderId(fresh))))await dm(fresh.buyer_id,cartView(fresh,cart),'order_checkout',false);
 }finally{orderLocks.delete(id);}
}
async function listLicenses(i,uid,page=0){
 if(uid!==i.user.id&&!isDev(i.user.id))return {content:'Sem acesso.'};
 const size=20;page=Math.max(0,Math.min(100,Number(page)||0));
 const data=await result(db.from('frio_licenses').select('*').eq('owner_id',uid).is('deleted_at',null).order('created_at',{ascending:false}).order('id',{ascending:true}).range(page*size,page*size+size));
 const items=data.slice(0,size);
 const components=[];
 if(items.length)components.push(selectRow('eco:licensepick','Selecione seu bot',items.map(l=>[`${label(l.product)} • ${l.guild_id.slice(-6)}`,l.id,`${l.state} • ${l.plan}`])));
 components.push(row(b(`eco:licensepage:${uid}:${Math.max(0,page-1)}`,'Anterior').setDisabled(page===0),b(`eco:licensepage:${uid}:${page+1}`,'Próxima').setDisabled(data.length<=size||page>=100)));
 return {embeds:[emb(uid===i.user.id?'Gerenciar meus bots':'Cliente • '+uid,items.length?`**Página ${page+1}**\nSelecione uma licença para consultar ou gerenciar.\n\n`+items.map(l=>`**${label(l.product)}** • ${l.state}\nServidor: \`${l.guild_id}\``).join('\n\n'):'Nenhuma licença nesta página.')],components};
}
async function listOrders(uid,page=0){
 const size=20;page=Math.max(0,Math.min(100,Number(page)||0));
 const data=await result(db.from('frio_orders').select('id,product,status,price_cents,created_at').eq('buyer_id',uid).is('deleted_at',null).order('created_at',{ascending:false}).order('id',{ascending:true}).range(page*size,page*size+size));
 const items=data.slice(0,size);const components=[];
 if(items.length)components.push(selectRow('eco:orderpick','Selecione um pedido',items.map(o=>[`${label(o.product)} • ${o.id.slice(0,8)}`,o.id,`${money(o.price_cents)} • ${o.status}`])));
 components.push(row(b(`eco:orderpage:${Math.max(0,page-1)}`,'Anterior').setDisabled(page===0),b(`eco:orderpage:${page+1}`,'Próxima').setDisabled(data.length<=size||page>=100),b('eco:storemanage','Meus bots')));
 return {embeds:[emb('Meus pedidos',items.length?`**Página ${page+1}**\nSelecione um pedido para consultar o pagamento.`:'Nenhum pedido nesta página.')],components};
}
async function manage(l){const p=await product(l.product);return {embeds:[emb(label(l.product)+' • Gerenciamento',`**Proprietário:** \`${l.owner_id}\`\n**Guild:** \`${l.guild_id}\`\n**Plano:** ${l.plan}\n**Estado:** ${Date.parse(l.expires_at)<Date.now()?'expirado':l.state}\n**Validade:** <t:${Math.floor(Date.parse(l.expires_at)/1000)}:F>\n**Heartbeat:** ${l.heartbeat_at?'<t:'+Math.floor(Date.parse(l.heartbeat_at)/1000)+':R>':'aguardando instalação'}\n**Revisão:** ${l.revision}`)],components:[row(link(invite(p,l.guild_id),'Adicionar bot'),b(`eco:pause:${l.id}`,'Desligar',ButtonStyle.Danger),b(`eco:resume:${l.id}`,'Religar',ButtonStyle.Success),b(`eco:reload:${l.id}`,'Recarregar')),row(b(`eco:guild:${l.id}`,'Trocar servidor'),b(`eco:owner:${l.id}`,'Trocar dono'),b(`eco:history:${l.id}`,'Histórico'),b(`eco:backup:${l.id}`,'Enviar backup DM')),row(b('eco:storemanage','Meus bots'),b('eco:clientorders','Meus pedidos'))]};}
function modal(id,title,name,field){return new ModalBuilder().setCustomId(id).setTitle(title).addComponents(row(new TextInputBuilder().setCustomId(name).setLabel(field).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)));}
const selectRow=(id,placeholder,options)=>({type:1,components:[{type:3,custom_id:id,placeholder,min_values:1,max_values:1,options:options.map(([label,value,description])=>({label,value,description}))}]});
const back=()=>row(b('eco:shop','Voltar à loja'),b('eco:home','Ecossistema'));
function devPanel(){return {embeds:[emb('Frio Manager | Ecossistema','Escolha uma área administrativa. Todas as ações comerciais são auditadas.')],components:[selectRow('eco:devnav','Escolha uma área',[['Clientes','customer','Buscar cliente pelo ID'],['Instalações','server','Consultar servidor'],['Vendas','orders','Pedidos recentes'],['Auditoria','audit','Exportar registros comerciais'],['Limpar DM','cleanup','Remover avisos antigos do bot'],['Diagnóstico','system','RAM, ping e instalações'],['Configurar loja','shop','Catálogo, pagamentos e vitrine']]),row(b('frio_panel:dev:home','Voltar ao DEV'))]};}
function shopPanel(){return {embeds:[emb('Loja de bots | Configuração','Configure aplicações, planos, vitrines independentes e pagamentos. As credenciais ficam no ambiente seguro.')],components:[selectRow('eco:shopnav','Selecione uma configuração',[['Aplicações e planos','catalog','Preços, durações e personalização'],['Mercado Pago','paycfg','Configurar conta e testar conexão'],['Publicar vitrine','storepublish','Escolher uma aplicação'],['Publicar área de clientes','clientspublish','Escolher canal de gerenciamento'],['Logs comerciais','shoplogs','Canal padrão e eventos individuais'],['Cargos e menções','shoproles','Cargos de clientes e equipe dos carrinhos']]),row(b('eco:home','Voltar ao Ecossistema'))]};}
async function catalogPanel(){const ps=await result(db.from('frio_products').select('*').in('product',['security','tickets']));const regs=await result(db.from('frio_applications').select('product,client_id'));return {embeds:[emb('Aplicações',['security','tickets'].map(k=>{const p=ps.find(x=>x.product===k);const r=regs.find(x=>x.product===k);return `**${label(k)}**\n${r?'Identificação automática disponível':p?'Identificação anterior disponível':'Aguardando registro do bot'} • ${p?.enabled?'Ativo':'Desativado'}`;}).join('\n\n'))],components:[selectRow('eco:productpick','Selecione uma aplicação',[['Frio Security','security','Configurar vitrine e planos'],['Frio Tickets','tickets','Configurar vitrine e planos']]),back()]};}
async function productConfigPanel(k){const p=await product(k);if(!p)return {embeds:[emb(label(k),'Aguardando o registro automático. Atualize e inicie esta aplicação com o mesmo Supabase. Depois volte ao catálogo.')],components:[browCatalog()]};const items=await plans(k);return {embeds:[emb(label(k)+' | Configuração',`**Vitrine:** ${safe(p.store_title||label(k))}\n**Disponibilidade:** ${p.enabled?'Ativo':'Desativado'}\n**Canal:** ${p.store_channel_id?'<#'+p.store_channel_id+'>':'Não publicado'}\n\n**Planos (${items.length}/25)**\n${items.map(x=>`${safe(x.name)} • ${money(x.price_cents)} • ${x.days} dias • ${x.enabled?'ON':'OFF'}`).join('\n')||'Nenhum plano cadastrado.'}`)],components:[row(b('eco:productedit:'+k,'Personalizar vitrine',ButtonStyle.Primary),b('eco:producttoggle:'+k,p.enabled?'Desativar':'Ativar')),row(b('eco:plannew:'+k,'Criar plano',ButtonStyle.Success).setDisabled(items.length>=25),b('eco:publishproduct:'+k,'Publicar vitrine')), ...(items.length?[selectRow('eco:planadmin:'+k,'Gerenciar plano',items.map(x=>[x.name,x.id,`${money(x.price_cents)} • ${x.days} dias`]))]:[]),browCatalog()]};}
function browCatalog(){return row(b('eco:catalog','Voltar ao catálogo'),b('eco:shop','Loja'));}
const field=(id,name,placeholder,max,style=TextInputStyle.Short,required=true,value='')=>{const f=new TextInputBuilder().setCustomId(id).setLabel(name).setPlaceholder(placeholder).setStyle(style).setRequired(required).setMaxLength(max);if(value)f.setValue(String(value).slice(0,max));return row(f);};
function productModal(k,p){return new ModalBuilder().setCustomId('eco:productform:'+k).setTitle('Personalizar '+label(k)).addComponents(field('title','Título da vitrine',label(k),100,TextInputStyle.Short,true,p?.store_title||label(k)),field('description','Descrição','Benefícios e informações do produto',700,TextInputStyle.Paragraph,true,p?.store_description||''),field('color','Cor HEX','#3879E9',7,TextInputStyle.Short,true,'#'+(p?.store_color??0x3879E9).toString(16).padStart(6,'0')),field('banner','URL HTTPS do banner (opcional)','https://...',500,TextInputStyle.Short,false,p?.store_banner||''));}
function planModal(id,k,old=null){return new ModalBuilder().setCustomId(old?'eco:planformedit:'+id:'eco:planform:'+k).setTitle(old?'Editar plano':'Criar plano').addComponents(field('name','Nome do plano','Mensal, trimestral, anual...',60,TextInputStyle.Short,true,old?.name),field('price','Preço em reais','0,90 ou 0.90',16,TextInputStyle.Short,true,old?(old.price_cents/100).toFixed(2):''),field('days','Validade em dias','30, 90, 365...',12,TextInputStyle.Short,true,old?String(old.days):''));}
function planAdmin(p){return {embeds:[emb('Plano | '+safe(p.name),`**Preço:** ${money(p.price_cents)}\n**Validade:** ${p.days} dias\n**Estado:** ${p.enabled?'Ativo':'Desativado'}`)],components:[row(b('eco:planedit:'+p.id,'Editar'),b('eco:plantoggle:'+p.id,p.enabled?'Desativar':'Ativar'),b('eco:plandelete:'+p.id,'Excluir',ButtonStyle.Danger)),row(b('eco:productback:'+p.product,'Voltar'))]};}
function channelPicker(kind='store',k){return {embeds:[emb(kind==='clients'?'Publicar área de clientes':'Publicar '+label(k),'Selecione o canal de texto. A vitrine da aplicação será independente.')],components:[{type:1,components:[{type:8,custom_id:kind==='clients'?'eco:clientschannel':'eco:storechannel:'+k,placeholder:'Selecione o canal',channel_types:kind==='clients'?[0,5]:[0],min_values:1,max_values:1}]},back()]};}
async function paymentPanel(){const c=await payConfig();const diagnostic=paymentStatus(paymentEnv,c);return {embeds:[emb('Formas de pagamento | Mercado Pago',`**Status:** ${c?.enabled&&TOKEN?'Ativado':'Desativado'}\n**Conta recebedora:** ${c?.collector_id||'Não identificada'}\n**Access Token:** ${TOKEN?'Configurado':'Ausente'}\n**Diagnóstico:** ${diagnostic}\n**Ambiente:** ${prod?'Produção (operador autorizado)':demoMode?'Teste — não libera licença real':'Não habilitado (MP_MODE)'}\n**Versão:** ${release}\n**Cobrança:** Pix no carrinho, com e-mail de cobrança\n**Confirmação:** consulta automática pela API${webhookEnabled?' + webhook opcional':''}\nConfigure FRIO_MP_ACCESS_TOKEN no ambiente seguro. Conectar identifica a conta automaticamente.`)],components:[row(b('eco:payconnect','Conectar automaticamente',ButtonStyle.Success).setDisabled(!TOKEN),b('eco:paytest','Testar conexão').setDisabled(!TOKEN),b('eco:payoff','Desativar')),back()]};}
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
function report(rows,title){const html=`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>body{background:#101828;color:#dce6f5;font:15px system-ui;margin:32px}h1{color:#81b5ff}article{background:#1c293d;border:1px solid #35445b;border-radius:12px;padding:16px;margin:12px 0}small{color:#a9bedb}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>${esc(title)}</h1><p>${rows.length} registros comerciais • ${esc(now())}</p>${rows.map(r=>`<article><strong>${esc(r.action)}</strong><br><small>${esc(r.created_at)} • ${esc(r.product)}</small><p>Cliente: ${esc(r.owner_id)} · Executor: ${esc(r.actor_id)} · Servidor: ${esc(r.guild_id)}</p><pre>${esc(JSON.stringify(r.detail,null,2))}</pre></article>`).join('')}</html>`;return new AttachmentBuilder(Buffer.from(html),{name:'frio-auditoria.html'});}
async function change(i,l,patch,action){const changed=await result(db.from('frio_licenses').update({...patch,revision:l.revision+1}).eq('id',l.id).eq('revision',l.revision).select('*'));if(!changed.length)throw Error('Licença mudou. Reabra o painel.');await auditFor(action,i.user.id,changed[0],{before:{owner:l.owner_id,guild:l.guild_id,state:l.state,revision:l.revision},after:{owner:changed[0].owner_id,guild:changed[0].guild_id,state:changed[0].state,revision:changed[0].revision}});return changed[0];}
async function shopConfigPanel(i,kind,key){
 if(!i.guildId)return {embeds:[emb('Configuração da loja','Use este painel no servidor da loja.')]};
 let c;try{c=await shopSettings.read(i.guildId);}catch{return {embeds:[emb('Migração necessária','Execute shop-settings-migration.sql no Supabase antes de configurar logs e cargos.')],components:[back()]};}
 if(kind==='logs'){
  const items=Object.entries(EVENTS);const desc=items.map(([k,n])=>`**${n}:** ${Object.hasOwn(c.log_channels,k)?c.log_channels[k]?'<#'+c.log_channels[k]+'>':'Desativado':k==='all'?'Não configurado':'Herdar padrão'}`).join('\n');
  return {embeds:[emb('Logs comerciais',desc)],components:[selectRow('eco:logpick','Configurar evento',items.map(([k,n])=>[n,k,'Canal de registro'])),back()]};
 }
 if(kind==='logdetail'&&Object.hasOwn(EVENTS,key))return {embeds:[emb('Logs • '+EVENTS[key], 'Escolha um canal neste servidor. Desativar impede o envio; herdar usa o padrão.')],components:[{type:1,components:[{type:8,custom_id:'eco:logchannel:'+key,placeholder:'Selecione o canal',channel_types:[0],min_values:1,max_values:1}]},row(b('eco:logdisable:'+key,'Desativar'),b('eco:loginherit:'+key,'Herdar padrão').setDisabled(key==='all'),b('eco:shoplogs','Voltar'))]};
 if(kind==='roles')return {embeds:[emb('Cargos e menções',Object.entries(ROLES).map(([k,n])=>`**${n}:** ${c.roles[k]?'<@&'+c.roles[k]+'>':'Não configurado'}`).join('\n')+'\n\nMenções: abertura '+(c.mentions.open?'ON':'OFF')+' • aprovação '+(c.mentions.paid?'ON':'OFF')+' • falha '+(c.mentions.error?'ON':'OFF')+'\n-# Cargos administrativos são apenas mencionados, nunca concedidos automaticamente. Para ler tópicos privados, a equipe precisa de acesso autorizado pelo Discord.')],components:[selectRow('eco:rolepick','Configurar cargo',Object.entries(ROLES).map(([k,n])=>[n,k,'Selecionar cargo'])),row(...['open','paid','error'].map(k=>b('eco:mentiontoggle:'+k,({open:'Abertura',paid:'Aprovação',error:'Falha'})[k]+(c.mentions[k]?' ON':' OFF')))),back()]};
 if(kind==='roledetail'&&Object.hasOwn(ROLES,key))return {embeds:[emb('Cargo • '+ROLES[key],'Selecione um cargo deste servidor. Cargos de benefícios não podem ter permissões administrativas.')],components:[{type:1,components:[{type:6,custom_id:'eco:rolechoose:'+key,placeholder:'Selecione o cargo',min_values:1,max_values:1}]},row(b('eco:roleclear:'+key,'Remover configuração'),b('eco:shoproles','Voltar'))]};
 return {content:'Opção inválida.'};
}
async function shopConfigAction(i,action,id){
 await defer(i);if(!i.guildId)return edit(i,'Use no servidor da loja.');
 try{
 if(action==='shoplogs'||action==='shoproles')return edit(i,await shopConfigPanel(i,action==='shoplogs'?'logs':'roles'));
 if(action==='logpick'&&i.isStringSelectMenu())return edit(i,await shopConfigPanel(i,'logdetail',i.values[0]));
 if(action==='rolepick'&&i.isStringSelectMenu())return edit(i,await shopConfigPanel(i,'roledetail',i.values[0]));
 let section,key=id,value;
 if(['logchannel','logdisable','loginherit'].includes(action)&&Object.hasOwn(EVENTS,key)){
  section='log_channels';if(action==='logchannel'&&i.isChannelSelectMenu()){const ch=await i.guild.channels.fetch(i.values[0]);if(ch?.guildId!==i.guildId||ch.type!==ChannelType.GuildText)return edit(i,'Canal inválido.');if(ch.permissionsFor(i.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)!==false)return edit(i,'Escolha um canal privado da equipe para proteger os dados comerciais.');value=ch.id;}else if(action==='logdisable'&&i.isButton())value=null;else if(action==='loginherit'&&i.isButton()&&key!=='all')value=undefined;else return edit(i,'Opção inválida.');
 }else if(['rolechoose','roleclear'].includes(action)&&Object.hasOwn(ROLES,key)){
  section='roles';if(action==='rolechoose'&&i.isRoleSelectMenu()){const r=await i.guild.roles.fetch(i.values[0]);if(!r||r.id===i.guildId||r.guild.id!==i.guildId)return edit(i,'Cargo inválido.');if(['customer','premium','security','tickets'].includes(key)&&!shopSettings.safeRole(r,i.guild))return edit(i,'Cargo não gerenciável ou contém permissões administrativas.');value=r.id;}else if(action==='roleclear'&&i.isButton())value=null;else return edit(i,'Opção inválida.');
 }else if(action==='mentiontoggle'&&i.isButton()&&['open','paid','error'].includes(key)){section='mentions';const old=await shopSettings.read(i.guildId);value=!old.mentions[key];}else return edit(i,'Opção inválida.');
 const old=await shopSettings.read(i.guildId);await shopSettings.write(i.guildId,section,key,value);const entry={actor_id:i.user.id,guild_id:i.guildId,detail:{section,key,before:old[section][key]??null,after:value??null}};await audit(db,'SHOP_SETTINGS_UPDATED',entry);void shopSettings.emit('SHOP_SETTINGS_UPDATED',entry,{store_guild_id:i.guildId});return edit(i,await shopConfigPanel(i,section==='log_channels'?'logs':'roles'));
 }catch(e){console.warn('[SHOP_CONFIG]',String(e.code||e.message).slice(0,100));return edit(i,'Não foi possível salvar. Verifique a migração Beta.13 e as permissões.');}
}
async function handler(i){if(i.isChatInputCommand()){const c=i.commandName;if(c==='comprar')return reply(i,{content:'Use a vitrine oficial do Frio Manager.'});if(c==='meubot'){await defer(i);return edit(i,await listLicenses(i,i.user.id));}if(c==='ajuda')return reply(i,{content:'**Frio Manager**\n`/comprar` — criar pedido\n`/meubot` — gerenciar suas licenças\n`/loja_config` — pagamentos e catálogo (DEV)\n`/dev` — clientes, vendas, auditoria e ferramentas (DEV)'});if(!isDev(i.user.id))return reply(i,{content:'Exclusivo DEV.'});if(c==='dev')return reply(i,devPanel());if(c==='logs'){await defer(i);const uid=i.options.getUser('cliente')?.id,gid=i.options.getString('servidor');if(gid&&!snow(gid))return edit(i,'Guild ID inválido.');let q=db.from('frio_audit').select('*').order('created_at',{ascending:false}).limit(500);if(uid)q=q.eq('owner_id',uid);if(gid)q=q.eq('guild_id',gid);const ls=await result(q);await audit(db,'DEV_AUDIT_EXPORT',{actor_id:i.user.id,detail:{count:ls.length,filter:uid?'customer':gid?'guild':'all'}});return edit(i,{content:`${ls.length} registros comerciais.`,files:[report(ls,'Frio • Logs comerciais')]});}if(c==='loja_config')return reply(i,shopPanel());}
 let [,action,id]=String(i.customId||'').split(':');const dev=isDev(i.user.id);if(['devnav','shopnav'].includes(action)){if(!dev)return reply(i,{content:'Exclusivo DEV.'});const allow=action==='devnav'?['customer','server','orders','audit','cleanup','system','shop']:['catalog','paycfg','storepublish','clientspublish','shoplogs','shoproles'];if(!i.isStringSelectMenu()||!allow.includes(i.values[0]))return reply(i,{content:'Opção inválida.'});action=i.values[0];}const devActions=['devorderpick','devordersearch','devorderform','devorderdelete','devinstallationdelete','devinstallationconfirm','home','customer','server','orders','audit','paycfg','collector','payconnect','paytest','payoff','cleanup','system','customerform','serverform','collectorform','cleanupform','storepublish','storepublishform','storechannel','clientspublish','clientschannel','shop','catalog','productpick','productedit','productform','producttoggle','productback','plannew','planform','planformedit','planadmin','planedit','plantoggle','plandelete','plandeleteconfirm','publishproduct','publishpick','shoplogs','shoproles','logpick','logchannel','logdisable','loginherit','rolepick','rolechoose','roleclear','mentiontoggle'];if(devActions.includes(action)&&!dev)return reply(i,{content:'Exclusivo DEV.'});if(action==='home')return reply(i,devPanel());if(action==='shop')return reply(i,shopPanel());
 if(['shoplogs','shoproles','logpick','logchannel','logdisable','loginherit','rolepick','rolechoose','roleclear','mentiontoggle'].includes(action))return shopConfigAction(i,action,id);
 if(action==='catalog'){await defer(i);return edit(i,await catalogPanel());}
 if(action==='productpick'&&i.isStringSelectMenu()){const k=i.values[0];if(!validProduct(k))return reply(i,{content:'Produto inválido.'});await defer(i);await ensureProduct(k,i.user.id);return edit(i,await productConfigPanel(k));}
 if(action==='productback'&&validProduct(id)){await defer(i);return edit(i,await productConfigPanel(id));}
 if(action==='productedit'&&i.isButton()&&validProduct(id))return i.showModal(productModal(id,await product(id)));
 if(action==='productform'&&i.isModalSubmit()){await defer(i);if(!validProduct(id))return edit(i,'Produto inválido.');const old=await product(id);if(!old)return edit(i,'Aplicação ainda não registrada.');const title=i.fields.getTextInputValue('title').trim(),description=i.fields.getTextInputValue('description').trim(),color=parseColor(i.fields.getTextInputValue('color')),banner=imageUrl(i.fields.getTextInputValue('banner'));if(!title||!description||color===null||banner===false)return edit(i,'Informe título, descrição, cor HEX válida e URL HTTPS opcional.');const data={store_title:title,store_description:description,store_color:color,store_banner:banner};await result(db.from('frio_products').update(data).eq('product',id));await audit(db,'STOREFRONT_CUSTOMIZED',{actor_id:i.user.id,product:id,detail:{before:old,after:data}});await refreshStore(id);return edit(i,await productConfigPanel(id));}
 if(action==='producttoggle'&&i.isButton()&&validProduct(id)){await defer(i);const old=await product(id);if(!old)return edit(i,'Configure o produto primeiro.');await result(db.from('frio_products').update({enabled:!old.enabled}).eq('product',id));await audit(db,'PRODUCT_AVAILABILITY',{actor_id:i.user.id,product:id,detail:{enabled:!old.enabled}});await refreshStore(id);return edit(i,await productConfigPanel(id));}
 if(action==='plannew'&&i.isButton()&&validProduct(id))return i.showModal(planModal(null,id));
 if(action==='planedit'&&i.isButton()){const p=await planById(id);return p?i.showModal(planModal(id,p.product,p)):reply(i,{content:'Plano não encontrado.'});}
 if(['planform','planformedit'].includes(action)&&i.isModalSubmit()){await defer(i);const old=action==='planformedit'?await planById(id):null;const k=old?.product||id;if(!validProduct(k)||!await product(k)||(action==='planformedit'&&!old))return edit(i,'Aplicação ou plano inválido.');const name=i.fields.getTextInputValue('name').trim(),price=parsePrice(i.fields.getTextInputValue('price')),days=parseDays(i.fields.getTextInputValue('days'));if(!name||price===null||days===null)return edit(i,'Dados inválidos. Preço em reais (0,90 ou 0.90) e validade de 1 a 3650 dias.');const existing=await plans(k);if(existing.some(x=>x.days===days&&x.id!==old?.id))return edit(i,'Já existe um plano com essa duração. Edite o plano existente.');if(!old&&existing.length>=25)return edit(i,'Limite de 25 planos por aplicação.');const data={name,price_cents:price,days};if(old)await result(db.from('frio_product_plans').update(data).eq('id',old.id));else await result(db.from('frio_product_plans').insert({product:k,...data}));await audit(db,old?'PLAN_UPDATED':'PLAN_CREATED',{actor_id:i.user.id,product:k,detail:{before:old,after:data}});await refreshStore(k);return edit(i,await productConfigPanel(k));}
 if(action==='planadmin'&&i.isStringSelectMenu()){await defer(i);const p=await planById(i.values[0]);return edit(i,p?planAdmin(p):'Plano não encontrado.');}
 if(action==='plantoggle'&&i.isButton()){await defer(i);const p=await planById(id);if(!p)return edit(i,'Plano não encontrado.');await result(db.from('frio_product_plans').update({enabled:!p.enabled}).eq('id',id));await audit(db,'PLAN_AVAILABILITY',{actor_id:i.user.id,product:p.product,detail:{plan_id:id,enabled:!p.enabled}});await refreshStore(p.product);return edit(i,await productConfigPanel(p.product));}
 if(action==='plandelete'&&i.isButton()&&uuid(id))return reply(i,{embeds:[emb('Excluir plano','Novas compras serão bloqueadas. Pedidos e licenças existentes não serão alterados.')],components:[row(b('eco:plandeleteconfirm:'+id,'Confirmar exclusão',ButtonStyle.Danger),b('eco:catalog','Cancelar'))]});
 if(action==='plandeleteconfirm'&&i.isButton()){await defer(i);const p=await planById(id);if(!p)return edit(i,'Plano não encontrado.');await result(db.from('frio_product_plans').delete().eq('id',id));await audit(db,'PLAN_DELETED',{actor_id:i.user.id,product:p.product,detail:p});await refreshStore(p.product);return edit(i,await productConfigPanel(p.product));}
 if(action==='storepublish')return reply(i,{embeds:[emb('Publicar vitrine','Escolha a aplicação.')],components:[selectRow('eco:publishpick','Aplicação',[['Frio Security','security','Vitrine de segurança'],['Frio Tickets','tickets','Vitrine de atendimento']]),back()]});
 if(action==='publishpick'&&i.isStringSelectMenu()&&validProduct(i.values[0]))return reply(i,channelPicker('store',i.values[0]));
 if(action==='publishproduct'&&i.isButton()&&validProduct(id))return reply(i,channelPicker('store',id));
 if(action==='storechannel'&&i.isChannelSelectMenu()&&validProduct(id)){await defer(i);return publishStorefront(i,await i.guild?.channels.fetch(i.values[0]).catch(()=>null),'store',id);}
 if(action==='clientspublish')return reply(i,channelPicker('clients'));
 if(action==='clientschannel'&&i.isChannelSelectMenu()){await defer(i);return publishStorefront(i,await i.guild?.channels.fetch(i.values[0]).catch(()=>null),'clients');}
 if(action==='planselect'&&i.isStringSelectMenu()&&validProduct(id))return productPreview(i,id,i.values[0]);
 if(action==='storeselect'||action==='storepublishform')return reply(i,{content:'Esta vitrine antiga foi substituída. Use a nova vitrine da aplicação.'});
 if(action==='storebuy'&&i.isButton()){const [, ,planId,price,days]=i.customId.split(':');if(!uuid(planId)||!/^\d+$/.test(price||'')||!/^\d+$/.test(days||''))return reply(i,{content:'Selecione um plano na nova vitrine.'});return createOrder(i,planId,price,days);}
 if(action==='storeform'&&i.isModalSubmit())return reply(i,{content:'Esta compra foi atualizada. Abra a vitrine novamente.'});
 if(action==='cartpix'&&i.isButton()&&uuid(id)&&prod){
  if(i.channel?.type!==ChannelType.PrivateThread||i.channel.ownerId!==client.user?.id)return reply(i,{content:'Abra o tópico privado do carrinho para pagar.'});
  return i.showModal(new ModalBuilder().setCustomId(`eco:cartpixform:${id}`).setTitle('Pix • e-mail de cobrança').addComponents(field('value','E-mail de cobrança','Seu e-mail para a cobrança',254)));
 }
 if(action==='cartpixform'&&i.isModalSubmit()){
  await defer(i);
  return cartAction(i,action,id);
 }
 if(action==='cartdestination'&&i.isButton()&&uuid(id)){
  return i.showModal(modal(`eco:cartbind:${id}`,'Servidor de destino','value','ID ou convite do servidor'));
 }
 if(action==='cartbind'&&i.isModalSubmit()){
  await defer(i);
  const order=await readOrder(id);
  if(!order||order.deleted_at||order.buyer_id!==i.user.id||order.guild_id||!['paid','test_paid'].includes(order.status))return edit(i,'O servidor só pode ser informado pelo comprador após a aprovação.');
  let gid;
  try{gid=await guildId(i.fields.getTextInputValue('value'));}catch(e){return edit(i,e.message);}
  const bound=await result(db.rpc('frio_bind_paid_order',{p_order:id,p_buyer:i.user.id,p_guild:gid}));
  if(bound==='installation_conflict')return edit(i,'Este servidor já tem uma licença deste bot. Escolha outro servidor.');
  if(bound!=='bound')return edit(i,'O pedido mudou. Abra Meus pedidos para consultar.');
  const fresh=await readOrder(id);
  if(!fresh||!['paid','test_paid'].includes(fresh.status))return edit(i,'O pedido mudou. Consulte Meus pedidos.');
  if(fresh.status==='paid')await notifyPaid(id);
  else await carts.sync(fresh);
  return edit(i,fresh.status==='paid'?'Servidor vinculado. Use Gerenciar meu bot para instalar a aplicação.':'Servidor vinculado à compra de demonstração.');
 }
 if(action==='storemanage'&&i.isButton()){await defer(i);await audit(db,'CUSTOMER_HUB_OPENED',{actor_id:i.user.id,owner_id:i.user.id});return edit(i,await listLicenses(i,i.user.id));}
 if(action==='clientorders'&&i.isButton()){await defer(i);await audit(db,'CUSTOMER_ORDERS_VIEW',{actor_id:i.user.id,owner_id:i.user.id});return edit(i,await listOrders(i.user.id));}
 if(action==='licensepage'&&i.isButton()){await defer(i);const uid=id,page=String(i.customId).split(':')[3];if(!snow(uid))return edit(i,'ID inválido.');return edit(i,await listLicenses(i,uid,page));}
 if(action==='orderpage'&&i.isButton()){await defer(i);return edit(i,await listOrders(i.user.id,id));}
 if(action==='licensepick'&&i.isStringSelectMenu()){id=i.values[0];action='license';}
 if(action==='orderpick'&&i.isStringSelectMenu()){id=i.values[0];action='check';}
 if(action==='devorderpick'&&i.isStringSelectMenu())id=i.values[0];
 if(action==='devordersearch'&&i.isButton())return i.showModal(modal('eco:devorderform','Buscar pedido','value','ID completo do pedido'));
 if(action==='storehelp'&&i.isButton())return reply(i,{content:'**Como funciona**\nEscolha o bot na vitrine e confira o preço. Seu pedido abre um tópico privado na vitrine. No carrinho, use Finalizar compra e gere o QR Code Pix no carrinho. Depois da confirmação, informe o servidor de destino para receber a autorização. Você pode comprar Frio Tickets e Frio Security para o mesmo servidor (uma licença por aplicação). No canal da área de clientes, use Gerenciar meu bot ou Meus pedidos. As respostas são privadas.'});

 if((i.isButton()||i.isStringSelectMenu())&&['customer','server','cleanup'].includes(action)){const fields={customer:['customerform','Buscar cliente','Discord ID'],server:['serverform','Buscar servidor','Guild ID'],cleanup:['cleanupform','Limpar avisos antigos','Discord ID do cliente']};const a=fields[action];return i.showModal(modal('eco:'+a[0],a[1],'value',a[2]));}
 if(i.isButton()&&['guild','owner'].includes(action)){if(!uuid(id))return reply(i,{content:'Licença inválida.'});return i.showModal(modal(`eco:${action}form:${id}`,action==='guild'?'Transferir servidor':'Solicitar transferência de dono','value',action==='guild'?'ID ou convite do novo servidor':'ID do novo proprietário'));}
 await defer(i);
 if(action==='paycfg')return edit(i,await paymentPanel());
 if(action==='payoff'){await result(db.from('frio_payment_config').update({enabled:false,updated_at:now()}).eq('id',1));await audit(db,'PAYMENT_DISABLED',{actor_id:i.user.id});return edit(i,await paymentPanel());}
 if(action==='paytest'){
  const [me,cfg,methods]=await Promise.all([
   mp('/users/me'),payConfig(),mp('/v1/payment_methods').catch(()=>null),
  ]);
  let pixStatus='Consulta indisponível.';
  if(Array.isArray(methods)){
   const method=methods.find(item=>item?.id==='pix'&&item.payment_type_id==='bank_transfer');
   if(!method)pixStatus='Não listado para esta conta.';
   else if(method.status==='active')pixStatus='Listado como ativo.';
   else if(['deactive','temporally_deactive'].includes(method.status))pixStatus='Listado como inativo.';
   else pixStatus='Listado com situação indefinida.';
  }
  const collector=cfg?.collector_id?(String(me.id)===cfg.collector_id?'Conta corresponde à configuração.':'Conta diferente da configuração; reconecte antes de comprar.'):'Use Conectar automaticamente para ativar.';
  return edit(i,{embeds:[emb('Mercado Pago | Conexão autenticada',`**Conta identificada:** \`${String(me.id)}\`\n${collector}\n**Diagnóstico:** ${paymentStatus(paymentEnv,cfg)}\n**Pix nos meios de pagamento:** ${pixStatus}\nTeste de consulta. A aprovação de cobranças é avaliada pelo Mercado Pago.`)],components:[row(b('eco:payconnect','Conectar automaticamente',ButtonStyle.Success)),back()]});
 }
 if(['payconnect','collector','collectorform'].includes(action)){const me=await mp('/users/me');const value=String(me.id||'');if(!/^\d+$/.test(value))return edit(i,'A API não retornou um identificador de conta válido.');const old=await payConfig();await result(db.from('frio_payment_config').upsert({id:1,collector_id:value,enabled:true,updated_at:now()}));await audit(db,'PAYMENT_CONFIGURED',{actor_id:i.user.id,detail:{collector_id:value,previous_collector:old?.collector_id||null,mode:prod?'production':demoMode?'test':'disabled',confirmation:'polling'}});return edit(i,await paymentPanel());}
 if(action==='customerform'){const uid=i.fields.getTextInputValue('value').trim();if(!snow(uid))return edit(i,'ID inválido.');await audit(db,'DEV_CUSTOMER_VIEW',{actor_id:i.user.id,owner_id:uid});return edit(i,await listLicenses(i,uid));}
 if(action==='serverform'){
  const gid=i.fields.getTextInputValue('value').trim();
  if(!snow(gid))return edit(i,'ID inválido.');
  const ls=await result(db.from('frio_licenses').select('*').eq('guild_id',gid).is('deleted_at',null).order('created_at',{ascending:false}).limit(5));
  await audit(db,'DEV_INSTALLATION_VIEW',{actor_id:i.user.id,guild_id:gid});
  return edit(i,{embeds:[emb('Instalações do servidor',ls.map(l=>`${label(l.product)} • ${l.state} • dono ${l.owner_id}`).join('\n')||'Nenhuma instalação.')],
   components:ls.map(l=>row(b(`eco:license:${l.id}`,label(l.product)),b(`eco:devinstallationdelete:${l.id}`,'Excluir instalação',ButtonStyle.Danger)))});
 }
 if(action==='devinstallationdelete'&&i.isButton()){
  const l=await license(id);
  if(!l)return edit(i,'Instalação indisponível.');
  return edit(i,{embeds:[emb('Excluir instalação',`Servidor \`${l.guild_id}\` • ${label(l.product)}. A exclusão revoga a licença e libera a vaga deste bot no servidor.`)],
   components:[row(b(`eco:devinstallationconfirm:${id}`,'Confirmar exclusão',ButtonStyle.Danger),b('eco:server','Voltar'))]});
 }
 if(action==='devinstallationconfirm'&&i.isButton()&&uuid(id)){
  const l=await license(id);
  if(!l)return edit(i,'Instalação indisponível.');
  const removed=await result(db.rpc('frio_delete_installation',{p_license:id,p_actor:i.user.id}));
  if(!removed)return edit(i,'Instalação já excluída.');
  const o=await readOrder(l.order_id);
  if(o)await carts.sync(o);
  return edit(i,'Instalação excluída e licença revogada.');
 }
 if(action==='orders'){
  const os=await result(db.from('frio_orders').select('id,product,status,price_cents,buyer_id').is('deleted_at',null).order('created_at',{ascending:false}).limit(15));
  await audit(db,'DEV_ORDERS_VIEW',{actor_id:i.user.id});
  const components=os.length?[selectRow('eco:devorderpick','Selecionar pedido',os.map(o=>[`${label(o.product)} • ${o.id.slice(0,8)}`,o.id,`${money(o.price_cents)} • ${o.status}`]))]:[];
  components.push(row(b('eco:devordersearch','Buscar pelo ID'),b('eco:home','Voltar')));
  return edit(i,{embeds:[emb('Vendas recentes',os.map(o=>`${label(o.product)} • ${money(o.price_cents)} • ${o.status}\n\`${o.id}\``).join('\n\n')||'Nenhuma venda.')],components});
 }
 if(action==='devorderpick'||(action==='devorderform'&&i.isModalSubmit())){
  const o=await readOrder(action==='devorderform'?i.fields.getTextInputValue('value').trim():id);
  if(!o||o.deleted_at)return edit(i,'Pedido indisponível.');
  const events=await result(db.from('frio_audit').select('action,detail').eq('order_id',o.id)
   .in('action',['CHECKOUT_SETUP_FAILED','PIX_CREATION_REJECTED','PIX_CREATION_UNCERTAIN','PIX_PROCESS_UNCONFIRMED','PIX_CLOSED','PIX_CREATED']).order('id',{ascending:false}).limit(5));
  const diagnostic=events.length?events.map(formatPaymentDiagnostic).join('\n'):formatPaymentDiagnostic(null);
  return edit(i,{embeds:[emb('Detalhes do pedido',`Pedido \`${o.id}\` • ${label(o.product)} • ${money(o.price_cents)} • ${o.status}\n\n**Histórico recente do Pix**\n${diagnostic}\n\nA exclusão retira o pedido das listas e preserva a conciliação.`)],
   components:[row(b(`eco:devorderdelete:${o.id}`,'Confirmar exclusão',ButtonStyle.Danger),b('eco:orders','Voltar'))]});
 }
 if(action==='devorderdelete'&&i.isButton()&&uuid(id)){
  const outcome=await result(db.rpc('frio_delete_store_order',{p_order:id,p_actor:i.user.id}));
  if(outcome==='awaiting_resolution')return edit(i,'Este pedido ainda tem uma cobrança aberta ou aguarda o servidor de destino.');
  if(outcome!=='deleted')return edit(i,'Pedido indisponível.');
  const o=await readOrder(id);
  if(o)await carts.sync(o);
  return edit(i,'Pedido excluído das listas.');
 }
 if(action==='cleanupform'){const uid=i.fields.getTextInputValue('value').trim();if(!snow(uid))return edit(i,'ID inválido.');const records=await result(db.from('frio_dm').select('*').eq('recipient_id',uid).eq('protected',false).is('deleted_at',null).limit(50));let ok=0;for(const r of records){try{const ch=await client.channels.fetch(r.channel_id);if(!ch?.isDMBased())continue;const m=await ch.messages.fetch(r.message_id);if(m.author.id!==client.user.id)continue;await m.delete();await result(db.from('frio_dm').update({deleted_at:now()}).eq('message_id',r.message_id));ok++;}catch{}}await audit(db,'DEV_DM_CLEANUP',{actor_id:i.user.id,owner_id:uid,detail:{deleted:ok,attempted:records.length}});return edit(i,`Avisos removidos: ${ok}/${records.length}. Recibos e backups de licença preservados.`);}
 if(['cartfinish','cartserver','cartback','cartcancel','cartpix','carttestapprove'].includes(action))return cartAction(i,action,id);
 if(action==='check'){const o=uuid(id)?await result(db.from('frio_orders').select('*').eq('id',id).maybeSingle()):null;if(!o||o.deleted_at||(!dev&&o.buyer_id!==i.user.id))return edit(i,'Sem acesso.');if(['checkout','pending'].includes(o.status)&&!isDemo(o)&&(o.checkout_url||pix.direct(o)||ordersPix.owns(o))&&TOKEN&&prod){try{await searchOrderPayments(o);}catch(e){console.warn('[PIX_CHECK]',e.httpStatus||'query_failed');return edit(i,'Mercado Pago indisponível para consulta agora. Tente novamente em instantes.');}}const fresh=await result(db.from('frio_orders').select('*').eq('id',id).single());if(['paid','test_paid'].includes(fresh.status)&&!fresh.guild_id){const cart=await carts.lookup(fresh);if(inCart(i,fresh,cart))return finishCartReply(i,fresh,cart,await carts.sync(fresh,cart));return edit(i,i.user.id===fresh.buyer_id?orderView(fresh):cartView(fresh,cart));}if(fresh.status==='paid'){const paidCart=await carts.lookup(fresh);const synced=await carts.sync(fresh,paidCart);if(inCart(i,fresh,paidCart))return finishCartReply(i,fresh,paidCart,synced);const l=await result(db.from('frio_licenses').select('*').eq('order_id',id).is('deleted_at',null).maybeSingle());if(!l)return edit(i,'Pagamento aprovado. A instalação não está disponível.');if(!dev&&l.owner_id!==i.user.id)return edit(i,'Pagamento aprovado. A licença foi transferida para outra conta.');return edit(i,await generate(l));}const cart=await carts.lookup(fresh);if(fresh.status!=='test_paid'){const synced=await carts.sync(fresh,cart);return finishCartReply(i,fresh,cart,synced);}return edit(i,cartView(fresh,cart));}
 const l=await license(id);if(!l||(!dev&&l.owner_id!==i.user.id&&action!=='accept'))return edit(i,'Sem acesso a esta licença.');if(action==='accept'){if(l.transfer_to!==i.user.id||Date.parse(l.transfer_until)<Date.now())return edit(i,'Transferência inválida/expirada.');if(l.state==='revoked')return edit(i,'Licença revogada.');const fresh=await change(i,l,{owner_id:i.user.id,state:'pending',transfer_to:null,transfer_until:null},'OWNER_TRANSFERRED');await dm(i.user.id,await generate(fresh),'license_backup');return edit(i,await manage(fresh));}
 if(action==='license')return edit(i,await manage(l));if(action==='history'){const logs=await result(db.from('frio_audit').select('*').eq('license_id',l.id).order('created_at',{ascending:false}).limit(500));await auditFor('LICENSE_HISTORY_VIEW',i.user.id,l);return edit(i,{files:[report(logs,'Frio • Histórico da licença')]});}if(action==='backup'){await dm(l.owner_id,await generate(l),'license_backup');return edit(i,'Envio solicitado. Consulte sua DM; se estiver fechada, use o painel.');}
 if(l.state==='revoked'||Date.parse(l.expires_at)<=Date.now())return edit(i,'Licença revogada ou expirada.');if(action==='pause')return edit(i,await manage(await change(i,l,{state:'paused'},'LICENSE_PAUSED')));if(action==='resume')return edit(i,await manage(await change(i,l,{state:'pending'},'LICENSE_RESUME_REQUEST')));if(action==='reload')return edit(i,await manage(await change(i,l,{},'LICENSE_RELOAD')));
 if(action==='guildform'){const gid=await guildId(i.fields.getTextInputValue('value'));const fresh=await change(i,l,{guild_id:gid,state:'pending',heartbeat_at:null},'GUILD_TRANSFERRED');await dm(fresh.owner_id,await generate(fresh),'license_backup');return edit(i,await generate(fresh));}
 if(action==='ownerform'){const uid=i.fields.getTextInputValue('value').trim();if(!snow(uid)||uid===l.owner_id)return edit(i,'ID inválido.');const fresh=await change(i,l,{transfer_to:uid,transfer_until:new Date(Date.now()+3600000).toISOString()},'OWNER_TRANSFER_REQUEST');const ok=await dm(uid,{embeds:[emb('Transferência de licença',`Você recebeu uma solicitação de transferência do ${label(l.product)} para sua conta. Aceite somente se reconhecer a solicitação. É necessário ter permissão de gerenciar o servidor vinculado.`)],components:[row(b(`eco:accept:${fresh.id}`,'Aceitar transferência',ButtonStyle.Success))]},'transfer_request',false);return edit(i,ok?'Solicitação enviada. O destinatário precisa aceitar.':'DM não entregue. A transferência não foi concluída.');}
 return edit(i,'Ação não disponível.');}

const publicCommands=commands;
const names=new Set(publicCommands.map(c=>c.name));
function matches(i){return (i.isChatInputCommand()&&names.has(i.commandName)&&!i.newCommandName)||String(i.customId||'').startsWith('eco:');}
async function handle(i){if(!configured){return reply(i,{content:'Integração comercial ainda não configurada. O Manager legado continua disponível.'});}return handler(i);}
function start(){console.info('[MP_CONFIG]',JSON.stringify({mode:paymentEnv.mode,reason:paymentEnv.reason,tokenPresent:paymentEnv.tokenPresent}));if(!configured)return;setInterval(reconcile,POLL_INTERVAL).unref();void reconcile();let sweeping=false;setInterval(async()=>{if(sweeping||!client.isReady())return;sweeping=true;try{await shopSettings.sweep();}finally{sweeping=false;}},120000).unref();}
return {commands:publicCommands,matches,handle,start};
}
module.exports={createCommerce};
