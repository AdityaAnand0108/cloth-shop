import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { BillSummary, DashboardReport, StockAlertKind } from '../../api/types'
import { useCart } from '../cart/CartContext'
import { qty, rupees, dateTime } from '../../money'

type Props = {
  userName: string
  userImage?: string | null
  onSignOut?: () => void
  onAdd: () => void
  onViewArticles: () => void
  onOpenCart: () => void
  onOpenBill: (billId: number) => void
  onViewBills: (from: string, to: string) => void
  onReceiveStock: () => void
  onRestockArticle: (variantId: number) => void
  onViewStockAlerts: (kind: StockAlertKind) => void
  onOpenArticle: (variantId: number) => void
}

function shopToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function daysBefore(date: string, days: number) {
  const parsed = new Date(`${date}T00:00:00Z`)
  parsed.setUTCDate(parsed.getUTCDate() - days)
  return parsed.toISOString().slice(0, 10)
}

function displayDate(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  const parts = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
    .formatToParts(new Date(Date.UTC(year, month - 1, day, 12)))
  return ['day', 'month', 'year'].map(type => parts.find(part => part.type === type)?.value ?? '').join(' - ')
}

function DatePicker({ label, value, min, max, onChange }: {
  label: string; value: string; min?: string; max?: string; onChange: (value: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <label className="field date-picker-field">
      <span>{label}</span>
      <span className="date-picker-control">
        <span className="date-picker-value">{displayDate(value)}</span>
        <button type="button" className="date-picker-trigger" aria-label={`Choose ${label.toLowerCase()} date`} onClick={() => inputRef.current?.showPicker()}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9h17"/></svg>
        </button>
        <input ref={inputRef} type="date" tabIndex={-1} aria-label={`${label} date`} value={value} min={min} max={max} onChange={event => onChange(event.target.value)} />
      </span>
    </label>
  )
}

export function DashboardPage({ userName, userImage, onSignOut, onAdd, onViewArticles, onOpenCart, onOpenBill,
  onViewBills, onReceiveStock, onRestockArticle, onViewStockAlerts, onOpenArticle }: Props) {
  const cart = useCart()
  const [report, setReport] = useState<DashboardReport | null>(null)
  const [today] = useState(shopToday)
  const [from, setFrom] = useState(shopToday)
  const [to, setTo] = useState(shopToday)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [revision, setRevision] = useState(0)
  const [stockView, setStockView] = useState<'out' | 'low'>('out')
  const [showAllSlow, setShowAllSlow] = useState(false)
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false
    setLoading(true)
    api.dashboardReport(from, to, controller.signal)
      .then(analytics => {
        if (cancelled) return
        setReport(analytics); setLoadedAt(new Date()); setError(null)
      })
      .catch((e: Error) => {
        if (!cancelled) {
          const message = e.message.includes('PreparedStatementCallback') || e.message.includes('bad SQL grammar')
            ? 'The dashboard could not read its report data. Refresh the page; if this continues, contact support.'
            : e.message
          setError(message)
        }
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; controller.abort() }
  }, [from, to, revision])

  const range = (days: number) => { setFrom(daysBefore(today, days - 1)); setTo(today) }
  const maxPayment = Math.max(1, ...(report?.paymentBreakdown.map(x => x.total) ?? [1]))
  const topQuantity = Math.max(1, ...(report?.topSellers.map(x => x.quantity) ?? [1]))
  const trend = report ? trendDays(report) : []
  const peakTrend = Math.max(1, ...(report?.salesTrend.map(x => x.netSales) ?? [1]))
  const trendLabelEvery = Math.max(1, Math.ceil(trend.length / 7))

  async function exportWorkbook() {
    if (!report) return
    setExporting(true); setError(null)
    try {
      const XLSX = await import('xlsx')
      const inventory = []
      let page = 0
      let total = 0
      do {
        const result = await api.listArticles({}, undefined, page++, 100, 'RELEVANCE', false)
        inventory.push(...result.content.map(item => ({
          'Article code': item.articleCode, Type: item.articleType, Brand: item.brand,
          Material: item.material, Colour: item.colour, Size: item.size,
          'Quantity on hand': item.qtyOnHand, 'Average cost': item.avgCost,
          'Last buying price': item.lastBuyingPrice, 'Selling price': item.sellingPrice,
        })))
        total = result.totalElements
      } while (inventory.length < total)

      const bills: BillSummary[] = []
      let billPage = 0
      let billTotal = 0
      do {
        const result = await api.allBills('', billPage++, 100, report.from, report.to)
        bills.push(...result.content)
        billTotal = result.totalElements
      } while (bills.length < billTotal)

      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
        ['Store report', 'BFlex'], ['From', report.from], ['To', report.to],
        ['Bills', report.sales.billCount], ['Returns', report.sales.returnCount],
        ['Net sales', report.sales.takings], ['Profit', report.sales.profit],
        ['Pieces sold', report.sales.itemCount], ['Discounts', report.sales.discountGiven],
        ['Inventory variants', report.inventory.variantCount], ['Units on hand', report.inventory.unitsOnHand],
        ['Stock at cost', report.inventory.stockAtCost], ['Low stock', report.inventory.lowStockCount],
      ]), 'Overview')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(inventory), 'Inventory')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.lowStock), 'Low stock')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.outOfStock), 'Out of stock')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.salesTrend), 'Sales trend')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.topSellers), 'Top sellers')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.slowMovers), 'Slow movers')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(report.paymentBreakdown), 'Payments')
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(bills), 'Bills in period')
      XLSX.writeFile(workbook, `bflex-shop-report-${to}.xlsx`)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not prepare the report workbook.') }
    finally { setExporting(false) }
  }

  return (
    <div className="page dashboard-page">
      <header className="page-head dashboard-head">
        <div><h1>Overview</h1><p className="muted">Sales, stock, and the next actions for your shop</p></div>
        <div className="dashboard-tools">
        <div className="dashboard-range">
          <div className="segmented" aria-label="Report range">
            <button type="button" className={`seg ${from === today && to === today ? 'on' : ''}`} onClick={() => { setFrom(today); setTo(today) }}>Today</button>
            <button type="button" className={`seg ${from === daysBefore(today, 6) && to === today ? 'on' : ''}`} onClick={() => range(7)}>7 days</button>
            <button type="button" className={`seg ${from === daysBefore(today, 29) && to === today ? 'on' : ''}`} onClick={() => range(30)}>30 days</button>
          </div>
          <DatePicker label="From" value={from} max={to} onChange={setFrom} />
          <DatePicker label="To" value={to} min={from} max={today} onChange={setTo} />
        </div>
        <details className="account-menu">
          <summary aria-label={`Account menu for ${userName}`} title={userName}>
            {userImage ? <img src={userImage} alt="" /> : <span>{userName.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</span>}
          </summary>
          <div className="account-popover"><span className="account-name">{userName}</span>{onSignOut && <button type="button" onClick={onSignOut}>Sign out</button>}</div>
        </details>
        </div>
      </header>

      <section className="dashboard-action-card" aria-label="Quick actions">
        <div className="actions dashboard-actions">
          <button type="button" className="primary big" onClick={onViewArticles}>Sell — find an article</button>
          {cart.count > 0 && <button type="button" onClick={onOpenCart}>Cart ({cart.count})</button>}
          <button type="button" onClick={onReceiveStock}>Receive stock</button>
          <button type="button" onClick={onAdd}>Add article</button>
        </div>
      </section>

      {error && <div className="banner err">Could not load this report: {error} <button type="button" className="ghost" onClick={() => setRevision(n => n + 1)}>Retry</button></div>}
      {loading && report && <div className="banner dashboard-updating" role="status">Updating report for {displayDate(from)} – {displayDate(to)}… Displaying the last loaded figures until it finishes.</div>}
      {error && report && <div className="banner dashboard-updating" role="status">Figures below are from the last successful load: {displayDate(report.from)} – {displayDate(report.to)}.</div>}
      {loading && !report && <section className="card"><p className="muted">Loading shop overview…</p></section>}
      {report && (
        <>
          <section className="card dashboard-section">
            <div className="list-head sales-overview-head"><div><h2 className="section-title">Sales overview</h2><span className="date-chip">{report.from === report.to ? displayDate(report.to) : `${displayDate(report.from)} – ${displayDate(report.to)}`}</span></div><span className="muted small">{qty(report.sales.returnCount)} returns{loadedAt ? ` · Updated ${loadedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''}</span></div>
            <div className="dashboard-primary-stats">
              <button type="button" className="dashboard-kpi" onClick={() => onViewBills(report.from, report.to)}><span>Net sales</span><strong>{rupees(report.sales.takings)}</strong><small>{comparison(report.sales.takings, report.previousNetSales)} vs previous period</small></button>
              <div className="dashboard-kpi"><span>Estimated profit</span><strong className={report.sales.profit < 0 ? 'bad' : ''}>{rupees(report.sales.profit)}</strong><small>{report.sales.estimatedProfitBills ? `${qty(report.sales.estimatedProfitBills)} bills use estimated cost` : 'Costs recorded at sale'}</small><details className="dashboard-kpi-info"><summary>How calculated?</summary><p>Sales minus recorded item costs, adjusted for returns. Some bills may use estimated cost.</p></details></div>
              <button type="button" className="dashboard-kpi" onClick={() => onViewBills(report.from, report.to)}><span>Bills</span><strong>{qty(report.sales.billCount)}</strong><small>{comparison(report.sales.billCount, report.previousBillCount)} vs previous period</small></button>
              <div className="dashboard-kpi"><span>Pieces sold</span><strong>{qty(report.sales.itemCount)}</strong><small>After returns</small></div>
            </div>
            <div className="dashboard-secondary-stats"><span>Average bill <b>{rupees(report.sales.billCount ? report.sales.takings / report.sales.billCount : 0)}</b></span><span>Discounts given <b>{rupees(report.sales.discountGiven)}</b></span><span>Previous period <b>{displayDate(daysBefore(report.from, daysBetween(report.from, report.to) + 1))} – {displayDate(daysBefore(report.from, 1))}</b></span></div>
          </section>

          <div className="dashboard-two-col dashboard-priority-grid">
            <section className="card dashboard-section">
              <div className="list-head"><div><h2 className="section-title">Needs attention</h2><p className="muted small">Current active articles · check which items you intend to replenish</p></div></div>
              <div className="dashboard-alert-totals">
                <button type="button" className={stockView === 'out' ? 'selected' : ''} onClick={() => setStockView('out')}><strong>{qty(report.inventory.outOfStockCount)}</strong><span>Out of stock</span></button>
                <button type="button" className={stockView === 'low' ? 'selected' : ''} onClick={() => setStockView('low')}><strong>{qty(report.inventory.lowStockCount)}</strong><span>Below reorder level</span></button>
              </div>
              {(stockView === 'out' ? report.outOfStock : report.lowStock).length === 0 ? <p className="muted small">No {stockView === 'out' ? 'out-of-stock' : 'low-stock'} articles to show.</p> : <div className="dashboard-alert-list">{(stockView === 'out' ? report.outOfStock : report.lowStock).slice(0, 5).map(item => <div className="dashboard-alert-row" key={item.variantId}><button type="button" className="code-link" onClick={() => onOpenArticle(item.variantId)}>{item.articleCode}<small>{item.colour} · {item.size}</small></button><span>{qty(item.quantity)} on hand</span><button type="button" className="ghost small-btn" onClick={() => onRestockArticle(item.variantId)}>Restock</button></div>)}</div>}
              {(stockView === 'out' ? report.inventory.outOfStockCount : report.inventory.lowStockCount) > 0 && <button type="button" className="link" onClick={() => onViewStockAlerts(stockView)}>View all {stockView === 'out' ? 'out-of-stock' : 'low-stock'} articles</button>}
              {report.inventory.missingReorderLevelCount > 0 && <p className="dashboard-setup-note muted small"><button type="button" className="link" onClick={() => onViewStockAlerts('unset')}>{qty(report.inventory.missingReorderLevelCount)} active variants have no reorder level</button>. Set a level on article details to receive low-stock alerts.</p>}
            </section>
            <section className="card dashboard-section">
              <div className="list-head"><h2 className="section-title">Sales trend</h2><span className="muted small">Selected period</span></div>
              {report.salesTrend.length === 0 ? <div className="dashboard-empty"><p className="muted">No sales in this period.</p><button type="button" className="ghost small-btn" onClick={() => range(7)}>View last 7 days</button>{report.lastSaleDate && <small className="muted">Last sale: {displayDate(report.lastSaleDate)}</small>}</div> : <div className="dashboard-trend" role="img" aria-label={`Daily net sales from ${displayDate(report.from)} to ${displayDate(report.to)}`}>
                {trend.map((point, index) => <div className="dashboard-trend-day" key={point.date} title={`${displayDate(point.date)}: ${rupees(point.value)}`}><span className="dashboard-trend-bar" style={{ height: `${Math.max(point.value ? 8 : 2, Math.max(0, point.value) / peakTrend * 100)}%` }} /><small>{index % trendLabelEvery === 0 || index === trend.length - 1 ? point.date.slice(5) : ''}</small></div>)}
              </div>}
            </section>
          </div>

          <div className="dashboard-two-col">
            <section className="card dashboard-section">
              <div className="list-head"><h2 className="section-title">Recent bills</h2><button type="button" className="link" onClick={() => onViewBills(report.from, report.to)}>View all bills</button></div>
              {report.recentBills.length === 0 ? <div className="dashboard-empty"><p className="muted">No bills in this period.</p><button type="button" className="ghost small-btn" onClick={() => range(7)}>View last 7 days</button></div> : <div className="table-scroll"><table><thead><tr><th>Bill</th><th>Date</th><th>Customer</th><th className="r">Total</th></tr></thead><tbody>{report.recentBills.map(b => <tr key={b.id}><td><button type="button" className="code-link" onClick={() => onOpenBill(b.id)}>{b.billNo}</button></td><td>{dateTime(b.createdAt)}</td><td>{b.customerName ?? 'Walk-in'}</td><td className="r num">{rupees(b.total)}</td></tr>)}</tbody></table></div>}
            </section>
            <section className="card dashboard-section">
              <div className="list-head"><h2 className="section-title">Best sellers</h2><span className="muted small">Selected period</span></div>
              {report.topSellers.length === 0 ? <p className="muted">Sales will appear here as bills are recorded.</p> : report.topSellers.slice(0, 5).map(item => <button type="button" className="rank-row" key={item.variantId} onClick={() => onOpenArticle(item.variantId)}><span><strong>{item.articleCode}</strong><small>{item.description} · {item.colour} · {item.size}</small></span><span className="rank-bar"><i style={{ width: `${Math.max(4, item.quantity / topQuantity * 100)}%` }} /></span><b>{qty(item.quantity)} pcs</b></button>)}
            </section>
          </div>

          <div className="dashboard-two-col">
            <section className="card dashboard-section">
              <div className="list-head"><h2 className="section-title">Current stock position</h2><span className="muted small">Live inventory · independent of sales dates</span></div>
              <div className="dashboard-stock-stats"><Stat label="Active variants" value={qty(report.inventory.variantCount)} /><Stat label="Pieces on hand" value={qty(report.inventory.unitsOnHand)} /><Stat label="Stock at cost" value={rupees(report.inventory.stockAtCost)} hint="Current average cost" /></div>
            </section>
            <section className="card dashboard-section">
              <div className="list-head"><h2 className="section-title">Payment mix</h2><span className="muted small">Selected period</span></div>
              {report.paymentBreakdown.length === 0 ? <p className="muted small">No payments in this period.</p> : report.paymentBreakdown.map(item => <div className="metric-bar-row" key={item.paymentMode}><span>{item.paymentMode}</span><div className="metric-track"><i style={{ width: `${Math.max(3, Math.max(0, item.total) / maxPayment * 100)}%` }} /></div><strong>{rupees(item.total)}</strong></div>)}
            </section>
          </div>
          <section className="card dashboard-section dashboard-aging">
            <div className="list-head"><div><h2 className="section-title">Inventory review</h2><p className="muted small">Articles first received longest ago with stock on hand. Receipt age describes the article, not the age of its remaining pieces.</p></div>{report.slowMovers.length > 4 && <button type="button" className="link" onClick={() => setShowAllSlow(value => !value)}>{showAllSlow ? 'Show fewer' : `Show all ${report.slowMovers.length}`}</button>}</div>
            {report.slowMovers.length === 0 ? <p className="muted">No stock on hand.</p> : <div className="table-scroll"><table><thead><tr><th>Article</th><th>First received</th><th>Last sold</th><th className="r">Qty</th><th className="r">Value at cost</th></tr></thead><tbody>{report.slowMovers.slice(0, showAllSlow ? undefined : 4).map(item => <tr key={item.variantId}><td><button type="button" className="code-link" onClick={() => onOpenArticle(item.variantId)}>{item.articleCode}</button><div className="muted small">{item.colour} · {item.size}</div></td><td>{item.daysSinceFirstReceipt === null ? 'Unknown' : `${qty(item.daysSinceFirstReceipt)} days ago`}</td><td>{item.daysSinceSale === null ? 'Never sold' : `${qty(item.daysSinceSale)} days ago`}</td><td className="r num">{qty(item.quantity)}</td><td className="r num">{rupees(item.stockAtCost)}</td></tr>)}</tbody></table></div>}
          </section>
          <section className="dashboard-report-tools"><span className="muted small">Export {displayDate(report.from)} – {displayDate(report.to)}: overview, current inventory, stock lists, sellers, payments, and bills.</span><button type="button" className="ghost small-btn" onClick={() => void exportWorkbook()} disabled={exporting || loading || !!error}>{exporting ? 'Preparing export…' : 'Export report'}</button></section>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, hint, strong, tone }: {
  label: string; value: string; hint?: string; strong?: boolean; tone?: 'ok' | 'bad'
}) {
  return <div className="stat"><span className="stat-label">{label}</span><span className={`stat-value ${strong ? 'strong' : ''} ${tone ?? ''}`}>{value}</span>{hint && <span className="stat-hint">{hint}</span>}</div>
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
}

function comparison(current: number, previous: number) {
  if (previous === 0) return current === 0 ? 'No change' : 'New activity'
  const change = Math.round((current - previous) / Math.abs(previous) * 100)
  return `${change > 0 ? '+' : ''}${change}%`
}

function trendDays(report: DashboardReport) {
  const byDate = new Map(report.salesTrend.map(day => [day.date, day.netSales]))
  const days = Math.min(366, daysBetween(report.from, report.to) + 1)
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(`${report.from}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    const key = date.toISOString().slice(0, 10)
    return { date: key, value: byDate.get(key) ?? 0 }
  })
}
