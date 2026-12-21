import { prisma } from '@/lib/prisma'

/** Marca que uma pessoa atualizou o lead (selo "Lead em dia"). Atômico: não sobrescreve o resto do metadata. */
export async function markLeadUpdated(tenantId: string, leadId: string, key: 'lastUpdateAt' | 'handoffAt' = 'lastUpdateAt', at = new Date()): Promise<void> {
  const patch = JSON.stringify({ [key]: at.toISOString() })
  await prisma.$executeRaw`
    UPDATE marketing_leads
    SET metadata = (CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END) || ${patch}::jsonb
    WHERE id = ${leadId} AND "tenantId" = ${tenantId}`.catch((e) => console.error('[crm] marcar atualização do lead', e))
}
