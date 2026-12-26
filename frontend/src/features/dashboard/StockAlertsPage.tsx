import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { StockAlertKind, StockAlerts } from '../../api/types'
import { qty } from '../../money'

const titles: Record<StockAlertKind, string> = {
  out: 'Out of stock',
  low: 'Below reorder level',
  unset: 'Reorder levels to set',
}

export function StockAlertsPage({ initialKind, onBack, onOpenArticle, onRestock }: {
  initialKind: StockAlertKind
  onBack: () => void
  onOpenArticle: (variantId: number) => void
  onRestock: (variantId: number) => void
}) {
  const [kind, setKind] = useState(initialKind)
  const [page, setPage] = useState(0)
  const [data, setData] = useState<StockAlerts | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setData(null)
    api.stockAlerts(kind, page).then(result => {
      if (!cancelled) { setData(result); setError(null) }
    }).catch((e: Error) => { if (!cancelled) setError(e.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [kind, page])

  return <div className="page">
    <header className="page-head"><button type="button" className="link" onClick={onBack}>← Dashboard</button><h1>Stock attention</h1><p className="muted">Active article variants at the shop location. Review which items you intend to keep selling.</p></header>
    <section className="card">
      <div className="segmented stock-alert-tabs" aria-label="Stock attention category">
        {(['out', 'low', 'unset'] as const).map(option => <button type="button" key={option} className={`seg ${kind === option ? 'on' : ''}`} onClick={() => { setKind(option); setPage(0) }}>{titles[option]}</button>)}
      </div>
      <div className="list-head"><h2 className="section-title">{titles[kind]} <span className="count">{data?.total ?? '…'}</span></h2>{loading && <span className="muted small">Updating…</span>}</div>
      {error && <div className="banner err">Could not load articles: {error}</div>}
      {!loading && !error && data?.items.length === 0 && <p className="muted">No articles in this category.</p>}
      {data && data.items.length > 0 && <div className="table-scroll"><table><thead><tr><th>Article</th><th>Colour / size</th><th className="r">On hand</th><th className="r">Alert at</th><th></th></tr></thead><tbody>{data.items.map(item => <tr key={item.variantId}><td><button type="button" className="code-link" onClick={() => onOpenArticle(item.variantId)}>{item.articleCode}</button><small className="block muted">{item.description}</small></td><td>{item.colour} · {item.size}</td><td className="r num">{qty(item.quantity)}</td><td className="r num">{item.reorderLevel > 0 ? qty(item.reorderLevel) : 'Not set'}</td><td className="r"><button type="button" className="ghost small-btn" onClick={() => kind === 'unset' ? onOpenArticle(item.variantId) : onRestock(item.variantId)}>{kind === 'unset' ? 'Set alert' : 'Restock'}</button></td></tr>)}</tbody></table></div>}
      <div className="article-pagination"><span className="muted small">{data?.total ? `${page * 50 + 1}–${Math.min((page + 1) * 50, data.total)} of ${data.total}` : '0 articles'}</span><div className="row-actions"><button type="button" className="ghost small-btn" disabled={page === 0 || loading} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" className="ghost small-btn" disabled={loading || (page + 1) * 50 >= (data?.total ?? 0)} onClick={() => setPage(value => value + 1)}>Next</button></div></div>
    </section>
  </div>
}
