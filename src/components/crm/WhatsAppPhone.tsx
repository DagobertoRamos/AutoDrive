'use client'
// Telefone clicável: abre a conversa no WhatsApp (app no celular, WhatsApp
// Web/Desktop no computador). Sem número válido, mostra só o texto.
import { MessageCircle } from 'lucide-react'
import { whatsappHref } from '@/lib/crm/whatsapp-link'
import { cn } from '@/lib/utils'

export function WhatsAppPhone({ phone, className, iconSize = 12, message }: { phone: string | null | undefined; className?: string; iconSize?: number; message?: string }) {
  if (!phone) return <span className={className}>—</span>
  const href = whatsappHref(phone, message)
  if (!href) return <span className={className}>{phone}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title="Abrir conversa no WhatsApp"
      className={cn('inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-400', className)}
    >
      <MessageCircle size={iconSize} className="shrink-0" aria-hidden />
      <span className="truncate">{phone}</span>
    </a>
  )
}
