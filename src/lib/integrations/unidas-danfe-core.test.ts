import { describe, expect, it } from 'vitest'
import { danfeMarcador, nomeArquivoDanfe, normNumeroNf, notasSemDanfe, numeroDoMarcador, parecePdf, urlDanfeValida } from './unidas-danfe-core'

describe('DANFE da Ficha Única', () => {
  it('compara número com e sem zeros à esquerda', () => {
    expect(normNumeroNf('000012345')).toBe('12345')
    expect(normNumeroNf('0')).toBe('0')
    expect(numeroDoMarcador(`NF do veículo ${danfeMarcador('000012345')}`)).toBe('12345')
    expect(numeroDoMarcador('comprovante qualquer')).toBeNull()
  })

  it('só as notas autorizadas que ainda não têm PDF', () => {
    const notas = [
      { referencia: 'VEICULO', numero: '000012345', serie: '001', status: '100' },
      { referencia: 'DESPACHANTE', numero: '777', serie: '1', status: '100' },
      { referencia: 'VEICULO', numero: null, serie: null, status: null },
      { referencia: 'Sinal', numero: '000099', serie: '000', status: 'Rejeitada' },
    ]
    expect(notasSemDanfe(notas, []).map((n) => n.numero)).toEqual(['000012345', '777'])
    expect(notasSemDanfe(notas, ['12345']).map((n) => n.numero)).toEqual(['777'])
    expect(notasSemDanfe(null, [])).toEqual([])
  })

  it('aceita só link HTTPS do Azure Blob', () => {
    expect(urlDanfeValida('https://contaexemplo.blob.core.windows.net/notas/abc.pdf?sv=1&sig=x')).toBe(true)
    expect(urlDanfeValida('http://contaexemplo.blob.core.windows.net/notas/abc.pdf')).toBe(false)
    expect(urlDanfeValida('https://blob.core.windows.net.evil.com/x.pdf')).toBe(false)
    expect(urlDanfeValida('https://user:pw@conta.blob.core.windows.net/x.pdf')).toBe(false)
    expect(urlDanfeValida('https://127.0.0.1/x')).toBe(false)
    expect(urlDanfeValida('lixo')).toBe(false)
  })

  it('nome do arquivo e detecção de PDF', () => {
    expect(nomeArquivoDanfe('000012345', 'VEICULO')).toBe('NF_000012345_veiculo.pdf')
    expect(nomeArquivoDanfe('777', 'OUTRA')).toBe('NF_777.pdf')
    const pdf = new Uint8Array(200); pdf.set([0x25, 0x50, 0x44, 0x46])
    expect(parecePdf(pdf)).toBe(true)
    expect(parecePdf(new Uint8Array(200))).toBe(false)
  })
})
