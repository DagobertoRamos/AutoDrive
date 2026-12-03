// =============================================================================
// Link do WhatsApp a partir de um telefone brasileiro como vem no CRM:
// "+ 55 (11) 9 6330-1201", "(11) 98246-4639", "11996218783"...
// Celular abre o app do WhatsApp; computador abre o WhatsApp Web/Desktop.
// =============================================================================

/** Dígitos com DDI 55, ou null se não der para formar um número válido. */
export function whatsappNumber(raw: string | null | undefined): string | null {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (!d) return null
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length > 11 && d.startsWith('0')) d = d.replace(/^0+/, '')
  if (d.length === 10 || d.length === 11) d = `55${d}`
  return /^55\d{10,11}$/.test(d) ? d : null
}

export function whatsappHref(raw: string | null | undefined, message?: string | null): string | null {
  const n = whatsappNumber(raw)
  if (!n) return null
  return `https://wa.me/${n}${message ? `?text=${encodeURIComponent(message)}` : ''}`
}
