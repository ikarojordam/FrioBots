# Frio Manager 7.0.0-beta.6 — Vitrine, pagamentos e área de clientes

## Checkout Pix e servidor após pagamento

- No Supabase comercial, aplique as migrações anteriores e depois `payment-reversal-migration.sql` e `post-payment-migration.sql`, nessa ordem. As duas estão incluídas no pacote. Se a primeira já foi aplicada, execute apenas a segunda.
- Em produção, o botão **Pagar com Pix** abre o Checkout Pro do Mercado Pago. O Discord não pede e-mail. O Mercado Pago controla os dados necessários para concluir a compra no checkout. Configure `FRIO_MP_ACCESS_TOKEN` como segredo na hospedagem e conecte a conta por **/loja_config → Mercado Pago**. [Referência do Checkout Pro](https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-pro-preferences/overview)
- Depois que o provedor aprova o pagamento, **Informar servidor** aparece no carrinho, na DM e em **Meus pedidos**. O comprador informa o ID ou um convite do destino. A licença passa a valer quando o servidor é vinculado. Pedidos antigos já vinculados continuam disponíveis.
- Use `MP_MODE=test` para simular a aprovação e o vínculo de servidor. A demonstração não gera cobrança nem licença. Se a emissão de produção ficar em análise, use **Consultar pedido** para recuperar o checkout pelo pedido original.
- Em **DEV → Ecossistema → Vendas**, selecione ou busque um pedido pelo ID e confirme a exclusão. O pedido sai das listas e fica registrado para auditoria e conciliação. Pedidos com cobrança aberta ou pagamento sem destino aguardam resolução antes de poderem ser excluídos.
- Em **DEV → Ecossistema → Instalações**, busque pelo ID do servidor e selecione **Excluir instalação** na aplicação desejada. A confirmação revoga a licença dessa instalação e remove a entrada dos painéis.

## Instalação e contexto do projeto

- Este projeto parte do Manager 6.9.7 original. Mantém o banco operacional e o fluxo de verificação; não apague `verifications` ou `verification_panels`.
- Música removida; conexão silenciosa em call preservada. O painel `/dev` antigo agora possui o botão Ecossistema; `/loja_config` é a rota comercial; compras e gerenciamento são feitos pelos painéis. `/info ajuda` permanece legado.
- Execute `ecosystem.sql` uma vez no Supabase compartilhado. Se o banco comercial for separado, configure ambas as variáveis FRIO_SHARED_* nos três bots. Caso contrário, use as credenciais originais.
- Use as variáveis originais e as novas do `.env.example`. Não exponha tokens. `FRIO_MP_ACCESS_TOKEN` é exclusivo para as licenças. Sem as variáveis de integração, o Manager original inicia normalmente e as ações comerciais ficam indisponíveis.
- Pagamento real exige homologação, conta elegível e credenciais autorizadas do responsável. O modo padrão é teste. Não utilize dados de produção sem backup.
- O endpoint comercial opcional é `/webhooks/frio-mercadopago`; o health original continua intacto e `/health/commerce` é adicional.
- A integração é beta; validação local não equivale a teste na Discloud/Discord/Supabase.

## Módulos preservados

Base original de verificação OAuth2, painéis, moderação, tickets, loja comum, utilidades, comandos prefixados, backups, sorteios comuns e presença silenciosa em call. Os módulos legados de apostas com dinheiro e roleta ficam indisponíveis nesta distribuição; seus registros não são apagados. O código legado compartilhado não foi reescrito integralmente.

## Comandos comerciais

`/dev` → Ecossistema: clientes, instalações, vendas, auditoria, pagamentos, limpeza de avisos do bot e sistema. A vitrine abre a compra, a área de clientes abre as licenças do usuário e `/loja_config` configura o catálogo e a integração de pagamento. As credenciais de produção exigem operador autorizado; teste em sandbox.

## Teste e migração

Mantenha seu banco operacional, rode o SQL comercial em um projeto separado, configure as variáveis do exemplo nos ambientes correspondentes e valide em servidor de teste. O modo de teste não ativa licenças de produção. O banco comercial não importa automaticamente instalações antigas. As mensagens de recibo e backup são preservadas na limpeza de DM.


## Hotfix Beta.3 — credenciais compartilhadas
Se o Supabase é o mesmo nos três bots, use SUPABASE_URL e a chave de servidor existente (SUPABASE_SERVICE_ROLE_KEY ou SUPABASE_KEY conforme o projeto). As duas variáveis FRIO_SHARED_* são opcionais e devem estar ambas vazias ou ambas preenchidas. A chave deve ter acesso service_role; não use anon. O SQL e as regras de licença não foram alterados.


## Beta.4 — Vitrine e escopo do Manager
- DEV: `/loja_config vitrine canal:#canal` ou `/dev > Ecossistema > Publicar vitrine`. A mensagem é Components V2 e continua funcional após reiniciar.
- Cliente: escolher produto na vitrine, conferir preço, Comprar, informar ID/convite do servidor e seguir o checkout existente. Meus bots e Como funciona ficam no mesmo painel; respostas da compra são privadas. Não há mais `/comprar` ou `/meubot` públicos.
- A publicação cria uma nova mensagem; para substituir uma vitrine anterior, remova a mensagem antiga manualmente. Refaça a publicação quando mudar o catálogo. O checkout confere os valores atuais.
- Tickets, streamer e loja genérica legados não são registrados nem atendidos nos painéis principais; antigos workers de tickets e loja estão desligados. Código legado e tabelas foram preservados, não há migração destrutiva. Módulos de apostas monetárias continuam desativados.
- Sem novo SQL: usa o ecosystem.sql da Beta.3. Tickets e Security não precisam ser atualizados nesta etapa.
- Checkout real depende de configuração autorizada e homologação; os testes locais não comprovam pagamento real.

## Beta.5 — Central comercial Components V2
- `/loja_config` abre diretamente a central privada DEV, com menus de Produtos, Mercado Pago e Publicar vitrine. Não há necessidade de argumentos slash.
- Produtos: escolha Security ou Tickets, edite Application ID, preço em centavos e validade; ative o produto explicitamente após configurar. Publique a vitrine após alterar o catálogo. Os preços são validados novamente no checkout.
- `/dev > Ecossistema`: menu de clientes, instalações, vendas, auditoria, limpeza de avisos, diagnóstico e loja. As telas comerciais, compra e recibos usam Components V2; painéis administrativos legados continuam no formato original.
- Na Beta.6, as instruções de pagamento da Beta.5 foram substituídas pelas abaixo.
- SQL compartilhado inalterado. Não há necessidade de atualizar Tickets/Security nesta etapa. Os painéis legados e fluxos desativados da Beta.4 não foram recriados.

## Beta.6 — Uma credencial de pagamento e área de clientes
- A única credencial Mercado Pago necessária é `FRIO_MP_ACCESS_TOKEN`, configurada como segredo na hospedagem. O responsável autorizado pela conta deve homologar a integração com credenciais de teste. `MP_MODE=test` é o padrão; `MP_MODE` é uma seleção de ambiente, não outra credencial. O prefixo APP_USR não prova o ambiente da credencial. O ambiente de teste não libera licenças reais.
- `/loja_config > Mercado Pago > Conectar automaticamente`: identifica a conta pela API e salva apenas o Collector ID e o estado da configuração. Testar conexão consulta a conta; não realiza uma cobrança. Não insira segredos em formulários Discord. Desativar bloqueia novas compras, mas não cancela os pedidos pendentes.
- A confirmação por consulta à API roda a cada 60 segundos quando o bot está pronto, em produção, por lotes limitados, e também pode ser solicitada pelo comprador no painel. O webhook assinado permanece opcional. Para ele, são necessárias a URL HTTPS pública e a assinatura secreta; não são necessárias para a consulta periódica. A confirmação valida o pagamento diretamente, incluindo referência, recebedor, valor, moeda e modo. Não confie em prints de comprovante. Lotes maiores e limites de API podem atrasar a confirmação.
- Em `/loja_config > Publicar vitrine`, selecione o canal da loja. Em `/loja_config > Publicar área de clientes`, selecione o canal de clientes. Os painéis são separados e as respostas de gerenciamento são privadas. Uma nova publicação não apaga a anterior.
- O painel da área de clientes tem Gerenciar meu bot e Meus pedidos; listas paginadas de 20 itens e seletor de licença. Cada comprador acessa somente suas licenças e pedidos. DEV mantém consulta administrativa e auditoria. O cliente pode recuperar a autorização e o histórico pelo painel mesmo com DM fechada.
- Não há novo SQL para quem já instalou ecosystem.sql. Não foi realizado checkout real nem teste de hospedagem. A versão usa a API Checkout Pro de preferências existente, sem migrar para Orders. Módulos monetários de apostas permanecem desativados.

## Catálogo multi-planos — Manager Beta.7 / produtos Beta.4
- Execute `catalog-migration.sql` **uma única vez** no Supabase compartilhado, depois de `ecosystem.sql`. Migração aditiva: mantém pedidos, licenças, verificação e dados anteriores. Importa o preço/duração antigos para um plano por aplicação.
- Atualize e inicie Tickets e Security: registram automaticamente o ID da própria aplicação a partir do cliente autenticado. A integração não exige nova variável. Caso a identidade já registrada pertença a outro bot, a aplicação registra um aviso e não substitui o registro silenciosamente.
- No Manager: `/loja_config > Aplicações e planos > Frio Security/Frio Tickets`. Ao abrir, sincroniza o cadastro com a identidade registrada. Crie planos com preço em reais (0.90 ou 0,90) e duração de 1 a 3650 dias. Até 25 durações distintas por produto; nenhum preço novo é inventado. Ative os planos e a aplicação. A validade continua sendo calculada a partir da confirmação do pagamento.
- Personalize título, descrição, cor HEX e banner HTTPS, escolha o canal e publique a vitrine individual. Re-publicação no mesmo canal atualiza a mensagem rastreada; ao mudar de canal, tenta remover a publicação anterior do próprio bot. Alterações atualizam a vitrine quando a mensagem ainda está acessível; publique novamente se necessário. Remova manualmente vitrines antigas da Beta.6.
- A área de clientes independente e as regras de pagamento continuam. O checkout usa o preço/duração do plano selecionado, verifica novamente os valores antes de criar o pedido e preserva o histórico dos pedidos existentes. Plano excluído não revoga licenças já compradas. A ativação de cada licença continua sujeita à validação existente.
- Pagamentos de teste não liberam licenças reais. Homologação com Discord/Supabase e pagamento continua necessária.

## Beta.8 — Carrinho privado em etapas
- Instale `cart-migration.sql` uma única vez, **depois** de `ecosystem.sql` e `catalog-migration.sql`. A mudança permite criar um rascunho sem servidor vinculado e bloqueia cobranças em pedidos sem servidor. Não remove dados, licenças, verificações, pedidos nem configurações existentes. Security e Tickets Beta.4 não precisam ser atualizados.
- Publique a vitrine de cada produto em um canal de texto comum. O Manager precisa Ver canal, Enviar mensagens, Criar tópicos privados, Enviar mensagens em tópicos, Ler histórico e Anexar arquivos. Os compradores precisam conseguir acessar o canal pai. O carrinho é privado, com entrada do comprador e não convidável; administradores com permissão de gerenciar tópicos podem ter acesso conforme o Discord.
- Selecione o plano, aperte Comprar, abra o tópico pelo botão Ir para o carrinho. Nenhuma cobrança é criada ao abrir. Finalizar compra solicita o ID/convite do servidor dentro do fluxo do carrinho e então exibe a forma de pagamento. Cancelar antes da cobrança arquiva o carrinho. O painel é atualizado no tópico e a abertura é notificada por DM quando possível.
- `MP_MODE=test` (padrão): Pagar com Pix mostra um QR e código de demonstração explicitamente não pagáveis. Simular aprovação conclui o fluxo visual, registra `test_paid`, envia um aviso de teste e não gera nenhuma licença nem pagamento. Não é uma homologação da API financeira. Não precisa de credencial de pagamento para simular a interface. O QR é gerado com a dependência `qrcode`; caso falhe, o código de teste continua disponível.
- O checkout oficial anterior foi preservado para uso autorizado e devidamente homologado. A versão não implementa emissão de Pix direto pelo Discord em produção; QR e copia e cola reais são fornecidos pelo checkout do provedor, se a forma Pix estiver disponível. O checkout tenta expirar após 30 minutos; o estado pendente e a aprovação continuam dependentes de confirmação da API. Não foi testada uma transação real.
- Os botões validam a propriedade do pedido. O rascunho é único por comprador/produto, e o servidor só é associado antes de iniciar pagamento. O histórico usa `frio_audit` para rastrear os IDs do tópico e painel, ações de carrinho, falhas e fechamento. Cancelamentos e testes aprovados arquivam o tópico após atualizar o painel; pagamentos efetivamente aprovados preservam a área de clientes e enviam a licença por DM antes do fechamento. A política anterior de licença ativa continua intacta.
- A validação local cobre sintaxe, testes de lógica e simulação de tópicos. Ainda é necessário testar na Discloud/Discord/Supabase, inclusive a renderização V2, QR e permissões. Os módulos monetários de apostas permanecem desativados.

## Beta.9 — Pix direto no carrinho
- Substitui a criação de preferências do Checkout Pro para **novos** pedidos pela API direta de Pix. Em produção homologada pelo responsável autorizado, o QR e o copia e cola retornados pelo provedor são exibidos no tópico privado; a transferência precisa ser autorizada no aplicativo bancário do comprador. Pedidos antigos com checkout continuam consultáveis.
- O formulário solicita o e-mail do comprador, encaminhado ao provedor sem persistir no banco comercial ou nos logs desse módulo. Não coleta CPF nem dados bancários no Discord; se a API exigir dados adicionais, a emissão poderá não ser concluída e deve ser revisada pelo responsável. Nenhum dado fictício é enviado em produção.
- Reutiliza o UUID do pedido como chave de idempotência. Em falha ambígua, consulta a API pelo pedido em vez de criar outro Pix. A aprovação valida o valor, recebedor, moeda, ambiente e vínculo com o pedido antes de conceder licença.
- Mantém o modo de demonstração não pagável como padrão. Nenhum pagamento real ou teste conectado ao Discord foi realizado. A emissão em produção precisa ser homologada por operador elegível, com credenciais autorizadas. Não há novo SQL além das migrações anteriores. Módulos monetários de apostas permanecem desativados.

## Beta.10 — diagnóstico do carrinho

Se Comprar falhar antes de criar o tópico, o bot indica a etapa e o código do erro. Confira se cart-migration.sql foi executado; guild_id deve aceitar NULL. Consulte [CART_OPEN] e [CART_THREAD] nos logs. Nenhuma alteração no fluxo de pagamento ou SQL nesta versão.

## Beta.11 — painel persistente do carrinho
- Ações bem-sucedidas no tópico privado registrado atualizam a mensagem original, eliminando a cópia efêmera após a atualização. Erros, ações fora do tópico e dados da área de clientes continuam privados. Não há publicação de cobrança no canal da vitrine.
- Pix direto validado inclui o QR, copia e cola e, quando retornado e validado, o link oficial `ticket_url` da própria cobrança. Falha de renderização da imagem não elimina o código. O ambiente de demonstração permanece não pagável por padrão; o responsável autorizado deve homologar a emissão real. Nenhuma transação real foi realizada. Não há migração adicional.

## Beta.12 — carrinho exclusivo do tópico e instalações independentes

- Na vitrine e na DM de abertura, a mensagem é apenas uma confirmação com o link do tópico privado. Os controles de pagamento e cancelamento estão restritos ao tópico e ao comprador. Mensagens antigas do Discord não são apagadas retroativamente.
- O painel original do tópico é atualizado com a cobrança e a autorização da aplicação após confirmação. O tópico pago fica disponível até o arquivamento automático do Discord; a DM de entrega e a área de clientes permanecem disponíveis.
- Um mesmo servidor pode ter uma licença de Security e outra de Tickets. As chaves únicas do SQL são por produto + servidor; não é possível instalar duas cópias da mesma aplicação Discord na mesma guild. Compras separadas continuam a ter pedidos e cobranças independentes. Não há nova migração nesta versão.
- `MP_MODE` precisa ser selecionado explicitamente pelo operador autorizado: `test` mantém uma simulação sem valor; `production` permite usar a integração real após homologação. Sem um modo válido, novas compras ficam indisponíveis. Não basta trocar o rótulo de teste: o backend verifica o ambiente real retornado pela API, o recebedor, o valor, o produto e a referência do pedido antes da entrega. A única credencial do Mercado Pago continua sendo `FRIO_MP_ACCESS_TOKEN`; nunca a publique no Discord.
- Pedidos antigos sem cobrança podem ser atualizados quando reabertos; pedidos demonstrativos pendentes podem ser encerrados mesmo após a alteração de ambiente. Erros HTTP definitivos na emissão são registrados sem dados do pagador; falhas incertas não são reenviadas automaticamente, para evitar duplicidade. Não há coleta de CPF ou credencial bancária no Discord. Se o provedor exigir dados adicionais, o operador deverá homologar um fluxo seguro e autorizado.
- A validação local não foi realizada contra o Mercado Pago, a Discloud ou o Supabase de produção. Sistemas monetários legados de apostas permanecem desativados.


## Beta.13 — Diagnóstico, logs e cargos
Execute `shop-settings-migration.sql` no mesmo banco comercial, uma única vez. A migração é aditiva. `/loja_config` inclui Logs comerciais e Cargos e menções; configure no servidor que hospeda a vitrine. O cargo administrativo é mencionado no tópico privado; a menção não concede acesso ao tópico. A equipe precisa ter acesso autorizado pelo Discord. Cargos de cliente, Premium e produto são concedidos somente após confirmação válida e sem privilégios administrativos; a limpeza periódica usa os registros de concessão e preserva cargos manuais e licenças ainda válidas. Os demais cargos são referências. Os logs de pedidos são enviados apenas à guild da loja, com IDs e sem credenciais, e-mail, QR ou conteúdo do pagamento. A auditoria no banco continua ativa.
`[MP_CONFIG]` informa modo reconhecido, motivo (configured/missing/invalid) e presença da credencial, sem imprimir o segredo. O modo continua explícito e não é deduzido do prefixo do token. O painel informa o bloqueio. Produção exige homologação pelo titular autorizado. Não foram realizados pagamentos reais.

### Beta.14 — diagnóstico de rejeição de cobrança
Mantém o fluxo e as validações da Beta.13. A linha `[PIX_CREATE]` registra agora `provider_causes`, `field_hints` e `body_format` quando o provedor rejeita a solicitação. São códigos curtos e nomes fixos de campos, nunca o corpo bruto da resposta ou dados pessoais. Esta alteração é diagnóstica: não garante que uma cobrança rejeitada passará a ser aceita. Nenhuma migração SQL adicional. A homologação do pagamento é responsabilidade do operador autorizado.

### Beta.15 — Correção do contrato de emissão Pix

- Novos pedidos comerciais usam a Orders API oficial (`POST /v1/orders`) para Pix online, com valor decimal exato e chave de idempotência do pedido. A API legada exigia dados adicionais de identificação que não eram enviados. Não são inventados documentos nem solicitados CPF, senhas ou dados bancários no Discord.
- O identificador da order é persistido em `frio_orders.preference_id`; pedidos anteriores mantêm o caminho legado. Não há migração SQL adicional.
- Em caso de resposta incerta, o bot consulta o pedido existente, sem gerar outra cobrança automaticamente. A exibição do QR requer correspondência da order e do recibo pendente retornados pelo provedor. A licença só é liberada após confirmação independente da transação aprovada, em ambiente real, com valor, moeda, conta e referência correspondentes. Se a conta não tiver acesso à Orders API ou à consulta do recibo, o bot mantém o pedido em revisão e não libera a licença.
- Diagnóstico sanitizado dos formatos de erro `cause` e `errors`, sem registrar dados do pagador, credenciais ou resposta bruta. Carrinhos, logs, cargos, catálogo, verificação e licenças preservados. Módulos de apostas monetárias continuam desativados.
- Validação: 99 testes locais (incluindo fixtures sintéticas da Orders API), sem chamadas reais de cobrança. A conta responsável deve homologar a integração e cumprir os requisitos do provedor; a causa específica da rejeição HTTP 400 original não foi retornada nos registros.


## Beta.16 — estados de carrinho e diagnóstico
- HTTP 402: estado de revisão e reconciliação somente por leitura da ordem existente, sem gerar cobrança duplicada.
- Painel não chama uma cobrança de aguardando pagamento até os dados serem validados.
- Cancelamento de rascunho, demonstração ou estado terminal permitido: preserva auditoria, exclui apenas o tópico privado vinculado ao pedido. Cobrança ainda incerta/ativa exige conferência antes de encerrar.
- Logs do provedor incluem códigos/status_detail sanitizados e request ID em formato UUID, sem corpo bruto.
- Não há migração SQL nova; mantenha as migrações anteriores.
- Removida a elevação automática de cargos DEV no Discord. O proprietário da guild administra seus cargos, e a autorização interna continua separada.
- Testes locais com dados simulados; não foram feitas transações reais. O HTTP 402 pode decorrer de restrições externas que precisam ser verificadas pelo responsável autorizado pela integração.
