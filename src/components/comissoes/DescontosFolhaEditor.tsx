'use client'

// Cadastro dos descontos do holerite (com parcelas) e das horas extras do mês.

import { useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { descontosDoMes, errosDosDescontos, mesValido, ultimoMes, type DescontoFolha } from '@/lib/commission/descontos-folha'

const SUGESTOES = ['Empréstimo consignado', 'Adiantamento quinzenal', 'Vale-refeição', 'Vale-transporte', 'Assistência médica', 'Assistência odontológica']
const lerNum = (s: string): number | null => {
  const t = s.trim()
  if (!t) return null
  const x = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(x) ? x : NaN
}
const txt = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))
const mesCurto = (m: string) => m.split('-').reverse().join('/')

interface Linha { id: string; nome: string; valor: string; inicio: string; parcelas: string }

export default function DescontosFolhaEditor({ mes, descontos, horasExtras, onSalvar, onFechar }: {
  /** mês do pagamento (AAAA-MM) */
  mes: string
  descontos: DescontoFolha[]
  horasExtras: number
  onSalvar: (body: { descontos: DescontoFolha[]; horasExtras: { mes: string; valor: number } }) => Promise<string | null>
  onFechar: () => void
}) {
  const [linhas, setLinhas] = useState<Linha[]>(() => descontos.map((d) => ({ id: d.id, nome: d.nome, valor: txt(d.valor), inicio: d.inicio, parcelas: d.parcelas ? String(d.parcelas) : '' })))
  const [he, setHe] = useState(txt(horasExtras || null))
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  const set = (id: string, p: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)))
  const ler = (l: Linha): DescontoFolha => ({ id: l.id, nome: l.nome.trim(), valor: lerNum(l.valor) ?? NaN, inicio: l.inicio, parcelas: lerNum(l.parcelas) })
  const situacao = (l: Linha): string => {
    const d = ler(l)
    if (!mesValido(d.inicio) || (d.parcelas != null && errosDosDescontos([{ ...d, nome: 'x', valor: 1 }]).length)) return ''
    const no = descontosDoMes([d], mes)[0]
    const fim = ultimoMes(d)
    if (no) return fim ? `Parcela ${no.parcela} de ${no.de} em ${mesCurto(mes)} · termina em ${mesCurto(fim)}` : 'Todo mês, sem prazo'
    return fim && fim < mes ? `Quitado em ${mesCurto(fim)}` : `Começa em ${mesCurto(d.inicio)}`
  }

  async function salvar() {
    const lista = linhas.map(ler)
    const valorHe = lerNum(he) ?? 0
    const erros = errosDosDescontos(lista)
    if (!Number.isFinite(valorHe) || valorHe < 0) erros.push('Horas extras: valor inválido.')
    if (erros.length) { setErro(erros.join(' ')); return }
    setSalvando(true); setErro(null)
    try { setErro(await onSalvar({ descontos: lista, horasExtras: { mes, valor: valorHe } })) }
    catch { setErro('Não foi possível salvar.') }
    finally { setSalvando(false) }
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-brand-100 bg-brand-50/40 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-700">Descontos e horas extras — pagamento de {mesCurto(mes)}</p>
        <button type="button" onClick={onFechar} aria-label="Fechar" className="text-gray-400 hover:text-gray-600"><X size={14} /></button>
      </div>
      <label className="block text-xs text-gray-600">Horas extras em {mesCurto(mes)} (R$, some 50% e 100%, sem o DSR)
        <input className="input mt-1 w-32" inputMode="decimal" value={he} onChange={(e) => setHe(e.target.value)} placeholder="0,00" />
      </label>
      <datalist id="descontos-folha-nomes">{SUGESTOES.map((s) => <option key={s} value={s} />)}</datalist>
      {linhas.length === 0 && <p className="text-xs text-gray-500">Nenhum desconto cadastrado.</p>}
      {linhas.map((l) => (
        <div key={l.id} className="rounded-lg border border-gray-200 bg-white p-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="col-span-2 text-xs text-gray-600 sm:col-span-1">Desconto
              <input className="input mt-1" list="descontos-folha-nomes" maxLength={80} value={l.nome} onChange={(e) => set(l.id, { nome: e.target.value })} placeholder="Empréstimo consignado" />
            </label>
            <label className="text-xs text-gray-600">Valor por mês (R$)
              <input className="input mt-1" inputMode="decimal" value={l.valor} onChange={(e) => set(l.id, { valor: e.target.value })} placeholder="0,00" />
            </label>
            <label className="text-xs text-gray-600">Total de parcelas
              <input className="input mt-1" type="number" min={1} value={l.parcelas} onChange={(e) => set(l.id, { parcelas: e.target.value })} placeholder="Todo mês" />
            </label>
            <label className="col-span-2 text-xs text-gray-600 sm:col-span-1">Mês da 1ª parcela
              <input className="input mt-1" type="month" value={l.inicio} onChange={(e) => set(l.id, { inicio: e.target.value })} />
            </label>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="text-[11px] text-gray-500">{situacao(l)}</p>
            <button type="button" className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-red-600" onClick={() => setLinhas((ls) => ls.filter((x) => x.id !== l.id))}><Trash2 size={13} /> Excluir</button>
          </div>
        </div>
      ))}
      <p className="text-[11px] text-gray-500">Parcelas em branco = desconta todo mês. Use o mês do pagamento (o do holerite). Alterar ou excluir um desconto também muda a prévia dos meses anteriores.</p>
      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{erro}</p>}
      <div className="flex justify-between">
        <button type="button" className="btn-secondary inline-flex items-center gap-1 text-xs" onClick={() => setLinhas((ls) => [...ls, { id: `d${Date.now().toString(36)}${ls.length}`, nome: '', valor: '', inicio: mes, parcelas: '' }])}><Plus size={13} /> Adicionar desconto</button>
        <button type="button" className="btn-primary text-xs" disabled={salvando} onClick={salvar}>{salvando ? 'Salvando...' : 'Salvar'}</button>
      </div>
    </div>
  )
}
