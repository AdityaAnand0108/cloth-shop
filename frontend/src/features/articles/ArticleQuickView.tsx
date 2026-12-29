import { useShopAccess } from '../../ShopAccess'
import { useToast } from '../../ToastContext'
import { useEffect, useRef, useState } from 'react'
import type { ArticleDetail, ArticleListItem } from '../../api/types'
import { api } from '../../api/client'
import { amount } from '../../money'
import { AddToCartButton } from '../cart/AddToCartButton'

export function ArticlePhoto({ url, name, onClick, large = false }: { url: string | null, name: string, onClick?: () => void, large?: boolean }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [url])
  const image = url && !failed ? <img src={url} alt={name} loading={large ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)} /> : <span className="photo-placeholder">No photo</span>
  return onClick ? <button type="button" className="catalogue-photo" onClick={onClick} aria-label={`Preview ${name}`}>{image}</button> : <div className="catalogue-photo">{image}</div>
}

export function StockBadge({ item }: { item: ArticleListItem }) {
  const qty = Number(item.qtyOnHand)
  const days = item.zeroSince ? Math.max(0, Math.floor((Date.now() - Date.parse(item.zeroSince)) / 86400000)) : null
  const text = item.status === 'ARCHIVED' ? 'Archived' : qty <= 0 ? item.awaitingRestock ? 'Awaiting restock' : 'Sold out' : Number(item.reorderLevel) >= qty ? 'Low stock' : 'In stock'
  return <div className="catalogue-stock"><span className={`stock-pill ${qty <= 0 ? 'stock-empty' : Number(item.reorderLevel) >= qty ? 'stock-low' : 'stock-available'}`}>{qty} · {text}</span>{qty <= 0 && !item.awaitingRestock && item.status !== 'ARCHIVED' && days !== null && <small>{days >= 15 ? 'Archive due' : `Archives in ${15 - days}d`}</small>}</div>
}

export function ArticleQuickView({ item, onClose, onSelect, onEdit, onReceiveStock, onRefresh }: {
  item: ArticleListItem, onClose: () => void, onSelect: (id: number) => void, onEdit: (id: number) => void,
  onReceiveStock: (id: number) => void, onRefresh: () => void
}) {
  const owner = useShopAccess().role === 'OWNER'
  const notify = useToast()
  const dialog = useRef<HTMLDialogElement>(null)
  const [detail, setDetail] = useState<ArticleDetail | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [archiveOpen, setArchiveOpen] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    let active = true
    api.article(item.variantId).then(value => { if (active) setDetail(value) }).catch((e: Error) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [item.variantId])
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await action(); notify('ok', 'Catalogue status updated.'); setDetail(await api.article(item.variantId)); onRefresh(); setArchiveOpen(false) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not complete action') }
    finally { setBusy(false) }
  }
  const current = detail ?? item
  return <dialog ref={dialog} className="catalogue-drawer" onCancel={onClose} aria-label="Article preview">
    <header className="catalogue-drawer-head"><h2>{item.articleCode}</h2><button className="ghost" onClick={onClose}>Close</button></header>
    <ArticlePhoto url={detail ? detail.photoUrl : item.photoUrl} name={item.displayName} large />
    <h3>{item.displayName}</h3><p>{item.brand} · {item.colour} · {item.size} · {item.material}</p>
    <div className="catalogue-preview-data"><div><small>Stock</small><strong>{current.qtyOnHand}</strong></div><div><small>Cost</small><strong>{amount(current.avgCost)}</strong></div><div><small>Selling</small><strong>{amount(current.sellingPrice)}</strong></div></div>
    {error && <div className="banner err" role="alert">{error}</div>}
    <div className="catalogue-preview-actions">
      {current.status !== 'ARCHIVED' && <AddToCartButton variantId={item.variantId} qtyOnHand={Number(current.qtyOnHand)} />}
      <button className="ghost" onClick={() => onSelect(item.variantId)}>Full details</button>{owner && <button className="ghost" onClick={() => onEdit(item.variantId)}>Edit article</button>}
      {owner && (current.status === 'ARCHIVED' ? <button disabled={busy} onClick={() => void run(() => api.restoreArticle(item.variantId))}>Restore</button> : <>
        <button className="ghost" onClick={() => onReceiveStock(item.variantId)}>Receive stock</button>
        {Number(current.qtyOnHand) <= 0 && <><button disabled={busy} className="ghost" onClick={() => void run(() => api.setAwaitingRestock(item.variantId, !current.awaitingRestock))}>{current.awaitingRestock ? 'Cancel planned restock' : 'Mark for restock'}</button><button className="ghost" onClick={() => setArchiveOpen(true)}>Archive</button></>}
      </>)}
    </div>
    {archiveOpen && <form onSubmit={e => { e.preventDefault(); void run(() => api.archiveArticle(item.variantId, reason.trim())) }}><label className="field">Archive reason<input value={reason} onChange={e => setReason(e.target.value)} required maxLength={255} /></label><button disabled={busy || !reason.trim()} type="submit">Confirm archive</button> <button type="button" className="ghost" onClick={() => setArchiveOpen(false)}>Cancel</button></form>}
    {detail && detail.siblings.length > 0 && <section className="catalogue-siblings"><h3>Other colours and sizes</h3>{detail.siblings.map(sibling => <button type="button" className="ghost" key={sibling.variantId} onClick={() => onSelect(sibling.variantId)}><span>{sibling.colour} · {sibling.size}</span><strong>{sibling.qtyOnHand} left</strong></button>)}</section>}
    {detail && <p className="muted small">{detail.status === 'ARCHIVED' ? 'Archived' : detail.awaitingRestock ? 'Awaiting restock' : 'Current article'} · Last sold {detail.lastSaleAt ? new Date(detail.lastSaleAt).toLocaleDateString('en-IN') : '—'}</p>}
  </dialog>
}
