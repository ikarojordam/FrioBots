'use strict';
// No public fallback. Private carts contain only purchase information, not credentials.
function createCartThreads({client,ChannelType,PermissionFlagsBits,render,refresh,load,record,failure,onOpen}) {
 const pending=new Map();
 const updates=new Map();
 const required=['ViewChannel','SendMessages','CreatePrivateThreads','SendMessagesInThreads','ReadMessageHistory','AttachFiles'];
 function canCreate(parent,me){return Boolean(parent&&me&&parent.type===ChannelType.GuildText&&parent.threads&&required.every(key=>parent.permissionsFor(me)?.has(PermissionFlagsBits[key])));}
 async function lookup(order){try{return await load(order);}catch(e){console.warn('[CART_LOOKUP]',e.code||e.message);return null;}}
 async function fetchThread(cart){if(!cart?.thread_id)return null;const t=await client.channels.fetch(cart.thread_id);return t&&t.type===ChannelType.PrivateThread&&t.parentId===cart.parent_id&&t.guildId===cart.store_guild_id&&t.ownerId===client.user?.id?t:null;}
 async function fail(order,error){const reason=String(error?.code||error?.message||error||'unknown');console.warn('[CART_THREAD]',reason);await failure(order,reason).catch(()=>{});}
 async function syncInner(order,existing){
  try{
   const cart=existing||await lookup(order);
   if(!cart)return false;
   const thread=await fetchThread(cart);
   if(!thread)return false;
   if(thread.archived)await thread.setArchived(false);
   const message=await thread.messages.fetch(cart.message_id);
   if(message.author?.id!==client.user?.id)return false;
   const current=refresh?await refresh(order):order;
   if(!current)return false;
   await message.edit({...await render(current),attachments:[],allowedMentions:{parse:[]}});
   return true;
  }catch(e){await fail(order,e);return false;}
 }
 async function sync(order,existing){
  const previous=updates.get(order.id);
  const task=(previous||Promise.resolve()).then(()=>syncInner(order,existing));
  updates.set(order.id,task);
  try{return await task;}finally{if(updates.get(order.id)===task)updates.delete(order.id);}
 }
 async function openInner(order,parent,me,storeGuildId){let thread;try{
  const previous=await load(order); // On database errors do not create an untracked duplicate.
  if(previous){const existing=await fetchThread(previous).catch(()=>null);if(existing){await sync(order,previous);return previous;}return null;}
  if(parent?.guildId!==storeGuildId||!canCreate(parent,me))throw Error('MISSING_PRIVATE_THREAD_PERMISSIONS');
  thread=await parent.threads.create({name:`carrinho-${String(order.id).slice(0,8)}`,type:ChannelType.PrivateThread,invitable:false,autoArchiveDuration:1440,reason:'Carrinho privado do Frio Manager'});
  await thread.members.add(order.buyer_id);
  const message=await thread.send({...await render(order),allowedMentions:{parse:[]}});
  const cart={thread_id:thread.id,parent_id:parent.id,store_guild_id:parent.guildId,message_id:message.id};
  await record(order,cart);
  if(onOpen)try{await onOpen(order,thread);}catch(e){console.warn('[CART_ADMIN_MENTION]',e.code||'failed');}
  return cart;
 }catch(e){if(thread)await thread.setArchived(true).catch(()=>{});await fail(order,e);return null;}}
 async function open(order,parent,me,storeGuildId){if(pending.has(order.id))return pending.get(order.id);const task=openInner(order,parent,me,storeGuildId);pending.set(order.id,task);try{return await task;}finally{pending.delete(order.id);}}
 async function close(order,existing){try{const cart=existing||await lookup(order);const thread=await fetchThread(cart);if(!thread)return false;if(!thread.archived)await thread.setArchived(true);return true;}catch(e){await fail(order,e);return false;}}
 async function remove(order,existing){if(!['cancelled','failed'].includes(order.status))return false;try{const cart=existing||await lookup(order);if(!cart)return false;const thread=await fetchThread(cart);if(!thread)return false;await thread.delete('Carrinho encerrado; auditoria preservada');return true;}catch(e){if(e?.code===10003)return true;await fail(order,e);return false;}}
 return {canCreate,lookup,open,sync,close,remove};
}
module.exports={createCartThreads};
