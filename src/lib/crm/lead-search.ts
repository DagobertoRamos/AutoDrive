// Busca de leads: nome, CPF/CNPJ, telefone, e-mail, nº do lead, código externo
// (Unidas/AutoConf), carro de interesse ou de troca, placa, origem e observações.
// Devolve só os ids; o escopo do usuário e os filtros continuam no where da rota.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseLeadSearch } from './lead-search-core'

// Maiúsculas também: o lower() do Postgres pode não baixar letra acentuada.
const FROM = 'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ'
const TO = 'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'

/** ids encontrados; `exact` = nº do lead ou código idêntico ao digitado. null = nada digitado. */
export async function searchLeadIds(tenantId: string, raw: string | null | undefined): Promise<{ ids: string[]; exact: Set<string> } | null> {
  const q = parseLeadSearch(raw)
  if (!q) return null

  let match: Prisma.Sql
  let exact = Prisma.sql`false`
  if (q.kind === 'number') {
    exact = Prisma.sql`("leadNumber" = ${q.leadNumber}::int OR ${q.digits} = ANY(codes))`
    const or = [exact]
    if (!q.onlyNumber) {
      or.push(Prisma.sql`strpos(car, ${q.digits}) > 0`)
      if (q.digits.length >= 4) or.push(Prisma.sql`strpos(nums, ${q.digits}) > 0`)
      if (q.phone) or.push(Prisma.sql`strpos(phones, ${q.phone}) > 0`)
      // CPF completo: acha também o lead sem cadastro ligado, pelo telefone do cliente.
      if (q.digits.length === 11 || q.digits.length === 14) {
        or.push(Prisma.sql`EXISTS (
          SELECT 1 FROM customers c2 WHERE c2."tenantId" = ${tenantId}
            AND regexp_replace(coalesce(c2.cpf, ''), '\\D', '', 'g') = ${q.digits}
            AND length(regexp_replace(coalesce(c2.phone, ''), '\\D', '', 'g')) >= 8
            AND strpos(phones, right(regexp_replace(c2.phone, '\\D', '', 'g'), 8)) > 0)`)
      }
    }
    match = Prisma.join(or, ' OR ')
  } else {
    match = Prisma.join(q.words.map((w) => Prisma.sql`(strpos(txt, ${w}) > 0 OR strpos(car, ${w}) > 0 OR strpos(nums, ${w}) > 0)`), ' AND ')
  }

  const fold = (v: Prisma.Sql) => Prisma.sql`regexp_replace(translate(lower(${v}), ${FROM}, ${TO}), '[-./()+]', '', 'g')`
  const digits = (v: Prisma.Sql) => Prisma.sql`regexp_replace(coalesce(${v}, ''), '\\D', '', 'g')`

  const rows = await prisma.$queryRaw<{ id: string; exact: boolean | null }[]>`
    WITH base AS (
      SELECT l.id, l."leadNumber",
        ARRAY[l.metadata->>'unidasLeadId', l.metadata->>'externalLeadId', l.metadata->>'externalId'] AS codes,
        ${fold(Prisma.sql`concat_ws(' ', l.name, l.email, l.source, l.notes, c.name, c.email)`)} AS txt,
        ${fold(Prisma.sql`concat_ws(' ', l.metadata->>'veiculo', l.metadata->>'vehicleInterest', l.metadata->>'lastReturnVehicle', l.metadata->>'placa',
          v.brand, v.model, v.version, v.year, v."modelYear", v.plate, iv.label)`)} AS car,
        concat_ws(' ', ${digits(Prisma.sql`l.phone`)}, ${digits(Prisma.sql`c.phone`)}) AS phones,
        concat_ws(' ', ${digits(Prisma.sql`l.phone`)}, ${digits(Prisma.sql`c.phone`)}, ${digits(Prisma.sql`c.cpf`)}, ${digits(Prisma.sql`l.metadata->>'cpf'`)},
          l."leadNumber", l.metadata->>'unidasLeadId', l.metadata->>'externalLeadId', l.metadata->>'externalId') AS nums
      FROM marketing_leads l
      LEFT JOIN deals d ON d.id = l."convertedDealId" AND d."tenantId" = l."tenantId"
      LEFT JOIN customers c ON c.id = coalesce(l."customerId", d."customerId") AND c."tenantId" = l."tenantId"
      LEFT JOIN vehicles v ON v.id = l."vehicleId" AND v."tenantId" = l."tenantId"
      LEFT JOIN LATERAL (
        SELECT string_agg(concat_ws(' ', x.brand, x.model, x.version, x.year, x.plate), ' ') AS label
        FROM crm_lead_vehicles x WHERE x."tenantId" = l."tenantId" AND x."leadId" = l.id AND x."removedAt" IS NULL
      ) iv ON true
      WHERE l."tenantId" = ${tenantId} AND l."deletedAt" IS NULL
    )
    SELECT id, (${exact}) AS exact FROM base WHERE ${match}`
  return { ids: rows.map((r) => r.id), exact: new Set(rows.filter((r) => r.exact).map((r) => r.id)) }
}
