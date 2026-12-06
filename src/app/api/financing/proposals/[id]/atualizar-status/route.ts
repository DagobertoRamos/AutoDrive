// POST /api/financing/proposals/[id]/atualizar-status — botão "Atualizar status"
// da ficha: Em análise, Aprovado, Reprovado, Pré-aprovado, Pendente, Falha, Dados incompletos,
// Dados inválidos, Outros (+ campos errados e observação). Vai para a linha do
// tempo da ficha e para o lead no CRM. Permissão: "Atualizar status da ficha" (todos, por padrão).
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { isFiAllowed } from '@/lib/finance/fi-permissions'
import { FiError } from '@/lib/finance/fi/orchestrator'
import { atualizarStatusFicha, STATUS_LOJA } from '@/lib/finance/fi/status-update'
import { fiAuth, fiErrorResponse, findScopedProposal, notFoundFicha } from '@/lib/finance/fi/route'

type Ctx = { params: Promise<{ id: string }> }
const money = z.number().min(0).max(100_000_000).nullable().optional()
const schema = z.object({
  status: z.enum(STATUS_LOJA),
  submissionId: z.string().max(40).nullable().optional(),
  campos: z.array(z.string().max(40)).max(30).optional(),
  outroCampo: z.string().max(120).nullable().optional(),
  observacao: z.string().max(450).nullable().optional(),
  offer: z.object({ approvedAmount: money, downPayment: money, installmentValue: money, installments: z.number().int().min(1).max(120).nullable().optional() }).nullable().optional(),
})

export async function POST(req: Request, { params }: Ctx) {
  const auth = await fiAuth(req, { module: 'financing.manage' })
  if (!auth.ok) return auth.res
  const { id } = await params
  try {
    if (!(await findScopedProposal(auth, id))) return notFoundFicha()
    const d = schema.parse(await req.json())
    // Permissão própria (padrão: todos, inclusive vendedor). Ajustável em Configurações › F&I › Permissões.
    if (d.status !== 'OUTROS' && !(await isFiAllowed(auth.tenantId, 'atualizarStatus', auth.user.role))) {
      throw new FiError('Seu perfil não pode atualizar o status da análise. Peça ao gerente para liberar "Atualizar status da ficha" em Configurações › F&I › Permissões.', 403)
    }
    const data = await atualizarStatusFicha({ tenantId: auth.tenantId, proposalId: id, actor: auth.actor, ...d })
    return NextResponse.json({ success: true, data })
  } catch (err) { return fiErrorResponse(err) }
}
