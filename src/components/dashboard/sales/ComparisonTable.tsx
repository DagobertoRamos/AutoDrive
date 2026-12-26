// Os números do comparativo em tabela: um produto por linha.
import type { SalesDashboard } from '@/lib/sales/dashboard'
import { METRIC_LABEL, type SalesMetric } from '@/lib/sales/metrics-core'
import { Delta } from './Delta'

export function ComparisonTable({ data: c, metrics }: { data: SalesDashboard['comparison']; metrics: SalesMetric[] }) {
  const years = c.granularity === 'year'
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-right text-xs font-semibold text-gray-500">
            <th className="py-2 pr-3 text-left">Produto</th>
            {years
              ? c.buckets.map((b) => <th key={b.label} className="px-3 py-2">{b.label}</th>)
              : <><th className="px-3 py-2">{c.curLabel}</th><th className="px-3 py-2">{c.prevLabel} até o mesmo ponto</th><th className="px-3 py-2">{c.prevLabel} total</th><th className="py-2 pl-3">Diferença</th></>}
          </tr>
        </thead>
        <tbody className="tabular-nums text-gray-700">
          {metrics.map((m) => (
            <tr key={m} className="border-b border-gray-100 text-right last:border-0">
              <td className="py-2 pr-3 text-left font-medium text-gray-800">{METRIC_LABEL[m]}</td>
              {years
                ? c.buckets.map((b) => <td key={b.label} className="px-3 py-2">{b.cur[m]}</td>)
                : <>
                    <td className="px-3 py-2 font-semibold text-gray-900">{c.cur[m]}</td>
                    <td className="px-3 py-2">{c.prevToDate?.[m] ?? 0}</td>
                    <td className="px-3 py-2">{c.prev?.[m] ?? 0}</td>
                    <td className="py-2 pl-3"><Delta value={c.cur[m]} base={c.prevToDate?.[m] ?? 0} /></td>
                  </>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
