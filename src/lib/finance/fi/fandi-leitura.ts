// =============================================================================
// Leitura forçada do monitor do FANDI.
//
// Pedida quando o envio de uma ficha falha (janela fechada, travou, demorou…) ou
// pelo botão "Conferir no FANDI agora" da ficha. O robô (extensão do PC da loja)
// recebe o pedido na próxima consulta à fila (~30 s), lê o monitor e corrige o
// AutoDrive: se a ficha entrou no FANDI apesar da falha, a análise volta a valer.
// Sem migration: o pedido é uma SystemSetting por loja.
// =============================================================================

import { prisma } from '@/lib/prisma'

const chave = (tenantId: string) => `fandi:acomp:forcar:${tenantId}`

export async function pedirLeituraMonitor(tenantId: string, motivo: string) {
  const value = JSON.stringify({ em: new Date().toISOString(), motivo: motivo.slice(0, 200) })
  await prisma.systemSetting.upsert({
    where: { key: chave(tenantId) },
    create: { key: chave(tenantId), tenantId, value, group: 'fandi', description: 'Robô FANDI: leitura forçada do monitor pedida' },
    update: { value },
  })
}

/** O robô livre "pega" o pedido (só um PC leva). */
export async function tomarPedidoLeitura(tenantId: string): Promise<boolean> {
  const { count } = await prisma.systemSetting.deleteMany({ where: { key: chave(tenantId) } })
  return count > 0
}

export async function temPedidoLeitura(tenantId: string): Promise<boolean> {
  return !!(await prisma.systemSetting.findUnique({ where: { key: chave(tenantId) }, select: { key: true } }))
}
