import { describe, expect, it } from 'vitest'
import { whatsappHref, whatsappNumber } from '@/lib/crm/whatsapp-link'

describe('whatsappNumber', () => {
  it('aceita os formatos do CRM', () => {
    expect(whatsappNumber('+ 55 (11) 9 6330-1201')).toBe('5511963301201')
    expect(whatsappNumber('(11) 98246-4639')).toBe('5511982464639')
    expect(whatsappNumber('11996218783')).toBe('5511996218783')
    expect(whatsappNumber('(11) 5980-5433')).toBe('551159805433')
  })
  it('recusa lixo', () => {
    expect(whatsappNumber('')).toBe(null)
    expect(whatsappNumber('123')).toBe(null)
    expect(whatsappNumber(null)).toBe(null)
  })
  it('monta o link com mensagem opcional', () => {
    expect(whatsappHref('(11) 98246-4639')).toBe('https://wa.me/5511982464639')
    expect(whatsappHref('(11) 98246-4639', 'Olá!')).toBe('https://wa.me/5511982464639?text=Ol%C3%A1!')
  })
})
