// =============================================================================
// fandi-monitor.js — leitura do Monitor de Operações do FANDI para o AutoDrive.
//
// Roda só no frame de cima do FANDI. O robô (background.js) manda a lista de
// análises que o AutoDrive acompanha; aqui a extensão usa as MESMAS consultas que
// a tela do monitor usa (fimanager-<grupo>.fandi.com.br/Services/FANDI360/…), com
// a sessão logada desta aba, e devolve por ficha: operação líder, coligadas (uma
// por banco), aprovação, histórico e mensagens.
//
// SÓ LEITURA: chama apenas métodos "Obter…". Nunca altera, baixa nem envia nada.
// =============================================================================
(() => {
  'use strict'
  if (window !== window.top || window.__adFandiMonitor) return
  window.__adFandiMonitor = true

  const FIM = `https://fimanager-${location.host.split('.')[0]}.fandi.com.br/Services/FANDI360/`
  const DIAS = 45
  const DETALHE_MAX_MS = 10 * 60 * 1000 // ficha sem mudança: relê coligadas/mensagens a cada 10 min (mensagens não mudam a linha)
  const NOVAS_MAX = 12 // fichas digitadas à mão no FANDI importadas por leitura (a 1ª carga vai em partes)
  const RASCUNHO = /RASCUNHO|CONDICOES|QUEST\.|MENU\.?SELL|SOLIC\. ?TAXA/
  const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim()
  const digits = (s) => String(s ?? '').replace(/\D/g, '')
  const placaNorm = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const num = (v) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null }
  const int = (v) => { const n = num(v); return n != null && Number.isInteger(n) ? n : null }
  const str = (v, max = 200) => (v == null || v === '' ? null : String(v).trim().slice(0, max))
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '')
  /** "2026-12-05 15:23:00" / "05/12/2026 15:23:00" (Brasília) → ms */
  const dataFandi = (s) => {
    const t = String(s || '').trim()
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/)
    if (m) return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00`)
    m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}))?/)
    if (m) return Date.parse(`${m[3]}-${m[2]}-${m[1]}T${m[4] || '00'}:${m[5] || '00'}:00-03:00`)
    return NaN
  }

  class Sessao extends Error {}

  async function asmx(servico, metodo, corpo) {
    let r
    try {
      r = await fetch(`${FIM}${servico}.asmx/${metodo}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' }, body: JSON.stringify(corpo) })
    } catch (e) { throw new Error(`sem conexão com o FANDI (${metodo})`) }
    if (r.status === 401 || r.status === 403) throw new Sessao('sessão do FANDI expirada')
    const t = await r.text()
    let j
    try { j = JSON.parse(t) } catch { throw (/<html|login/i.test(t) || r.redirected ? new Sessao('o FANDI pediu login') : new Error(`resposta estranha do FANDI em ${metodo} (HTTP ${r.status})`)) }
    if (!r.ok) {
      if (/sess[aã]o|autentica|login|token/i.test(j.Message || '')) throw new Sessao(j.Message)
      throw new Error(`FANDI ${metodo}: ${j.Message || `HTTP ${r.status}`}`)
    }
    const d = typeof j.d === 'string' ? JSON.parse(j.d) : j.d
    return d && typeof d === 'object' && 'Data' in d ? d.Data : d
  }
  const monitor = (m, c) => asmx('MonitoracaoService', m, c)
  const visao = (m, c) => asmx('VisaoGeral360Service', m, c)

  // ── Grupo de cada situação (F fila · A análise · R recusada · AP aprovada · FT faturada) ──
  let grupos = null, gruposEm = 0
  async function carregarGrupos() {
    if (grupos && Date.now() - gruposEm < 6 * 3600e3) return grupos
    const [sits, g360] = await Promise.all([monitor('ObterSituacoes', { codigos: '5,6' }), monitor('ObterSituacoesFichas360', {})])
    const porId = new Map((g360 || []).map((x) => [x.Sto_SituacaoOperacao_Id, x.Situacao]))
    const porCodigo = new Map()
    for (const s of sits || []) {
      const letra = porId.get(s.Sto_SituacaoOperacao_Id)
      const m = String(s.Sto_Nome || '').match(/-\s*(\d+)\s*-/)
      if (letra && m && (!porCodigo.has(Number(m[1])) || s.Cna_Codigo === 5)) porCodigo.set(Number(m[1]), letra)
    }
    grupos = { porId, porCodigo }
    gruposEm = Date.now()
    return grupos
  }
  const grupoDe = (g, stoId, codigo) => g.porId.get(stoId) || g.porCodigo.get(codigo) || null

  function filtro(pagina) {
    return {
      ehPrimeiroLoad: false,
      filtro: {
        NumeroPagina: pagina, TamanhoPagina: 100, OpoOperacaoIdList: '', BuscaGenerica: '',
        CmfConsultaMonitoracaoFiltro: {
          Opo_Operacao_Ids: null, Opo_CodigoERP: '', Mnr_Id_SistemaIntegrado: null, Pta_PontoVenda_Ids: '', Uso_Ids: '', Uso_ConsultorMenu_Ids: '',
          Mde_Modalidade_Id: null, Cle_TipoPessoas: 'F,J', IsFiltroPorMensagens: false,
          Opo_FluxoAlteracao_Inicio: ymd(new Date(Date.now() - DIAS * 864e5)), Opo_FluxoAlteracao_Fim: ymd(new Date(Date.now() + 864e5)),
          Cle_Nome: '', Cle_CpfCnpj: '', Cmf_Publico: 0, Cna_Codigos: '5,6', Ema_Empresa_Ids: '', Gra_GrupoPontoVenda_Ids: '', Ina_InstituicaoFinanceira_Ids: '',
          Mro_PossuiMenu: false, Ofs_PossuiCupom: null, Omo_MoveBrasil: null, Omo_VeiculoChassi: '', Omo_VeiculoPlaca: '', Pri_ProdutoFinanceiro_Ids: '',
          Pta_PontoVenda_IdsFaturamento: '', Cmf_PossuiCNH: null, Cmf_PossuiAvalista: null, Tbo_TabelaFinanceiraTipo_Ids: '',
          Opo_DataFaturamento_Fim: null, Opo_DataFaturamento_Inicio: null, Opo_FluxoInclusao_Fim: null, Opo_FluxoInclusao_Inicio: null,
          Opo_DataEntrega_Fim: null, Opo_DataEntrega_Inicio: null, Cmf_ConsultaMonitoracaoFiltro_Id: 0, Sto_SituacaoOperacao_Ids: '', FiltroDefault: 0, Cmf_Nome: '',
        },
      },
    }
  }

  async function lerMonitor() {
    const linhas = []
    for (let p = 1; p <= 6; p++) {
      const d = await monitor('Obter', filtro(p))
      const l = (d && d.OperacaoList) || []
      linhas.push(...l)
      if (l.length < 100 || linhas.length >= (d.PaginaTotalRegistros || 0)) break
    }
    return linhas
  }

  const opDaLinha = (g, r) => ({
    id: r.Opo_Operacao_Id, banco: str(r.Ina_CodigoIF, 80), situacao: str(r.Sto_Nome, 120), codigo: int(r.Sto_Codigo),
    grupo: grupoDe(g, r.Sto_SituacaoOperacao_Id, r.Sto_Codigo), parcela: num(r.Opa_ValorParcela), prazo: int(r.Opa_QtdParcelas),
    entrada: num(r.Entrada), financiado: num(r.Opa_ValorFinanciado), alteradoEm: str(r.Opo_FluxoAlteracao, 40),
  })
  const opColigada = (g, c) => {
    const prazo = int(c.Txa_Parcela)
    return {
      id: c.Opo_Operacao_Id, banco: str(c.Ina_CodigoIF, 80), situacao: str(c.Sto_Nome, 120), codigo: int(c.Sto_Codigo),
      grupo: grupoDe(g, c.Sto_SituacaoOperacao_Id, c.Sto_Codigo), parcela: num(c.Opa_ValorParcela), prazo: prazo && prazo > 0 && prazo <= 120 ? prazo : null,
      entrada: num(c.Opa_Entrada), financiado: num(c.Opa_ValorFinanciado), alteradoEm: str(c.Opo_AlteracaoData, 40),
    }
  }
  const aprovado = (o) => o && (o.grupo === 'AP' || o.grupo === 'FT')

  async function detalhar(g, r) {
    const lider = opDaLinha(g, r)
    const [col, hist, msgs] = await Promise.all([
      visao('ObterFichasColigadasPorOperacao', { opo_Operacao_Id: r.Opo_Operacao_Id, cna_Codigo: r.Cna_Codigo || 5 }).catch((e) => { if (e instanceof Sessao) throw e; return [] }),
      visao('ObterHistorico', { opo_Operacao_Id: r.Opo_Operacao_Id }).catch((e) => { if (e instanceof Sessao) throw e; return [] }),
      visao('ObterMensagens', { opo_Operacao_Id: r.Opo_Operacao_Id }).catch((e) => { if (e instanceof Sessao) throw e; return [] }),
    ])
    const coligadas = (Array.isArray(col) ? col : []).filter((c) => c && c.Opo_Operacao_Id && c.Opo_Operacao_Id !== lider.id).map((c) => opColigada(g, c))
    // Melhor aprovada (menor parcela) → visão geral (prazo, taxa, validade) e mensagens dela.
    const aprovs = [lider, ...coligadas].filter(aprovado).sort((a, b) => (a.parcela > 0 ? a.parcela : Infinity) - (b.parcela > 0 ? b.parcela : Infinity))
    let aprovacao = null
    let mensagens = Array.isArray(msgs) ? msgs : []
    if (aprovs.length) {
      const best = aprovs[0]
      const v = await visao('ObterVisaoGeral', { opo_Operacao_Id: best.id }).catch((e) => { if (e instanceof Sessao) throw e; return null })
      if (v) aprovacao = {
        id: best.id, banco: str(v.Ina_CodigoIF, 80) || best.banco, parcela: num(v.Opa_ValorParcela), prazo: int(v.Opa_QtdParcelas), taxa: num(v.Txa_TaxaMes),
        entrada: num(v.Opa_Entrada), financiado: num(v.Opa_ValorFinanciado), validadeDias: int(v.ValidadeAprovacao), contrato: str(v.Opa_NumeroContrato, 60),
      }
      if (best.id !== lider.id) {
        const m2 = await visao('ObterMensagens', { opo_Operacao_Id: best.id }).catch(() => [])
        if (Array.isArray(m2)) mensagens = [...mensagens, ...m2]
      }
    }
    const vistos = new Set()
    return {
      lider, coligadas, aprovacao,
      historico: (Array.isArray(hist) ? hist : []).map((x) => ({ em: str(x.Opu_InclusaoData, 40), situacao: str(x.Sto_Nome, 120), etapa: str(x.Stu_Nome, 120), usuario: str(x.Opu_InclusaoUsuario, 80) })),
      mensagens: mensagens.filter((x) => x && x.Mnm_Mensagem_Id && !vistos.has(x.Mnm_Mensagem_Id) && vistos.add(x.Mnm_Mensagem_Id))
        .map((x) => ({ id: x.Mnm_Mensagem_Id, em: str(x.Mnm_InclusaoData, 40), de: str(x.Uso_Login || x.Uso_Nome, 80), texto: str(x.Mnm_Texto, 2000) })),
    }
  }

  const ano = (s) => { const n = int(s); return n == null ? null : n < 100 ? (n > 50 ? 1900 + n : 2000 + n) : n }

  /** Ficha digitada à mão no FANDI: cliente, veículo e condição pedida (operação ORIGINAL). */
  async function dadosDaNova(r, grupoId) {
    const [cli, orig] = await Promise.all([
      visao('ObterClientePorOperacao', { opo_Operacao_Id: grupoId }).catch((e) => { if (e instanceof Sessao) throw e; return null }),
      visao('ObterVisaoGeral', { opo_Operacao_Id: grupoId }).catch((e) => { if (e instanceof Sessao) throw e; return null }),
    ])
    const end = (cli && cli.Endereco) || {}
    const [af, am] = String(r.Omo_VeiculoAnoFab_AnoMod || '').split('/')
    const o = orig || {}
    return {
      operacaoId: grupoId, inclusao: str(r.Opo_FluxoInclusao || o.Opo_FluxoInclusao, 40), pdv: str(r.Pta_NomeFantasia, 120), vendedor: str(r.Uso_NomeVendedor, 120),
      cliente: {
        tipo: (cli && cli.Cle_TipoPessoa) === 'J' || r.Cle_TipoPessoa === 'J' ? 'J' : 'F',
        nome: str((cli && cli.Cle_Nome) || r.Cle_Nome, 160), doc: digits((cli && cli.Cle_CpfCnpj) || r.Cle_CpfCnpj).slice(0, 14) || null,
        nascimento: str(cli && cli.Cle_DataNascimento, 40),
        celular: cli && cli.Cle_Celular ? `${digits(cli.DDD)}${digits(cli.Cle_Celular)}`.slice(0, 13) : null,
        email: str(cli && cli.Cle_Email, 160), cep: str(digits(end.Eno_Cep), 12), logradouro: str(end.Eno_Logradouro, 160), numero: str(end.Eno_Numero, 20),
        complemento: str(end.Eno_Complemento, 80), bairro: str(end.Eno_Bairro, 80),
      },
      veiculo: {
        placa: str(placaNorm(r.Omo_VeiculoPlaca), 10), chassi: str(r.Omo_VeiculoChassi, 30), marca: str(r.Fbe_Nome, 60), modelo: str(r.Fma_Nome, 80), versao: str(r.Mdo_Nome, 160),
        anoFab: ano(af), anoMod: ano(am), cor: str(r.Omo_Cor, 40), valor: num(o.Opo_ValorNF) || num(r.Operacao_ValorVeiculo) || num(r.Opo_ValorNF),
      },
      valores: {
        entrada: num(o.Opa_Entrada) ?? num(r.Entrada), financiado: num(o.Opa_ValorFinanciado) ?? num(r.Opa_ValorFinanciado),
        prazo: int(o.Opa_QtdParcelas) ?? int(r.Opa_QtdParcelas), parcela: num(o.Opa_ValorParcela) ?? num(r.Opa_ValorParcela),
      },
    }
  }

  /** Acha, no monitor, a ficha de cada análise do AutoDrive e lê o que mudou. */
  async function acompanhar(itens, opts = {}) {
    const g = await carregarGrupos()
    const linhas = await lerMonitor()
    const porOp = new Map()
    for (const r of linhas) { porOp.set(r.Opo_Operacao_Id, r); if (r.Opo_OperacaoInicial_Id && !porOp.has(r.Opo_OperacaoInicial_Id)) porOp.set(r.Opo_OperacaoInicial_Id, r) }
    const grupoDaLinha = (r) => r.Opo_OperacaoInicial_Id || r.Opo_Operacao_Id
    // Assinatura do GRUPO inteiro (líder + uma linha por banco): um banco que recusa/aprova
    // muda a assinatura na hora — antes só a linha líder contava e a mudança esperava 30 min.
    const linhasDoGrupo = new Map()
    for (const r of linhas) { const k = grupoDaLinha(r); if (!linhasDoGrupo.has(k)) linhasDoGrupo.set(k, []); linhasDoGrupo.get(k).push(r) }
    const assinaturaGrupo = (r) => (linhasDoGrupo.get(grupoDaLinha(r)) || [r])
      .map((x) => [x.Opo_Operacao_Id, x.Sto_SituacaoOperacao_Id, x.Opo_FluxoAlteracao, x.Opo_PossuiFilhos].join('|'))
      .sort().join(';')
    const hash = (t) => { let a = 5381, b = 52711; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31 + c) | 0 } return (a >>> 0).toString(36) + (b >>> 0).toString(36) }
    const assinaturaFicha = (r) => { const t = assinaturaGrupo(r); return t.length <= 120 ? t : `g${hash(t)}` }
    // Fichas do FANDI já ligadas a alguma análise: não servem para outra.
    const usados = new Set()
    for (const it of itens) if (it.operacaoId) { const r = porOp.get(it.operacaoId); if (r) usados.add(grupoDaLinha(r)) }

    const resultados = []
    const ordem = [...itens].sort((a, b) => Date.parse(a.desde) - Date.parse(b.desde))
    for (const it of ordem) {
      let r = null, vinculo = null
      if (it.operacaoId) {
        r = porOp.get(it.operacaoId) || null
        if (!r) {
          // Código de uma coligada? A visão geral diz a operação inicial do grupo.
          const v = await visao('ObterVisaoGeral', { opo_Operacao_Id: it.operacaoId }).catch((e) => { if (e instanceof Sessao) throw e; return null })
          if (v && v.Opo_OperacaoInicial_Id) r = porOp.get(v.Opo_OperacaoInicial_Id) || null
        }
        if (!r) { resultados.push({ tentativa: it.tentativa, naoAchou: true }); continue }
      } else {
        if (!it.cpf) { resultados.push({ tentativa: it.tentativa, naoAchou: true }); continue }
        const desde = Date.parse(it.desde) - 15 * 60 * 1000
        let cand = linhas.filter((x) => digits(x.Cle_CpfCnpj) === it.cpf && !usados.has(grupoDaLinha(x)) && !(dataFandi(x.Opo_FluxoInclusao) < desde))
        if (it.placa) { const mesma = cand.filter((x) => placaNorm(x.Omo_VeiculoPlaca) === it.placa); if (mesma.length) cand = mesma }
        const gruposCand = [...new Map(cand.map((x) => [grupoDaLinha(x), x])).values()]
        if (gruposCand.length > 1) {
          // A primeira criada depois do disparo é a do robô, se só ela estiver nos primeiros 30 min.
          const perto = gruposCand.filter((x) => dataFandi(x.Opo_FluxoInclusao) - Date.parse(it.desde) < 30 * 60 * 1000)
          if (perto.length === 1) r = perto[0]
          else { resultados.push({ tentativa: it.tentativa, ambiguos: gruposCand.map(grupoDaLinha).slice(0, 8) }); continue }
        } else if (gruposCand.length === 1) r = gruposCand[0]
        if (!r) { resultados.push({ tentativa: it.tentativa, naoAchou: true }); continue }
        vinculo = 'CPF'
      }
      usados.add(grupoDaLinha(r))
      const assinatura = assinaturaFicha(r)
      const operacaoId = it.operacaoId || grupoDaLinha(r)
      const precisa = assinatura !== it.assinatura || !it.detalheEm || Date.now() - Date.parse(it.detalheEm) > DETALHE_MAX_MS
      if (!precisa) { resultados.push({ tentativa: it.tentativa, operacaoId, vinculo, ficha: { assinatura, detalhe: false, lider: opDaLinha(g, r) } }); continue }
      const d = await detalhar(g, r)
      resultados.push({ tentativa: it.tentativa, operacaoId, vinculo, ficha: { assinatura, detalhe: true, ...d } })
    }
    // ── Fichas digitadas à mão no FANDI que o AutoDrive não conhece ────────────
    let novasPendentes = 0
    if (opts.importar) {
      const conhecidos = new Set()
      for (const id of opts.conhecidas || []) { conhecidos.add(id); const r = porOp.get(id); if (r) conhecidos.add(grupoDaLinha(r)) }
      // CPF de ficha do AutoDrive ainda sem par certo (várias no FANDI / não achou): a loja decide, o robô não importa.
      const cpfsEmAberto = new Set(resultados.filter((x) => x.ambiguos || x.naoAchou).map((x) => (itens.find((i) => i.tentativa === x.tentativa) || {}).cpf).filter(Boolean))
      const ign = opts.ignoradas || {}
      const vistos = new Set()
      const novas = []
      for (const r of linhas) {
        const gid = grupoDaLinha(r)
        if (vistos.has(gid)) continue
        vistos.add(gid)
        if (usados.has(gid) || conhecidos.has(gid) || conhecidos.has(r.Opo_Operacao_Id)) continue
        if (cpfsEmAberto.has(digits(r.Cle_CpfCnpj))) continue
        if (RASCUNHO.test(semAcento(r.Sto_Nome))) continue
        const assinatura = [r.Opo_Operacao_Id, r.Sto_SituacaoOperacao_Id, r.Opo_FluxoAlteracao, r.Opo_PossuiFilhos].join('|')
        if (ign[String(gid)] === assinatura) continue
        novas.push({ r, gid, assinatura })
      }
      novas.sort((a, b) => (dataFandi(b.r.Opo_FluxoInclusao) || 0) - (dataFandi(a.r.Opo_FluxoInclusao) || 0))
      novasPendentes = Math.max(0, novas.length - NOVAS_MAX)
      for (const { r, gid, assinatura } of novas.slice(0, NOVAS_MAX)) {
        const d = await detalhar(g, r)
        const nova = await dadosDaNova(r, gid)
        if (!nova.cliente.doc || !nova.cliente.nome) continue
        resultados.push({ tentativa: `nova:${gid}`, operacaoId: gid, nova, ficha: { assinatura, detalhe: true, ...d } })
      }
    }
    return { resultados, monitor: linhas.length, novasPendentes }
  }

  chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
    if (req?.type === 'fandiMonitorPing') {
      // senha = a tela (ou o pop-up "Entre na sua conta") está pedindo login.
      const senha = [...document.querySelectorAll('input[type=password]')].some((i) => { const r = i.getBoundingClientRect(); return r.width > 2 && r.height > 2 })
      sendResponse({ ok: true, pronto: document.readyState === 'complete', path: location.pathname, senha })
      return
    }
    if (req?.type !== 'fandiLerMonitor') return
    acompanhar(Array.isArray(req.itens) ? req.itens : [], { importar: !!req.importar, conhecidas: Array.isArray(req.conhecidas) ? req.conhecidas : [], ignoradas: req.ignoradas || {} })
      .then((r) => sendResponse({ ok: true, ...r }))
      .catch((e) => sendResponse({ ok: false, sessao: e instanceof Sessao, error: String((e && e.message) || e) }))
    return true
  })
})()
