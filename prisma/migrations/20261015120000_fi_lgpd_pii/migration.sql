-- F&I — LGPD: dados pessoais do proponente cifrados em repouso, evidência de
-- consentimento preservada e retenção do conteúdo bruto dos webhooks.
-- Só adiciona colunas/índices e troca a FK do consentimento: nada é apagado.
-- A cifra dos dados ANTIGOS é feita depois, pelo script idempotente
-- `npx tsx scripts/fi-cifrar-pii.ts --execute` (e pela rotina do F&I, em lotes).

-- 1) Proponente: índice cego + colunas cifradas + marca de anonimização
ALTER TABLE "finance_proponents" ADD COLUMN IF NOT EXISTS "cpfHash" TEXT;
ALTER TABLE "finance_proponents" ADD COLUMN IF NOT EXISTS "cnpjHash" TEXT;
ALTER TABLE "finance_proponents" ADD COLUMN IF NOT EXISTS "rendaEnc" TEXT;
ALTER TABLE "finance_proponents" ADD COLUMN IF NOT EXISTS "dataNascimentoEnc" TEXT;
ALTER TABLE "finance_proponents" ADD COLUMN IF NOT EXISTS "anonymizedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "finance_proponents_tenantId_cpfHash_idx" ON "finance_proponents"("tenantId", "cpfHash");
CREATE INDEX IF NOT EXISTS "finance_proponents_tenantId_cnpjHash_idx" ON "finance_proponents"("tenantId", "cnpjHash");
-- Índices sobre o texto do documento perdem sentido com a coluna cifrada.
DROP INDEX IF EXISTS "finance_proponents_cpf_idx";
DROP INDEX IF EXISTS "finance_proponents_cnpj_idx";

-- 2) Consentimento: sobrevive ao proponente (vínculo anulado, não apagado)
ALTER TABLE "finance_consents" ADD COLUMN IF NOT EXISTS "subjectDocHash" TEXT;
ALTER TABLE "finance_consents" ALTER COLUMN "proponentId" DROP NOT NULL;
ALTER TABLE "finance_consents" DROP CONSTRAINT IF EXISTS "finance_consents_proponentId_fkey";
ALTER TABLE "finance_consents" ADD CONSTRAINT "finance_consents_proponentId_fkey" FOREIGN KEY ("proponentId") REFERENCES "finance_proponents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX IF NOT EXISTS "finance_consents_subjectDocHash_idx" ON "finance_consents"("subjectDocHash");

-- 3) Webhooks: conteúdo bruto apagado pela retenção
ALTER TABLE "finance_webhook_events" ADD COLUMN IF NOT EXISTS "payloadPurgedAt" TIMESTAMP(3);
