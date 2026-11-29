# Frio Manager 7.0.0-beta.2 — integração na base original

- Este projeto parte do Manager 6.9.7 original. Mantém o banco operacional e o fluxo de verificação; não apague `verifications` ou `verification_panels`.
- Música removida; conexão silenciosa em call preservada. O painel `/dev` antigo agora possui o botão Ecossistema; `/comprar`, `/meubot`, `/loja_config`, `/logs` e `/ajuda` são rotas adicionais. `/info ajuda` permanece legado.
- Execute `ecosystem.sql` uma vez no banco comercial separado; aponte os três bots para ele. Mantenha os bancos próprios de cada produto.
- Use as variáveis originais e as novas do `.env.example`. Não exponha tokens. `FRIO_MP_ACCESS_TOKEN` é exclusivo para as licenças. Sem as variáveis de integração, o Manager original inicia normalmente e as ações comerciais ficam indisponíveis.
- Pagamento real exige homologação, conta elegível e credenciais autorizadas do responsável. O modo padrão é teste. Não utilize dados de produção sem backup.
- O endpoint comercial é `/webhooks/frio-mercadopago`; o health original continua intacto e `/health/commerce` é adicional.
- A integração é beta; validação local não equivale a teste na Discloud/Discord/Supabase.

## Módulos preservados

Base original de verificação OAuth2, painéis, moderação, tickets, loja comum, utilidades, comandos prefixados, backups, sorteios comuns e presença silenciosa em call. Os módulos legados de apostas com dinheiro e roleta ficam indisponíveis nesta distribuição; seus registros não são apagados. O código legado compartilhado não foi reescrito integralmente.

## Comandos comerciais

`/dev` → Ecossistema: clientes, instalações, vendas, auditoria, pagamentos, limpeza de avisos do bot e sistema. `/meubot` é o painel do proprietário da licença, `/comprar` abre a compra e `/loja_config` configura o catálogo e a integração de pagamento. As credenciais de produção exigem operador autorizado; teste em sandbox.

## Teste e migração

Mantenha seu banco operacional, rode o SQL comercial em um projeto separado, configure as variáveis do exemplo nos ambientes correspondentes e valide em servidor de teste. O modo de teste não ativa licenças de produção. O banco comercial não importa automaticamente instalações antigas. As mensagens de recibo e backup são preservadas na limpeza de DM.
