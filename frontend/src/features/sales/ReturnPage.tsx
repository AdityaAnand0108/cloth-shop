import { useEffect, useMemo, useRef, useState } from 'react'
import { useShopAccess } from '../../ShopAccess'
import { useUnsavedChanges } from '../../useUnsavedChanges'
import { api } from '../../api/client'
import type { ArticleListItem, Lookups, PaymentMode, ReturnResult, ReturnableBill } from '../../api/types'
import { qty, rupees } from '../../money'
import { ArticlePhoto } from '../articles/ArticleQuickView'

type ExchangeItem = { article: ArticleListItem; quantity: string; price: string }
const STAFF_KEY = 'bflex.staff.v1'
const KEY = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
const PAYMENT_MODES: PaymentMode[] = ['CASH', 'UPI', 'CARD']

export function ReturnPage({ saleId, onBack, onOpenBill }: { saleId: number; onBack: () => void; onOpenBill: (id: number) => void }) {
  const staff = useShopAccess()
  const lock = useRef(false)
  const submission = useRef<{ body: string; key: string } | null>(null)
  const [source, setSource] = useState<ReturnableBill | null>(null)
  const [lookups, setLookups] = useState<Lookups | null>(null)
  const [staffId, setStaffId] = useState(() => staff.role === 'CASHIER' ? String(staff.id) : localStorage.getItem(STAFF_KEY) ?? String(staff.id))
  const [returnType, setReturnType] = useState<'REFUND' | 'EXCHANGE'>('REFUND')
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [restock, setRestock] = useState<Record<number, boolean>>({})
  const [reason, setReason] = useState('')
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH')
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<ArticleListItem[]>([])
  const [searching, setSearching] = useState(false)
  const [exchangeItems, setExchangeItems] = useState<ExchangeItem[]>([])
  const [result, setResult] = useState<ReturnResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    Promise.all([api.returnableBill(saleId), api.lookups()])
      .then(([bill, data]) => { setSource(bill); setLookups(data); if (PAYMENT_MODES.includes(bill.bill.paymentMode as PaymentMode)) setPaymentMode(bill.bill.paymentMode as PaymentMode) })
      .catch((e: Error) => setError(e.message))
  }, [saleId])

  useEffect(() => {
    const term = query.trim()
    if (term.length < 2) { setMatches([]); setSearching(false); return }
    setMatches([]); setSearching(true)
    let cancelled = false
    const timer = setTimeout(() => api.listArticles({ q: term, stock: 'IN_STOCK' }, undefined, 0, 12)
      .then(page => { if (!cancelled) setMatches(page.content) })
      .catch((e: Error) => { if (!cancelled) setError(e.message) }).finally(() => { if (!cancelled) setSearching(false) }), 200)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [query])

  const selectedReturnLines = useMemo(() => source?.lines.filter(line => Number(quantities[line.saleLineId] ?? 0) > 0) ?? [], [source, quantities])
  const selectedPieces = selectedReturnLines.reduce((sum, line) => sum + Number(quantities[line.saleLineId]), 0)
  const exchangeTotal = exchangeItems.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.price || 0), 0)
  const returnValid = source?.lines.every(line => {
    const count = Number(quantities[line.saleLineId] ?? 0)
    return Number.isInteger(count) && count >= 0 && count <= line.availableQuantity
  }) ?? false
  const exchangeValid = returnType !== 'EXCHANGE' || (exchangeItems.length > 0 && exchangeItems.every(line =>
    Number.isInteger(Number(line.quantity)) && Number(line.quantity) > 0
      && Number(line.quantity) <= line.article.qtyOnHand && line.price !== '' && Number.isFinite(Number(line.price)) && Number(line.price) >= 0))
  const discountFactor = source && source.bill.subtotal > 0 ? Math.round(source.bill.total / source.bill.subtotal * 1e8) / 1e8 : 1
  const credit = selectedReturnLines.reduce((sum, line) => sum + Math.round(line.unitPrice * Number(quantities[line.saleLineId]) * discountFactor * 100) / 100, 0)
  const due = Math.round(((returnType === 'EXCHANGE' ? exchangeTotal : 0) - credit) * 100) / 100
  useUnsavedChanges(!result && (selectedPieces > 0 || exchangeItems.length > 0 || Boolean(reason)))

  function addExchange(article: ArticleListItem) {
    if (article.qtyOnHand <= 0) return
    setExchangeItems(current => current.some(line => line.article.variantId === article.variantId) ? current : [...current, {
      article, quantity: '1', price: String(article.sellingPrice),
    }])
    setQuery(''); setMatches([])
  }

  async function submit() {
    if (!source || !staffId || selectedReturnLines.length === 0 || !returnValid || !exchangeValid || lock.current) return
    const settlement = due > 0 ? 'Collect ' + rupees(due) : due < 0 ? 'Refund ' + rupees(-due) : 'No additional payment'
    if (!window.confirm('Confirm ' + (returnType === 'EXCHANGE' ? 'exchange' : 'refund') + '? ' + settlement + '.')) return
    lock.current = true; setBusy(true); setError(null)
    try {
      const body = {
        staffId: Number(staffId), returnType, reason: reason.trim() || undefined,
        refundPaymentMode: paymentMode,
        lines: selectedReturnLines.map(line => ({ saleLineId: line.saleLineId,
          quantity: Number(quantities[line.saleLineId]), restock: restock[line.saleLineId] ?? true,
        })),
        exchangeLines: returnType === 'EXCHANGE' ? exchangeItems.filter(x => Number(x.quantity) > 0).map(x => ({
          variantId: x.article.variantId, qty: Number(x.quantity), unitPrice: Number(x.price),
        })) : undefined,
      }
      const fingerprint = JSON.stringify(body)
      if (submission.current?.body !== fingerprint) submission.current = { body: fingerprint, key: KEY() }
      const saved = await api.returnSale(saleId, body, submission.current.key)
      setResult(saved)
      api.returnableBill(saleId).then(setSource).catch(() => {})
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this return.') }
    finally { lock.current = false; setBusy(false) }
  }

  if (error && !source) return <div className="page"><button className="link" type="button" onClick={onBack}>← Bill</button><div className="banner err">{error}</div></div>
  if (!source || !lookups) return <div className="page"><button className="link" type="button" onClick={onBack}>← Bill</button><p className="muted">Loading bill…</p></div>

  return <div className="page">
    <header className="page-head"><button type="button" className="link" onClick={onBack}>← Bill {source.bill.billNo}</button><h1>Return or exchange</h1><p className="muted">Select the returned pieces, check their condition and review the settlement.</p></header>
    {error && <div className="banner err">{error}</div>}
    {result && <div className="banner ok"><strong>{result.returnNo} saved.</strong> Credit {rupees(result.refundAmount)}{result.returnType === 'EXCHANGE' ? ` · replacement bill ${result.exchangeBill?.billNo ?? ''} for ${rupees(result.exchangeTotal)} · ${result.settlementDue >= 0 ? `collect ${rupees(result.settlementDue)}` : `refund remaining ${rupees(-result.settlementDue)}`}` : ` · refund by ${result.refundPaymentMode ?? paymentMode.toLowerCase()}`}.</div>}
    {result?.exchangeBill && <button type="button" className="primary" onClick={() => onOpenBill(result.exchangeBill!.id)}>Open replacement bill</button>}
    <section className="card return-flow">
      <div className="list-head"><div><h2 className="section-title">Bill {source.bill.billNo}</h2><p className="muted small">{source.bill.customerName ?? 'Walk-in'} · {new Date(source.bill.createdAt).toLocaleString()}</p></div><span className="tag">Original total {rupees(source.bill.total)}</span></div>
      <h3 className="section-title">1. Select returned items</h3>
      <p className="muted small">Uncheck Good condition for items that should stay out of saleable stock.</p>
      <div className="table-scroll"><table className="return-table"><thead><tr><th>Article</th><th className="r">Sold</th><th className="r">Returned</th><th className="r">Can return</th><th>Return qty</th><th>Back in stock</th></tr></thead><tbody>{source.lines.map(line => <tr key={line.saleLineId}><td><strong>{line.articleCode}</strong><small className="block muted">{line.description} · {line.colour} · {line.size} · {rupees(line.unitPrice)}</small></td><td className="r num">{qty(line.soldQuantity)}</td><td className="r num">{qty(line.returnedQuantity)}</td><td className="r num">{qty(line.availableQuantity)}</td><td><input type="number" min="0" max={line.availableQuantity} step="1" value={quantities[line.saleLineId] ?? ''} disabled={line.availableQuantity <= 0 || Boolean(result) || busy} onChange={e => setQuantities(current => ({ ...current, [line.saleLineId]: e.target.value }))} /></td><td><label className="inline-check"><input type="checkbox" checked={restock[line.saleLineId] ?? true} disabled={Number(quantities[line.saleLineId] ?? 0) <= 0 || Boolean(result) || busy} onChange={e => setRestock(current => ({ ...current, [line.saleLineId]: e.target.checked }))} /> Good condition</label></td></tr>)}</tbody></table></div>
      <h3 className="section-title return-step">2. Choose refund or exchange</h3>
      <div className="grid return-controls">
        <fieldset className="price-choice return-type"><legend>Action</legend><div className="segmented"><button type="button" className={returnType === 'REFUND' ? 'seg on' : 'seg'} aria-pressed={returnType === 'REFUND'} disabled={Boolean(result) || busy} onClick={() => setReturnType('REFUND')}>Refund</button><button type="button" className={returnType === 'EXCHANGE' ? 'seg on' : 'seg'} aria-pressed={returnType === 'EXCHANGE'} disabled={Boolean(result) || busy} onClick={() => setReturnType('EXCHANGE')}>Exchange</button></div></fieldset>
        <label className="field"><span>Handled by</span><select value={staffId} disabled={Boolean(result) || busy || staff.role === 'CASHIER'} onChange={e => { setStaffId(e.target.value); localStorage.setItem(STAFF_KEY, e.target.value) }}><option value="">Choose staff…</option>{lookups.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field"><span>Refund / payment method</span><select value={paymentMode} disabled={Boolean(result)} onChange={e => setPaymentMode(e.target.value as PaymentMode)}>{PAYMENT_MODES.map(mode => <option key={mode} value={mode}>{mode}</option>)}</select></label>
        <label className="field"><span>Reason <em className="hint">optional</em></span><input value={reason} disabled={Boolean(result)} onChange={e => setReason(e.target.value)} placeholder="Size, defect, changed mind…" /></label>
      </div>
      {returnType === 'EXCHANGE' && !result && <div className="exchange-picker"><h3 className="section-title">3. Replacement items</h3><label className="field"><span>Find replacement article</span><input value={query} disabled={busy} onChange={e => setQuery(e.target.value)} placeholder="Search by code, brand or style" /></label>{searching ? <p className="muted">Searching current stock…</p> : query.trim().length >= 2 && matches.length === 0 ? <p className="muted">No matching in-stock articles.</p> : null}{matches.slice(0, 6).map(article => <button type="button" className="exchange-match" key={article.variantId} disabled={busy || article.qtyOnHand <= 0} onClick={() => addExchange(article)}><ArticlePhoto url={article.photoUrl} name={article.displayName} /><span><strong>{article.articleCode}</strong><small>{article.displayName} · {article.brand} · {article.colour} · {article.size} · {qty(article.qtyOnHand)} in stock</small></span><b>{rupees(article.sellingPrice)}</b></button>)}{exchangeItems.map(item => <div className="exchange-line" key={item.article.variantId}><span><strong>{item.article.articleCode}</strong><small>{item.article.colour} · {item.article.size} · max {qty(item.article.qtyOnHand)}</small></span><input aria-label="Replacement quantity" disabled={busy} type="number" min="1" max={item.article.qtyOnHand} step="1" value={item.quantity} onChange={e => setExchangeItems(current => current.map(x => x.article.variantId === item.article.variantId ? { ...x, quantity: e.target.value } : x))} /><input aria-label="Replacement price" disabled={busy} type="number" min="0" step="0.01" value={item.price} onChange={e => setExchangeItems(current => current.map(x => x.article.variantId === item.article.variantId ? { ...x, price: e.target.value } : x))} /><button type="button" className="ghost small-btn" disabled={busy} onClick={() => setExchangeItems(current => current.filter(x => x.article.variantId !== item.article.variantId))}>Remove</button></div>)}{exchangeItems.length > 0 && !exchangeValid && <p className="warn small">Each replacement must have a whole-number quantity within available stock and a valid price.</p>}</div>}
      {!result && <section className="card return-settlement"><h3 className="section-title">{returnType === 'EXCHANGE' ? '4.' : '3.'} Settlement preview</h3><p className="muted small">Estimated using the original bill discount. Final amount is confirmed by the server.</p><div className="stats"><div><span className="stat-label">Return credit after discount</span><strong className="block">{rupees(credit)}</strong></div>{returnType === 'EXCHANGE' && <div><span className="stat-label">Replacement value</span><strong className="block">{rupees(exchangeTotal)}</strong></div>}<div><span className="stat-label">{due > 0 ? 'Collect from customer' : due < 0 ? 'Refund to customer' : 'No payment due'}</span><strong className="block">{rupees(Math.abs(due))}</strong></div></div>{!returnValid && <p className="warn">Enter whole quantities within the available return limit.</p>}</section>}
      <div className="actions form-save-bar"><button type="button" className="primary" disabled={Boolean(result) || busy || !staffId || selectedPieces <= 0 || !returnValid || !exchangeValid} onClick={() => void submit()}>{busy ? 'Saving return…' : returnType === 'EXCHANGE' ? 'Complete exchange' : 'Record refund'}</button><span className="muted small">{qty(selectedPieces)} item(s) selected for return</span></div>
    </section>
  </div>
}
