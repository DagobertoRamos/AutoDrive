import { describe, expect, it } from 'vitest'
import {
  mesmoVendedor, faturamentoDaFicha, dataDaVenda,
  assinatura, pagamentosDaFicha, parseFichaVenda, resumoValores, servicosDaFicha, situacaoFinal, statusDaFicha, statusDaSituacao, telChave,
} from './unidas-fichas-venda-core'

// Estrutura real da tela (ficha 464580, VAUT), com dados do cliente trocados.
const TEXTO_VAUT = `Situação atual: Aguardando Liberação Doc.
person
history
Pend. Alçadas
08/12/2026 16:45
Aguardando Documentaçao
08/12/2026 17:00
Pendente BackOffice
Pend. Financeiro
Aprovada
Pendente Emissão NF
Pendente Emissao CRV
Pendente Recebimento CRV
Pendente Transferencia
CRV Entregue
CVI4H25
VAUT - VAUT - Sn Osasco (Autonomistas)
Unidas Locadora S.A.
Detalhes do Veículo
Nivus Comfortline 200 TSI AT 1.0 4P
UNIDADE

121 - VAUT - Sn Osasco (Autono

COR

Cinza

ANO

23/24

KM

28473

VALOR

R$ 97.201,00

CUPOM DE DESCONTO: GARAN3500KDEZ26

R$ 3.500,00

VALORES NA DATA DA VENDA
CHAMADA

R$ 105.710,00

check
VER INDICAÇÃO DE DADOS
assignment
Código da Ficha 464580
TIPO DE VENDA
Varejo
SITUAÇÃO ATUAL
Aguardando Liberação Doc.
EMISSÃO
08/12/2026
VENDEDOR
Dagoberto Ramos De Francisco
APROVAÇÃO
-
RESPONSÁVEL PELA ÚLTIMA APROVAÇÃO
Gilmar Ramos Ferreira
DATA LIBERAÇÃO FINANCEIRA
-
DATA DE PREECHIMENTO DO DUT
-
DATA LIBERAÇÃO CRV
-
Cliente Pagador
edit
 FULANO DE TAL
done
Cliente é o comprador

CPF/CNPJ

123.456.789-09

IDENTIDADE

11222333

Data de Nascimento

01/02/1980

Cód. SAP

0013234500

CELULARES

PRINCIPAL
(11) 91234-5678

TELEFONE

(11) 91234-5678

E-MAIL

fulano@example.com

ENDEREÇO

Rua Teste, 1 - Centro, Osasco, SP, 06000000

Produtos Agregados
Despachante incluso?
Gratuito?
Garantia Estendida incluso?
Gratuito?
Cotação Seguro Auto?
Gratuito?
Pagamento

info
Para gerar a chave SAP, gentileza verificar se os processos das formas de pagamento abaixo foram concluidos:

Boleto gerado
QR-Code Pix gerado
Parcela
Veículo na Troca

Unidas Locadora S.A.

check

Pagamento Quitado em 09/12/2026


DATA DE VENCIMENTO

11/12/2026

PLACA

GER3883

MODELO

HONDA/CIVIC LXL FLEX

NOME PARCEIRO

BANCI MULTIMARCAS - COMERCIO DE VEICULOS LTDA

CNPJ

14.099.462/0001-12

Exibir QR-Code
Enviar QR-Code por E-mail

R$ 35.000,00

Parcela
Financiamento Interno

Unidas Locadora S.A.

Banco: Stellantis Financiamentos Soc de Cred Finan E Inve
Taxa de Retorno: R3
Valor Seguro Prestamista: R$  1.599,00

R$ 29.900,00

Parcela
Pix

Unidas Locadora S.A.

check

Pagamento Quitado em 08/12/2026


DATA DE VENCIMENTO

11/12/2026

Exibir QR-Code
Enviar QR-Code por E-mail

R$ 23.801,00

Parcela
Cartão Débito

Unidas Locadora S.A.

check

Pagamento Quitado em 09/12/2026
(Antecipação)

Nº DO CARTÃO

<cartao>

Nº DO COMPROVANTE

-

CÓDIGO DE AUTORIZAÇÃO

582002

CÓDIGO DA TRANSAÇÃO

341478582

Opçoes administativas

R$ 8.500,00

Parcela
Pix

Unidas Locadora S.A.

check

Pagamento Quitado em 08/12/2026


DATA DE VENCIMENTO

11/12/2026

Exibir QR-Code
Enviar QR-Code por E-mail

Despachante

R$ 1.330,00

Nota Fiscal
description
NF -
Placa: CVI4H25
arrow_downward
Download DANFE
Número

-

Série

-

Status

-

Descrição

-

DADOS COMPLEMENTARES
edit

 -

description
NF 3955
Despachante
arrow_downward
Download DANFE
Número

3955

Série

1

Status

Autorizada

Descrição

-
`

const TOGGLES = [
  { label: 'Despachante incluso?', checked: true }, { label: 'Gratuito?', checked: false },
  { label: 'Garantia Estendida incluso?', checked: true }, { label: 'Gratuito?', checked: false },
  { label: 'Cotação Seguro Auto?', checked: true }, { label: 'Gratuito?', checked: true },
]

describe('parseFichaVenda', () => {
  const f = parseFichaVenda({ codigo: '464580', texto: TEXTO_VAUT, toggles: TOGGLES })

  it('cabeçalho e veículo', () => {
    expect(f.unidade).toBe('VAUT')
    expect(f.empresa).toBe('Unidas Locadora S.A.')
    expect(f.situacao).toBe('Aguardando Liberação Doc.')
    expect(f.emissao).toBe('2026-12-08')
    expect(f.vendedor).toBe('Dagoberto Ramos De Francisco')
    expect(f.aprovacao).toBeNull()
    expect(f.veiculo).toMatchObject({ placa: 'CVI4H25', modelo: 'Nivus Comfortline 200 TSI AT 1.0 4P', cor: 'Cinza', anoModelo: 2024, km: 28473 })
    expect(f.valor).toBe(97201)
    expect(f.chamada).toBe(105710)
    expect(f.cupom).toEqual({ codigo: 'GARAN3500KDEZ26', valor: 3500 })
  })

  it('cliente', () => {
    expect(f.cliente).toMatchObject({ nome: 'FULANO DE TAL', documento: '12345678909', celular: '(11) 91234-5678', email: 'fulano@example.com', nascimento: '1980-02-01' })
  })

  it('cliente com o título novo ("Comprador") ou com um título desconhecido', () => {
    const esperado = parseFichaVenda({ codigo: '464580', texto: TEXTO_VAUT }).cliente
    expect(esperado.nome).toBeTruthy()
    for (const titulo of ['Comprador', 'Outro Título']) {
      const texto = TEXTO_VAUT.replace('Cliente Pagador', titulo).replace('Cliente é o comprador', 'O pagador é o comprador')
      expect(parseFichaVenda({ codigo: '464580', texto }).cliente).toEqual(esperado)
    }
  })
  it('produtos agregados', () => {
    expect(f.produtos).toEqual([
      { nome: 'Despachante', incluso: true, gratuito: false },
      { nome: 'Garantia Estendida', incluso: true, gratuito: false },
      { nome: 'Cotação Seguro Auto', incluso: true, gratuito: true },
    ])
    expect(f.despachanteValor).toBe(1330)
  })

  it('parcelas', () => {
    expect(f.parcelas.map((p) => [p.tipo, p.valor, p.paraDespachante])).toEqual([
      ['TROCA', 35000, false], ['FINANCIAMENTO', 29900, false], ['PIX', 23801, false], ['CARTAO_DEBITO', 8500, false], ['PIX', 1330, true],
    ])
    const fin = f.parcelas[1]
    expect(fin.banco).toBe('Stellantis Financiamentos Soc de Cred Finan E Inve')
    expect(fin.taxaRetorno).toBe('R3')
    expect(fin.prestamista).toBe(1599)
    expect(f.parcelas[0].troca).toEqual({ placa: 'GER3883', modelo: 'HONDA/CIVIC LXL FLEX', parceiro: 'BANCI MULTIMARCAS - COMERCIO DE VEICULOS LTDA', cnpj: '14.099.462/0001-12' })
    expect(f.parcelas[3]).toMatchObject({ autorizacao: '582002', transacao: '341478582', antecipacao: true, quitadoEm: '2026-12-09' })
  })

  it('notas fiscais e etapas', () => {
    expect(f.notas).toEqual([
      { referencia: 'VEICULO', numero: null, serie: null, status: null },
      { referencia: 'DESPACHANTE', numero: '3955', serie: '1', status: 'Autorizada' },
    ])
    expect(f.etapas).toEqual([
      { etapa: 'Pend. Alçadas', em: '08/12/2026 16:45' },
      { etapa: 'Aguardando Documentação', em: '08/12/2026 17:00' },
    ])
  })

  it('valores da negociação batem com a ficha', () => {
    const r = resumoValores(f)
    expect(r).toMatchObject({ saleAmount: 97201, tradeValue: 35000, totalPayments: 62201, balance: 0, financedAmount: 29900, paymentType: 'MISTO', discountAmount: 8509, documentationFee: 1330, documentationPaidBy: 'CLIENTE', warrantyPaidBy: 'CLIENTE' })
  })

  it('serviços: despachante, garantia, seguro e prestamista', () => {
    expect(servicosDaFicha(f).map((s) => [s.name, s.value, s.kind])).toEqual([
      ['Despachante', 1330, 'DOCUMENTACAO'],
      ['Garantia: Garantia Estendida Unidas', 0, 'GARANTIA'],
      ['Cotação Seguro Auto', 0, 'SEGURO'],
      ['Seguro Prestamista', 1599, 'SEGURO'],
    ])
  })

  it('pagamentos sem a troca, com ids estáveis', () => {
    const p = pagamentosDaFicha(f)
    expect(p.map((x) => [x.type, x.value, x.status, x.externalId])).toEqual([
      ['FINANCIAMENTO', 29900, 'PENDENTE', 'UNIDAS:464580:p2'],
      ['PIX', 23801, 'CONFIRMADO', 'UNIDAS:464580:p3'],
      ['CARTAO_DEBITO', 8500, 'CONFIRMADO', 'UNIDAS:464580:p4'],
      ['PIX', 1330, 'CONFIRMADO', 'UNIDAS:464580:p5'],
    ])
    expect(p[0].addOns).toEqual({ taxaRetorno: 'R3', seguroPrestamista: 1599 })
  })

  it('financiamento sem prestamista ("Não possui seguro Prestamista") mantém valor e retorno', () => {
    const g = parseFichaVenda({ codigo: '464580', texto: TEXTO_VAUT.replace('Valor Seguro Prestamista: R$  1.599,00', 'Valor Seguro Prestamista: Não possui seguro Prestamista'), toggles: TOGGLES })
    const fin = g.parcelas.find((p) => p.tipo === 'FINANCIAMENTO')!
    expect(fin.valor).toBe(29900)
    expect(fin.taxaRetorno).toBe('R3')
    expect(fin.prestamista).toBeNull()
  })

  it('assinatura muda quando a situação muda', () => {
    const g = parseFichaVenda({ codigo: '464580', texto: TEXTO_VAUT.replace(/Aguardando Liberação Doc\./g, 'Pendente Emissão CRV'), toggles: TOGGLES })
    expect(assinatura(g)).not.toBe(assinatura(f))
    expect(assinatura(parseFichaVenda({ codigo: '464580', texto: TEXTO_VAUT, toggles: TOGGLES }))).toBe(assinatura(f))
  })
})

describe('situação → status', () => {
  it.each([
    ['Pend. Alçadas', 'AGUARDANDO_APROVACAO'], ['Aguardando Liberação Doc.', 'AGUARDANDO_DOCUMENTACAO'], ['Pend. Financeiro', 'AGUARDANDO_FINANCEIRO'],
    ['Aprovada', 'APROVADA'], ['Pendente Emissão CRV', 'APROVADA'], ['Pendente Transferencia', 'APROVADA'], ['CRV Entregue', 'FINALIZADA'],
    ['Cancelada', 'CANCELADA'], ['Reprovada', 'DESAPROVADA'],
  ])('%s', (s, st) => expect(statusDaSituacao(s)).toBe(st))
  it('final', () => {
    expect(situacaoFinal('Cancelada')).toBe(true)
    expect(situacaoFinal('CRV Entregue')).toBe(true)
    expect(situacaoFinal('Pendente Emissão CRV')).toBe(false)
  })
})

it('telChave', () => {
  expect(telChave('(11) 91234-5678')).toBe('11912345678')
  expect(telChave('+55 11 91234-5678')).toBe('11912345678')
  expect(telChave('123')).toBeNull()
})

describe('mesmoVendedor', () => {
  it('aceita o nome curto do AutoDrive contido no nome completo da Unidas', () => {
    expect(mesmoVendedor('Dagoberto Ramos', 'Dagoberto Ramos De Francisco')).toBe(true)
    expect(mesmoVendedor('DAGOBERTO RAMOS DE FRANCISCO', 'Dagoberto Ramos De Francisco')).toBe(true)
  })
  it('recusa outro vendedor, nome vazio ou só o primeiro nome', () => {
    expect(mesmoVendedor('Dagoberto Ramos', 'Gilmar Ramos Ferreira')).toBe(false)
    expect(mesmoVendedor('Dagoberto Ramos', 'Dagoberto Silva')).toBe(false)
    expect(mesmoVendedor('Dagoberto', 'Dagoberto Ramos')).toBe(false)
    expect(mesmoVendedor('Dagoberto Ramos', null)).toBe(false)
  })
})

describe('faturamentoDaFicha', () => {
  const base = { liberacaoFinanceira: '2026-11-20', emissao: '2026-11-18' }
  const etapas = [
    { etapa: 'Aprovada', em: '20/11/2026 10:00' },
    { etapa: 'Pendente Emissão NF', em: '20/11/2026 11:00' },
    { etapa: 'Pendente Emissao CRV', em: '02/12/2026 09:30' },
  ]
  it('NF do veículo autorizada (100) = faturada, na data da etapa seguinte à emissão da NF', () => {
    const r = faturamentoDaFicha({ ...base, etapas, notas: [{ referencia: 'VEICULO', numero: '000033179', serie: '1', status: '100' }] })
    expect(r.faturada).toBe(true)
    expect(r.nf).toBe('000033179')
    expect(r.em?.toISOString()).toBe('2026-12-02T12:30:00.000Z')
  })
  it('sem número ou status diferente de 100 = não faturada', () => {
    expect(faturamentoDaFicha({ ...base, etapas, notas: [{ referencia: 'VEICULO', numero: null, serie: null, status: null }] }).faturada).toBe(false)
    expect(faturamentoDaFicha({ ...base, etapas, notas: [{ referencia: 'VEICULO', numero: '123', serie: '1', status: '101' }] }).faturada).toBe(false)
    expect(faturamentoDaFicha({ ...base, etapas, notas: [{ referencia: 'DESPACHANTE', numero: '3728', serie: '1', status: '100' }] }).faturada).toBe(false)
  })
  it('faturada ainda parada em "Pendente Emissão NF" usa a liberação financeira', () => {
    const r = faturamentoDaFicha({ ...base, etapas: etapas.slice(0, 2), notas: [{ referencia: 'VEICULO', numero: '9', serie: '1', status: '100' }] })
    expect(r.faturada).toBe(true)
    expect(r.em?.toISOString()).toBe('2026-11-20T15:00:00.000Z')
  })
})

describe('dataDaVenda', () => {
  const etapas = [
    { etapa: 'Aprovada', em: '30/11/2026 19:15' }, { etapa: 'Pendente Emissão NF', em: '30/11/2026 19:15' }, { etapa: 'Pendente Emissão CRV', em: '30/11/2026 19:18' },
  ] as Parameters<typeof dataDaVenda>[0]['etapas']
  const base = { liberacaoFinanceira: '2026-12-01', emissao: '2026-11-25' }
  it('aprovada à noite no fim do mês fica no mês certo (liberação vem com o dia seguinte)', () => {
    const nf = [{ referencia: 'VEICULO', numero: '000033928', serie: '1', status: '100' }] as Parameters<typeof dataDaVenda>[0]['notas']
    expect(dataDaVenda({ ...base, etapas, notas: nf })!.toISOString()).toBe('2026-11-30T22:18:00.000Z')
    expect(dataDaVenda({ ...base, etapas: etapas.slice(0, 2), notas: [] })!.toISOString()).toBe('2026-11-30T22:15:00.000Z')
  })
  it('sem etapas usa a liberação financeira', () => {
    expect(dataDaVenda({ ...base, etapas: [], notas: [] })!.toISOString()).toBe('2026-12-01T15:00:00.000Z')
  })
})

describe('statusDaFicha (faturada = finalizada)', () => {
  const nf = (status: string | null) => ({ situacao: 'Pendente Emissão CRV', emissao: null, liberacaoFinanceira: null, etapas: [], notas: [{ referencia: 'VEICULO', numero: '123', serie: '1', status }] })
  it('NF autorizada finaliza mesmo antes do CRV; a leitura continua até o CRV', () => {
    expect(statusDaFicha(nf('100'))).toBe('FINALIZADA')
    expect(situacaoFinal('Pendente Emissão CRV')).toBe(false)
  })
  it('sem NF autorizada segue a situação; cancelada continua cancelada', () => {
    expect(statusDaFicha(nf(null))).toBe('APROVADA')
    expect(statusDaFicha({ ...nf('100'), situacao: 'Cancelada' })).toBe('CANCELADA')
  })
})
