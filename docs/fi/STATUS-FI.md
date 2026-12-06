# F&I — situação da plataforma (auditoria de 15/10/2026)

Documento de referência do módulo de financiamento de veículos (F&I). Diz o que funciona, o que foi feito nesta rodada e o que depende de terceiros (bancos, contratos, credenciais).

## 1. Arquitetura (o que já existe e foi preservado)

- **Multi-loja (BYOC):** cada loja cadastra as próprias credenciais de banco.
  - Ficam cifradas (AES-256-GCM) em `FinanceCredential` e são abertas só no momento da chamada (`gateway/resolve.ts`).
  - A plataforma nunca usa credencial de uma loja para outra.
- **Gateway único de bancos:** `src/lib/finance/fi/gateway/`.
  - O contrato é `BankProvider`, com 11 capacidades declaradas.
  - Banco sem API oficial responde "Banco ainda não integrado" e a ficha segue em modo manual.
  - Não há integração falsa nem automação de tela de banco.
- **Orquestrador** (`fi/orchestrator.ts`):
  - envio a vários bancos com chave de idempotência, trava por ficha e controle de revisão;
  - máquinas de estado da tentativa, da formalização, do gravame e do pagamento (`status-core.ts`);
  - timeout com "verificar antes de reenviar".
- **Webhook** (`/api/webhook/financing/[provider]`): assinatura HMAC ou chave por loja, deduplicação e escopo por canal.
- **Portal do cliente:** link com hash, para o cliente acompanhar, enviar documentos e completar a ficha.
- **Simulação do site:** simulação automática, com consentimento e limite por IP.
- **Financeiro:** a ficha aprovada vira recebimento na negociação, e o painel acompanha retorno, PLUS e estorno.
- **LGPD:**
  - consentimento registrado em cada envio (base legal, versão da política, IP, bancos);
  - CPF mascarado para perfis sem acesso a documentos;
  - retenção dos arquivos de documentos;
  - auditoria das ações críticas.

## 2. Conectores de banco

| Banco | Situação | Capacidades pela API |
|---|---|---|
| BV | Oficial (Parceiros F&I) | pré-análise, envio, webhook SOAP |
| PAN | Oficial (OpenAPI Veículos, Documentação v4) | pré-análise, envio, consulta de status, link de formalização |
| Santander, Itaú, Bradesco, C6, Safra, Daycoval | Sem API pública: modo manual | — |
| Agregador | Ponto de extensão (ex.: contrato com a Credere) | — |
| Banco de testes | Só fora de produção | todas, para testes |

## 3. O que foi feito nesta rodada

**Funções dos conectores que existiam mas ninguém chamava, agora ligadas ao fluxo:**
- **Pré-análise:** botão "Pré-análise" na ficha e `POST /api/financing/proposals/[id]/pre-analysis`.
  - Exige a autorização do cliente e grava o consentimento.
  - Vai para a linha do tempo e a auditoria.
  - Não cria proposta.
- **Consulta de status:**
  - botão "Atualizar situação" para propostas em análise em bancos que permitem consulta;
  - a rotina periódica passa a consultar sozinha os bancos sem webhook (PAN).
- **Formalização digital:**
  - `POST /api/financing/proposals/[id]/formalization-link` pede ao banco o link de documentos e assinatura;
  - o link aparece no painel de formalização e no portal do cliente ("Assinar o contrato");
  - a etapa passa a "Aguardando assinatura".
- **Retorno da loja por oferta:** cada oferta do banco recebe o % da regra de Configurações › Retornos (banco + prazo). Antes ficava vazio, e o ranking "melhor retorno" e o painel não tinham dado.

**Segurança e dados:**
- `/api/financing/proponents`:
  - passa pela guarda do F&I (capacidades `criarFicha`/`editarFicha` e loja ativa);
  - CPF/CNPJ, RG e renda vêm mascarados para quem não pode acessar documentos.
- **Webhook:** evento que falhou é reprocessado quando o banco reenvia. Antes era descartado como duplicado.
- **Retenção de documentos:** apagar o arquivo vencido não reabre mais a pendência de um documento já aprovado.
- **Rotina do F&I:** o segredo do cron é comparado em tempo constante.

**Testes:**
- 3 novos testes de integração em Postgres: retorno, reprocessamento do webhook, pré-análise e formalização.
- Suíte de `src/lib/finance`: 322 testes passando.

## 4. O que depende de terceiros

| Item | Depende de | Caminho |
|---|---|---|
| Santander, Itaú, Bradesco, C6, Safra, Daycoval, Omni, bancos de montadora, Porto, Mercado Pago, Creditas | Nenhum publica API de financiamento de veículo | Contrato de parceria com cada banco ou com um agregador (Credere, QI Tech, Serasa MOVA). O conector entra no gateway sem mudar telas. |
| PAN em produção | Credencial de sandbox (pedido em bancopanprd@service-now.com com aval do gerente comercial) e homologação | Validar os TODOs em `gateway/pan*.ts`: lista de status, URL de produção, versão Molicar |
| BV em produção | Credenciamento F&I e certificado mTLS da loja | Homologar com o BV |
| Assinatura eletrônica em produção (contratos da loja) | Conta da loja na ZapSign com plano de API | Conector ZapSign pronto (seção 6). Validar no sandbox antes; Clicksign, D4Sign, Autentique e DocuSign entram pelo mesmo contrato. |
| Gravame / registro de contrato | Só a instituição credora registra (Res. CONTRAN 807/2020) | O SaaS acompanha o status; não registra |
| Open Finance | Não serve para originar financiamento de veículo | Pode servir para dados de crédito com consentimento, numa etapa futura |

## 5. Pendências técnicas conhecidas

- ~~CPF e renda sem cifra~~ — **resolvido (15/10/2026).** CPF, CNPJ, RG, CPF do cônjuge e do representante, renda e data de nascimento ficam cifrados (AES-256-GCM, `FINANCE_ENCRYPTION_KEY`). Busca e deduplicação usam índice cego HMAC (`src/lib/finance/fi/pii.ts`). Roteiro de produção: `docs/fi/LGPD-ROTEIRO-PRODUCAO.md`.
- ~~Consentimento apagado com o proponente~~ — **resolvido.** A FK virou `SET NULL`; a evidência fica ligada a `subjectDocHash`.
- ~~Sem pedido do titular~~ — **resolvido para acesso e eliminação.** Exportação e anonimização ficam em `src/lib/finance/fi/lgpd.ts`, com botão na ficha do cliente (só gestores). Há anonimização automática ao fim do prazo de guarda e retenção do conteúdo bruto dos webhooks. Correção continua pela edição normal da ficha.
- **LGPD — ainda em texto puro:**
  - CPF dos sócios dentro de `socios` (JSON), renda do cônjuge e faturamento;
  - fora do F&I, cadastros de `Customer`/`Person` e leads do CRM. A anonimização do F&I não alcança esses cadastros.
  - Também não há tela para configurar `anonymizeAfterDays` e `webhookPayloadRetentionDays`; valem os padrões.
- **BV sem consulta de status.** Uma tentativa que estoura o tempo depende do webhook ou de registro manual.
- **Webhook ainda aceita o cabeçalho legado `x-webhook-secret`** com a chave da plataforma, e não checa carimbo de tempo.
- **Código legado sem uso:** `src/lib/finance/adapters/*`, `resolve-adapter.ts` e `FinanceRoutingRule`.

## 6. Assinatura eletrônica do contrato da loja (BYOC)

Cada loja usa a própria conta no provedor de assinatura. O primeiro conector é a **ZapSign**. Ela devolve o link de assinatura de cada signatário já na criação, e esse link vai direto para o portal do cliente. A Clicksign v3 só entrega esse link pelo widget incorporado, por isso ficou para depois.

- **Código:** `src/lib/finance/fi/signature/`.
  - `types.ts`: contrato `SignatureProvider` (criar envelope com documento e signatários, consultar, cancelar, testar conexão, cadastrar webhook, validar e ler o webhook).
  - `zapsign-core.ts` (montadores puros) e `zapsign.ts` (transporte).
  - `service.ts`: o fluxo da ficha.
  - `webhook.ts`: o receptor.
  - `credentials.ts`: a credencial da loja.
- **Credencial:**
  - Fica em `FinanceCredential` sem banco (`bankId` nulo, `label = "assinatura:<provedor>"`), cifrada.
  - Uma por ambiente. Fica em Configurações › F&I › Credenciais › Assinatura eletrônica, com "Testar conexão" e "Cadastrar webhook".
- **Fluxo na ficha** (formalização, depois da proposta aprovada escolhida):
  - o PDF do contrato (anexado à ficha ou enviado na hora, guardado como documento `CONTRATO`) vai para o comprador e o co-comprador;
  - o link aparece no portal (`signUrl`) e a formalização passa a "Aguardando assinatura";
  - assinado por todos, a formalização vira ASSINADA via `advancePostApproval`, que leva à negociação e ao CRM;
  - recusa ou prazo vencido levam a COM_PENDENCIA; cancelar volta para EM_ANDAMENTO.
- **Webhook:**
  - Endereço: `/api/webhook/signature/<provedor>?l=<loja>`.
  - A ZapSign não assina o corpo, então a loja cadastra o cabeçalho `x-autodrive-key` com a chave da loja, derivada de `FINANCE_WEBHOOK_SECRET`.
  - Toda situação é **confirmada no provedor** com o token da loja antes de mudar a ficha: um webhook forjado não marca contrato como assinado.
  - Eventos repetidos são deduplicados em `FinanceWebhookEvent` (`provider = "assinatura:<provedor>"`).
- **Registro:** cada passo vai para a linha do tempo (FORMALIZATION), a auditoria (`FI_ASSINATURA_*`) e o log técnico (`adapterKey = "assinatura:<provedor>"`).
- **Banco de dados:** sem migração. O estado do envelope fica em `FinanceProposal.originMeta.assinatura`.
- **Próximo provedor:**
  1. Implementar `SignatureProvider`.
  2. Registrar em `signature/registry.ts`.
  3. Pôr os campos em `signature/specs.ts` com `integrated: true`.
- **Validar no sandbox da ZapSign:**
  - criar o documento com `base64_pdf` e confirmar se `sign_url` vem em todos os signatários;
  - consultar o documento: os valores de status do documento recusado e do signatário (`new`, `link-opened`, `signed`);
  - cancelar com `/api/v1/refuse/`;
  - cadastrar o webhook e o cabeçalho pela API (o formato da resposta do cadastro de cabeçalho não está documentado);
  - ver o payload real de `doc_expired` (o exemplo oficial vem sem `event_type`).

