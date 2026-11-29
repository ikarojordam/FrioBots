'use strict';
function cartError(error,stage){
 const raw=String(error?.code||error?.message||'');
 const code=/^(?:[0-9]{5,6}|[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(raw)?raw:'unknown';
 let message='Não consegui abrir o carrinho. Informe à equipe a etapa '+stage+' e o código '+code+'. Consulte os logs do Manager.';
 if(code==='23502'&&stage==='draft')message='Banco incompatível com o carrinho: a coluna do pedido ainda exige um valor obrigatório. A equipe deve conferir cart-migration.sql da Beta.8 no Supabase (código 23502). Nenhuma cobrança foi criada.';
 else if(['42703','42P01','PGRST204','PGRST205'].includes(code))message='Estrutura do banco incompleta. A equipe deve conferir ecosystem.sql, catalog-migration.sql e cart-migration.sql no Supabase (código '+code+').';
 else if(code==='42501')message='O banco recusou o acesso. Confira a credencial de backend e as permissões das tabelas comerciais (42501).';
 else if(['50001','50013'].includes(code))message='O Discord recusou acesso ao carrinho. Confira as permissões do bot no canal da vitrine (código '+code+').';
 else if(code==='23514')message='O banco recusou os dados do pedido por uma restrição (23514). A equipe deve conferir as migrações do carrinho.';
 return {code,message};
}
module.exports={cartError};
