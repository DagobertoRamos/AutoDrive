// =============================================================================
// POST /api/integrations/fipe/resolve
//   body { vehicleType, brand, model, version?, modelYear, fuel? }
// Acha a versão FIPE que existe no ano do carro quando o modelo escolhido na
// tela não tem preço nesse ano (ex.: "ONIX HATCH LT 1.0 12V" só de 2020 em
// diante). Mesma busca do preenchimento automático da avaliação.
// Resposta: { status: 'found', fipe } | { status: 'choose', options } | { status: 'not_found', reason }
// =============================================================================

import { NextRequest, NextResponse } from 'next/server'
import { getServerAuthSession } from '@/lib/auth'
import { resolveFipe } from '@/lib/evaluation/fipe-resolve'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const session = await getServerAuthSession()
  if (!session) return NextResponse.json({ ok: false, error: 'Não autenticado.' }, { status: 401 })

  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null)
  const year = Number(b.modelYear)
  try {
    const r = await resolveFipe({
      vehicleType: str(b.vehicleType),
      brand:       str(b.brand),
      model:       str(b.model),
      version:     str(b.version),
      modelYear:   Number.isInteger(year) && year > 1900 && year < 2100 ? year : null,
      fuel:        str(b.fuel),
    })
    return NextResponse.json(r)
  } catch {
    return NextResponse.json({ status: 'not_found', reason: 'Catálogo FIPE indisponível.' })
  }
}
