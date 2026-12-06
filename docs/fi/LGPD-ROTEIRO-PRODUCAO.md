# F&I — LGPD: roteiro de migração para produção

Mudança: dados pessoais do proponente cifrados em repouso, evidência de
consentimento preservada, pedidos do titular (exportar / anonimizar) e retenção
do conteúdo bruto dos webhooks.
Migration: `prisma/migrations/20261015120000_fi_lgpd_pii`.

## O que muda no banco

| Tabela | Mudança |
|---|---|
| `finance_proponents` | + `cpfHash`, `cnpjHash` (índice cego HMAC), `rendaEnc`, `dataNascimentoEnc`, `anonymizedAt`. Índices `(tenantId, cpfHash)` e `(tenantId, cnpjHash)`. Saem os índices sobre `cpf` e `cnpj` (o texto passa a ser cifrado). |
| `finance_consents` | `proponentId` vira opcional, FK `ON DELETE SET NULL` (antes `CASCADE`). + `subjectDocHash`. |
| `finance_webhook_events` | + `payloadPurgedAt`. |

A migration só **adiciona** e troca a FK. Nada é apagado. O código antigo continua
funcionando com o banco migrado. Por isso a ordem é migration primeiro, deploy depois.

## Passo a passo

1. **Conferir a chave.** `FINANCE_ENCRYPTION_KEY` precisa existir em *Production*
   na Vercel. É a mesma chave das credenciais de banco. Os dados pessoais passam
   a depender dela: **se a chave for trocada ou perdida, CPF, RG, renda e
   nascimento ficam ilegíveis.** Guarde uma cópia num cofre.
2. **Backup.** Crie um branch/snapshot na Neon antes de começar.
3. **Aplicar a migration na Neon** (com a `DATABASE_URL`/`DIRECT_URL` da produção):
   ```bash
   npx prisma migrate deploy
   ```
4. **Push na `main`** (deploy na Vercel) e confira se o build passou.
5. **Cifrar os dados antigos.** Rode com o ambiente da produção (mesma
   `DATABASE_URL` e mesma `FINANCE_ENCRYPTION_KEY`):
   ```bash
   npx tsx scripts/fi-cifrar-pii.ts            # só conta
   npx tsx scripts/fi-cifrar-pii.ts --execute  # cifra
   ```
   O script é idempotente. Se for interrompido, rode de novo. A rotina do F&I
   (`runFiJobs`) também cifra até 500 registros por execução, então o legado
   acaba cifrado mesmo sem o script. O script só acelera.
6. **Verificar** (o resultado esperado é 0):
   ```sql
   SELECT count(*) FROM finance_proponents
    WHERE (cpf  IS NOT NULL AND cpf  NOT LIKE 'enc1:%')
       OR (cnpj IS NOT NULL AND cnpj NOT LIKE 'enc1:%')
       OR (rg   IS NOT NULL AND rg   NOT LIKE 'enc1:%')
       OR renda IS NOT NULL OR "dataNascimento" IS NOT NULL
       OR (cpf IS NOT NULL AND "cpfHash" IS NULL);
   ```
7. **Teste rápido na tela.** Em Financiamento → Clientes:
   - abrir um cliente e conferir CPF e renda;
   - buscar pelo CPF completo;
   - como gestor, usar "Exportar dados" no rodapé da ficha.

## Cuidados

- **Não volte o deploy depois do passo 5.** O código anterior lê o texto cifrado
  como se fosse CPF. Se precisar voltar, corrija para a frente.
- **Busca por documento só pelo número completo** (CPF com 11 dígitos, CNPJ com
  14). A busca parcial por pedaço do CPF deixou de existir, por definição.
- **Cópias antigas ainda têm texto puro.** O histórico de PITR e os branches da
  Neon guardam texto puro até expirarem. A cópia local (Postgres 5433) também.
  Rode o script nela ou recrie a cópia.
- **Política (por loja, configuração `lgpd` do F&I):**
  - `anonymizeAfterDays`: padrão 1825 dias (5 anos) sem movimento, com todas as
    fichas encerradas. 0 desliga; o mínimo é 365.
  - `webhookPayloadRetentionDays`: padrão 90 dias; o mínimo é 7.
  - Ainda não há campo na tela para essas opções. Por enquanto valem os padrões.

## Pedidos do titular

- **Onde:** rodapé da ficha cadastral do cliente (Financiamento → Clientes), só
  para MASTER, ADM, GERENTE_GERAL e GERENTE_ADMINISTRATIVO.
- **Exportar:** gera um JSON com cadastro, fichas, envios aos bancos,
  consentimentos e documentos. Fica registrado na auditoria
  (`LGPD_EXPORTAR_TITULAR`).
- **Anonimizar:** exige todas as fichas encerradas (recusada, vencida, cancelada
  ou paga).
  - **Some:** a pessoa (nome, documentos, contatos, endereço, renda e cônjuge),
    os arquivos dos documentos, os dados lidos dos documentos, o conteúdo dos
    webhooks das fichas dela, as observações das fichas e o link do cliente.
  - **Fica:** a ficha (valores, contrato, banco, situação) e o financeiro. A
    evidência de consentimento também fica, ligada ao índice cego do CPF/CNPJ,
    para defesa em processo (art. 16).
  - Fica registrada na auditoria (`LGPD_ANONIMIZAR_TITULAR`) e na linha do tempo
    da ficha.
