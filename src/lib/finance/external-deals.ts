// Negociações de venda feitas PARA terceiros (ex.: Fichas de Venda da Unidas,
// source 'UNIDAS'): entram para ranking/comissão do vendedor, mas o dinheiro
// não é da loja — ficam fora de contas a receber, contratos em trânsito e alertas.
import type { Prisma } from '@prisma/client'

export const EXTERNAL_DEAL_SOURCES = ['UNIDAS']

export const isExternalDeal = (d: { source?: string | null }) => EXTERNAL_DEAL_SOURCES.includes(String(d.source ?? '').toUpperCase())

/** Filtro de DealPayment: exclui pagamentos das negociações de terceiros. */
export const notExternalPayment: Prisma.DealPaymentWhereInput = {
  OR: [{ source: null }, { source: { notIn: EXTERNAL_DEAL_SOURCES } }],
}
