'use strict';
// Normalize accidental surrounding quotes and whitespace; do not infer mode from credentials.
function paymentEnvironment(env=process.env){
 const raw=String(env.MP_MODE??'').trim();
 const value=raw.replace(/^(['"])([\s\S]*)\1$/,'$2').trim().toLowerCase();
 const mode=['test','production'].includes(value)?value:'disabled';
 return {mode,reason:mode!=='disabled'?'configured':raw?'invalid':'missing',tokenPresent:Boolean(String(env.FRIO_MP_ACCESS_TOKEN||'').trim())};
}
function paymentStatus(environment,cfg){
 if(environment.mode==='disabled')return environment.reason==='missing'?'MP_MODE não foi recebido pelo processo.':'MP_MODE recebeu um valor inválido.';
 if(environment.mode==='test')return 'Ambiente de demonstração (sem cobrança ou licença real).';
 if(!environment.tokenPresent)return 'Credencial de pagamento ausente.';
 if(!cfg?.enabled)return 'Integração desativada no Supabase.';
 if(!/^\d+$/.test(String(cfg.collector_id||'')))return 'Conta recebedora não identificada.';
 return 'Configuração local disponível; emissão sujeita à validação do provedor.';
}
module.exports={paymentEnvironment,paymentStatus};
