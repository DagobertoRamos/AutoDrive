// =============================================================================
// /api/integrations/fandi/ficha — usado pela extensão (fandi.js) no FANDI.
//   GET            → últimas 40 fichas de financiamento do tenant (sem CPF)
//   GET ?id=<id>[&estoque=RAC|FLEET] → ficha completa no formato do FANDI (com o veículo)
//   POST {texto}   → ficha a partir de "campo: valor" colado no painel
//                    (cliente que ainda não tem ficha no AutoDrive; nada é gravado)
// Auth: x-autoconf-token (mesmo token da extensão).
// =============================================================================
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { parseFichaTexto, toFandiFicha, toFandiVeiculo, type FandiEstoque } from '@/lib/integrations/fandi-core'
import { getCnpj } from '@/lib/brasilapi/service'
import { tenantFromRequest } from '../../unidas/_auth'
import { manterEntradaOf } from '@/lib/finance/fi/cnh'
import { openProponent } from '@/lib/finance/fi/pii'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const url = new URL(req.url)
  const id = url.searchParams.get('id')
  if (id) {
    const row = await prisma.financeProposal.findFirst({
      where: { tenantId, id },
      select: { code: true, originMeta: true, proponentId: true, proponent: true, vehicle: true, vehicleValue: true, downPayment: true, installments: true, vehicleId: true },
    })
    if (!row) return NextResponse.json({ success: false, error: 'Ficha não encontrada.' }, { status: 404 })
    const est = url.searchParams.get('estoque')
    const estoque: FandiEstoque | null = est === 'RAC' || est === 'FLEET' ? est : null
    const v = row.vehicleId
      ? await prisma.vehicle.findFirst({ where: { id: row.vehicleId }, // carro da vitrine (pode ser de parceiro, como a Unidas)
         select: { brand: true, model: true, version: true, year: true, modelYear: true, km: true, plate: true, color: true, chassi: true, renavam: true } })
      : null
    // Dados pessoais cifrados em repouso (LGPD): o FANDI recebe CPF/RG/renda/nascimento em claro.
    const pessoa = openProponent(row.proponent) as unknown as Record<string, unknown>
    const ficha = toFandiFicha(pessoa, row.code)
    // Regra do Beto (04/12/2026): toda ficha vai ao FANDI com "Possui CNH = Sim".
    // A resposta do cliente continua guardada na ficha (selo verde/vermelho no AutoDrive).
    ficha.possuiCnh = 'SIM'
    await completarEmpresaPelaReceita(ficha, row.proponentId, pessoa)
    ficha.veiculo = toFandiVeiculo({ vehicle: row.vehicle, vehicleValue: row.vehicleValue?.toString(), downPayment: row.downPayment?.toString(), installments: row.installments, manterEntrada: manterEntradaOf(row.originMeta) }, v, estoque)
    return NextResponse.json({ success: true, ficha })
  }
  const rows = await prisma.financeProposal.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
    take: 40,
    select: { id: true, code: true, vehicle: true, origin: true, status: true, createdAt: true, proponent: { select: { nomeCompleto: true } } },
  })
  return NextResponse.json({
    success: true,
    fichas: rows.map((r) => ({ id: r.id, codigo: r.code, nome: r.proponent.nomeCompleto, veiculo: r.vehicle, origem: r.origin, status: r.status, criada: r.createdAt })),
  })
}

export async function POST(req: Request) {
  const tenantId = await tenantFromRequest(req)
  if (tenantId instanceof NextResponse) return tenantId
  const body = await req.json().catch(() => null) as { texto?: unknown } | null
  const texto = typeof body?.texto === 'string' ? body.texto.slice(0, 4000) : ''
  if (!texto.trim()) return NextResponse.json({ success: false, error: 'Cole os dados do cliente (campo: valor).' }, { status: 400 })
  return NextResponse.json({ success: true, ficha: toFandiFicha(parseFichaTexto(texto)) })
}

/**
 * Empresário/sócio: o FANDI pede CNPJ, dados e endereço da empresa e "Sócio desde".
 * Com o CNPJ na ficha, completa pela Receita (BrasilAPI) o que faltar — nome,
 * telefone, CEP/número/complemento e, sem data informada, "Sócio desde" = data de
 * abertura da empresa (avisado no relatório). Grava de volta na ficha só o que
 * estava vazio (dados da empresa; a data de sócio fica só no preenchimento).
 */
async function completarEmpresaPelaReceita(ficha: ReturnType<typeof toFandiFicha>, proponentId: string, p: Record<string, unknown>) {
  const cnpj = String(p.empresaCnpj ?? '').replace(/\D/g, '')
  if (ficha.ocupacao !== 'EMPRESÁRIO' || cnpj.length !== 14) return
  const falta = !ficha.empresa || !ficha.empresaCep || !ficha.empresaTelefone || !ficha.admissao || !ficha.empresaNumero
  if (!falta) return
  const r = await getCnpj(cnpj).catch(() => null)
  const d = r?.ok ? r.data : null
  if (!d) { ficha.padroes.push('CNPJ não encontrado na Receita — confira os dados da empresa'); return }
  const cep = String(d.cep ?? '').replace(/\D/g, '')
  const fone = String(d.ddd_telefone_1 ?? '').replace(/\D/g, '')
  const usados: string[] = []
  if (!ficha.empresa && d.razao_social) { ficha.empresa = String(d.razao_social).toUpperCase(); usados.push('nome') }
  if (!ficha.empresaTelefone && fone.length >= 10) { ficha.empresaTelefone = fone.length === 11 ? `(${fone.slice(0, 2)}) ${fone.slice(2, 7)}-${fone.slice(7)}` : `(${fone.slice(0, 2)}) ${fone.slice(2, 6)}-${fone.slice(6)}`; usados.push('telefone') }
  if (!ficha.empresaCep && cep.length === 8) { ficha.empresaCep = `${cep.slice(0, 5)}-${cep.slice(5)}`; usados.push('CEP') }
  if (!ficha.empresaNumero && d.numero) ficha.empresaNumero = String(d.numero).toUpperCase()
  if (!ficha.empresaComplemento && d.complemento) ficha.empresaComplemento = String(d.complemento).toUpperCase()
  if (!ficha.admissao && d.data_inicio_atividade) {
    const [y, m, dd] = String(d.data_inicio_atividade).slice(0, 10).split('-')
    if (y && m && dd) { ficha.admissao = `${dd}/${m}/${y}`; ficha.padroes.push(`Sócio desde = abertura da empresa na Receita (${ficha.admissao})`) }
  }
  if (usados.length) ficha.padroes.push(`Dados da empresa pela Receita: ${usados.join(', ')}`)
  ficha.faltando = ficha.faltando.filter((x) => !(x === 'sócio desde' && ficha.admissao))
  // Grava na ficha do AutoDrive só o que estava vazio (dados da empresa).
  const data: Record<string, unknown> = {}
  const vazio = (k: string) => p[k] == null || String(p[k]).trim() === ''
  if (vazio('empresaNome') && d.razao_social) data.empresaNome = String(d.razao_social)
  if (vazio('empresaTelefone') && fone.length >= 10) data.empresaTelefone = fone
  if (vazio('empresaCep') && cep.length === 8) data.empresaCep = cep
  if (vazio('empresaLogradouro') && d.logradouro) data.empresaLogradouro = String(d.logradouro)
  if (vazio('empresaNumero') && d.numero) data.empresaNumero = String(d.numero)
  if (vazio('empresaComplemento') && d.complemento) data.empresaComplemento = String(d.complemento)
  if (vazio('empresaBairro') && d.bairro) data.empresaBairro = String(d.bairro)
  if (vazio('empresaCidade') && d.municipio) data.empresaCidade = String(d.municipio)
  if (vazio('empresaEstado') && d.uf) data.empresaEstado = String(d.uf)
  if (Object.keys(data).length) await prisma.financeProponent.update({ where: { id: proponentId }, data }).catch(() => {})
}
