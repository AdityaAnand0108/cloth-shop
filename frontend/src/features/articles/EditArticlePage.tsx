import { useToast } from '../../ToastContext'
import { useUnsavedChanges } from '../../useUnsavedChanges'
import { FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { ArticleEditGroup, Lookups } from '../../api/types'
import { amount } from '../../money'

type Row = ArticleEditGroup['variants'][number]

export function EditArticlePage({ variantId, onBack }: { variantId: number; onBack: () => void }) {
  const notify = useToast()
  const [colourFilter, setColourFilter] = useState('')
  const [sizeFilter, setSizeFilter] = useState('')
  const [bulkValue, setBulkValue] = useState('')
  const [bulkField, setBulkField] = useState<'sellingPrice' | 'reorderLevel'>('sellingPrice')
  const [group, setGroup] = useState<ArticleEditGroup | null>(null)
  const [lookups, setLookups] = useState<Lookups | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [displayName, setDisplayName] = useState('')
  const [articleTypeId, setArticleTypeId] = useState(0)
  const [brandId, setBrandId] = useState(0)
  const [materialId, setMaterialId] = useState(0)
  const [reason, setReason] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [adjusting, setAdjusting] = useState<number | null>(null)
  const [newQuantity, setNewQuantity] = useState('')
  const [stockReason, setStockReason] = useState('')

  async function load() {
    setLoading(true)
    try {
      const result = await api.articleEditGroup(variantId)
      setGroup(result); setRows(result.variants); setDisplayName(result.displayName)
      setArticleTypeId(result.articleTypeId); setBrandId(result.brandId); setMaterialId(result.materialId)
      setReason(''); setReviewing(false); setError(null)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load this article.') }
    finally { setLoading(false) }
  }
  useEffect(() => { void load(); api.lookups().then(setLookups).catch((e: Error) => setError(e.message)) }, [variantId])

  function editRow(id: number, key: 'sellingPrice' | 'reorderLevel', value: string) {
    setReviewing(false)
    setRows(current => current.map(row => row.variantId === id ? { ...row, [key]: value === '' ? 0 : Number(value) } : row))
  }

  const selectedType = lookups?.articleTypes.find(item => item.id === articleTypeId)
  const identityChanged = !!group && (articleTypeId !== group.articleTypeId || brandId !== group.brandId
    || materialId !== group.materialId || rows.some(row => {
      const original = group.variants.find(item => item.variantId === row.variantId)
      return original && (row.colourId !== original.colourId || row.sizeId !== original.sizeId)
    }))
  const changedRows = group ? rows.filter(row => {
    const original = group.variants.find(item => item.variantId === row.variantId)
    return original && (row.colourId !== original.colourId || row.sizeId !== original.sizeId
      || Number(row.sellingPrice) !== Number(original.sellingPrice) || Number(row.reorderLevel) !== Number(original.reorderLevel))
  }) : []

  const dirty = !!group && (displayName !== group.displayName || identityChanged || changedRows.length > 0)
  useUnsavedChanges(dirty || adjusting !== null)
  const originalById = new Map(group?.variants.map(row => [row.variantId, row]))
  const visibleRows = rows.filter(row => (!colourFilter || String(originalById.get(row.variantId)?.colourId ?? row.colourId) === colourFilter) && (!sizeFilter || String(originalById.get(row.variantId)?.sizeId ?? row.sizeId) === sizeFilter))
  const colourOptions = Array.from(new Set((group?.variants ?? rows).map(row => row.colourId)))
  const sizeOptions = Array.from(new Set((group?.variants ?? rows).map(row => row.sizeId))).sort((a, b) => (lookups?.sizes.findIndex(size => size.id === a) ?? 0) - (lookups?.sizes.findIndex(size => size.id === b) ?? 0))
  function applyBulk() {
    const value = Number(bulkValue)
    if (!bulkValue.trim() || !Number.isFinite(value) || value < 0 || (bulkField === 'reorderLevel' && !Number.isInteger(value))) return
    if (!window.confirm(`Update ${visibleRows.length} visible variants?`)) return
    const visibleIds = new Set(visibleRows.map(row => row.variantId))
    setRows(current => current.map(row => visibleIds.has(row.variantId) ? { ...row, [bulkField]: value } : row))
    setReviewing(false); setBulkValue('')
  }

  async function save(event: FormEvent) {
    event.preventDefault(); if (saving || !dirty) return; setError(null)
    if (identityChanged && !reason.trim()) { setError('Enter a reason for the article identity correction.'); return }
    if (!reviewing) { setReviewing(true); return }
    setSaving(true)
    try {
      await api.updateArticleEditGroup(variantId, {
        displayName: displayName.trim(), articleTypeId, brandId, materialId, reason: reason.trim(),
        variants: rows.map(row => ({ variantId: row.variantId, colourId: row.colourId, sizeId: row.sizeId,
          sellingPrice: Number(row.sellingPrice), reorderLevel: Number(row.reorderLevel) })),
      })
      notify('ok', 'Article changes saved. Past bills remain unchanged.')
      await load()
    } catch (e) { const message = e instanceof Error ? e.message : 'Could not save changes.'; setError(message); notify('err', message) }
    finally { setSaving(false) }
  }

  async function saveStock(event: FormEvent) {
    event.preventDefault()
    if (adjusting === null || saving) return
    const qty = Number(newQuantity)
    if (!Number.isFinite(qty) || qty < 0 || !stockReason.trim()) {
      setError('Enter a valid stock count and a reason for the adjustment.'); return
    }
    setSaving(true); setError(null)
    try {
      const adjusted = await api.adjustArticleStock(adjusting, qty, stockReason.trim())
      notify('ok', 'Stock count adjusted and recorded in inventory history.')
      setRows(current => current.map(row => row.variantId === adjusting ? { ...row, qtyOnHand: adjusted.qtyOnHand } : row))
      setAdjusting(null); setStockReason('')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not adjust stock.') }
    finally { setSaving(false) }
  }

  if (loading && !group) return <div className="page"><p className="muted">Loading article…</p></div>
  if (!group) return <div className="page"><button type="button" className="link" onClick={onBack}>← All articles</button>{error && <div className="banner err">{error}</div>}</div>

  return (
    <div className="page article-edit-page">
      <header className="page-head">
        <button type="button" className="link" onClick={onBack}>← All articles</button>
        <h1>Edit article</h1>
        <p className="muted">{group.displayName} · {group.brand} · {group.material} · {group.articleType}</p>
        <p className="muted small">Correct article details here. Stock counts and buying costs use separate recorded movements.</p>
      </header>
      {error && <div className="banner err">{error}</div>}
      <form className="card" onSubmit={save}>
        <fieldset disabled={saving} className="article-form-fields">
        <div className="list-head"><h2 className="section-title">Article details</h2></div>
        <div className="article-edit-fields">
          <label className="field"><span>Article name</span><input required maxLength={160} value={displayName} onChange={e => { setDisplayName(e.target.value); setReviewing(false) }} /></label>
          <label className="field"><span>Product type</span><select required value={articleTypeId || ''} onChange={e => { setArticleTypeId(Number(e.target.value)); setReviewing(false) }}>{lookups?.articleTypes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Brand</span><select required value={brandId || ''} onChange={e => { setBrandId(Number(e.target.value)); setReviewing(false) }}>{lookups?.brands.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Material</span><select required value={materialId || ''} onChange={e => { setMaterialId(Number(e.target.value)); setReviewing(false) }}>{lookups?.materials.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        </div>
        <p className="muted small">Product type, brand and material apply to every colour and size below.</p>
        <div className="list-head"><h2 className="section-title">Sizes and colours</h2><span className="muted small">{rows.length} variants</span></div>
        <div className="variant-filter-bar"><label className="field"><span>Colour</span><select value={colourFilter} onChange={e => setColourFilter(e.target.value)}><option value="">All colours</option>{colourOptions.map(id => <option key={id} value={id}>{lookups?.colours.find(item => item.id === id)?.name ?? rows.find(row => row.colourId === id)?.colour}</option>)}</select></label><label className="field"><span>Size</span><select value={sizeFilter} onChange={e => setSizeFilter(e.target.value)}><option value="">All sizes</option>{sizeOptions.map(id => <option key={id} value={id}>{lookups?.sizes.find(item => item.id === id)?.name ?? rows.find(row => row.sizeId === id)?.size}</option>)}</select></label><button type="button" className="ghost" onClick={() => { setColourFilter(''); setSizeFilter('') }}>Clear filters</button><span role="status" className="muted">Showing {visibleRows.length} of {rows.length} variants</span></div>
        <div className="variant-filter-bar"><label className="field"><span>Bulk update visible variants</span><select value={bulkField} onChange={e => setBulkField(e.target.value as typeof bulkField)}><option value="sellingPrice">Selling price</option><option value="reorderLevel">Reorder level</option></select></label><label className="field"><span>New value</span><input type="number" min="0" step={bulkField === 'sellingPrice' ? '.01' : '1'} value={bulkValue} onChange={e => setBulkValue(e.target.value)} /></label><button type="button" className="ghost" disabled={saving || !visibleRows.length || !bulkValue} onClick={applyBulk}>Apply to {visibleRows.length} {visibleRows.length === 1 ? 'variant' : 'variants'}</button></div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Article code</th><th>Colour</th><th>Size</th><th className="r">Avg cost</th><th className="r">On hand</th><th>Selling price</th><th>Reorder alert</th><th></th></tr></thead>
            <tbody>{visibleRows.length === 0 && <tr><td colSpan={8}>No variants match these filters.</td></tr>}{visibleRows.map(row => <tr key={row.variantId} className={row.variantId === variantId ? 'selected-edit-row' : changedRows.some(item => item.variantId === row.variantId) ? 'changed-edit-row' : ''}>
              <td><code>{row.articleCode}</code>{row.variantId === variantId && <small className="block muted">Selected</small>}</td>
              <td><select aria-label={`Colour for ${row.articleCode}`} value={row.colourId} onChange={e => { setRows(current => current.map(item => item.variantId === row.variantId ? { ...item, colourId: Number(e.target.value) } : item)); setReviewing(false) }}>{lookups?.colours.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></td>
              <td><select aria-label={`Size for ${row.articleCode}`} value={row.sizeId} onChange={e => { setRows(current => current.map(item => item.variantId === row.variantId ? { ...item, sizeId: Number(e.target.value) } : item)); setReviewing(false) }}>{lookups?.sizes.filter(item => item.sizeGroupId === selectedType?.sizeGroupId || item.id === row.sizeId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></td>
              <td className="r num">{amount(row.avgCost)}</td>
              <td className="r num">{row.qtyOnHand}</td>
              <td><input aria-label={`Selling price for ${row.articleCode}`} type="number" min="0" step="0.01" value={row.sellingPrice} onChange={event => editRow(row.variantId, 'sellingPrice', event.target.value)} /></td>
              <td><input aria-label={`Reorder alert for ${row.articleCode}`} type="number" min="0" step="1" value={row.reorderLevel} onChange={event => editRow(row.variantId, 'reorderLevel', event.target.value)} /></td>
              <td><button type="button" className="ghost small-btn" onClick={() => { setAdjusting(row.variantId); setNewQuantity(String(row.qtyOnHand)); setStockReason(''); setError(null) }}>Adjust stock</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="muted small">Article codes stay fixed because they may be printed on tags. Prices change for future sales only.</p>
        {identityChanged && <div className="banner warn"><strong>Identity correction</strong><p>Review this change carefully. The article code will stay the same. {group.hasSales ? 'This article has sales; past bills will keep their original details.' : 'Future bills will use the corrected details.'}</p></div>}
        {identityChanged && <label className="field"><span>Reason for correction</span><input required maxLength={255} value={reason} onChange={e => { setReason(e.target.value); setReviewing(false) }} placeholder="What was entered incorrectly?" /></label>}
        {reviewing && <div className="banner warn"><strong>Confirm changes</strong>
          <p>Name: {group.displayName} → {displayName.trim()}</p>
          {articleTypeId !== group.articleTypeId && <p>Product type: {group.articleType} → {selectedType?.name}</p>}
          {brandId !== group.brandId && <p>Brand: {group.brand} → {lookups?.brands.find(item => item.id === brandId)?.name}</p>}
          {materialId !== group.materialId && <p>Material: {group.material} → {lookups?.materials.find(item => item.id === materialId)?.name}</p>}
          {changedRows.map(row => <p key={row.variantId}>{row.articleCode}: {group.variants.find(item => item.variantId === row.variantId)?.colour} / {group.variants.find(item => item.variantId === row.variantId)?.size} → {lookups?.colours.find(item => item.id === row.colourId)?.name} / {lookups?.sizes.find(item => item.id === row.sizeId)?.name}; price {amount(row.sellingPrice)}, alert {row.reorderLevel}</p>)}
          <p>Past bills and printed article codes will not change.</p>
        </div>}
        <div className="actions form-save-bar"><button className="primary" type="submit" disabled={saving || !lookups || !dirty}>{saving ? 'Saving…' : reviewing ? 'Confirm and save' : 'Review changes'}</button><button type="button" className="ghost" onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) onBack() }}>Cancel</button><span role="status" className="muted small">{dirty ? `${changedRows.length} variant ${changedRows.length === 1 ? 'change' : 'changes'}` : 'No unsaved changes'}</span></div>
        </fieldset>
      </form>
      <section className="card article-edit-history"><div className="list-head"><h2 className="section-title">Change history</h2><span className="muted small">Most recent 100 changes</span></div>
        {group.history.length === 0 ? <p className="muted">No article edits recorded yet.</p> : <div className="table-scroll"><table><thead><tr><th>When</th><th>Article</th><th>Field</th><th>Change</th><th>Reason</th><th>By</th></tr></thead><tbody>{group.history.map(change => <tr key={change.id}><td>{new Date(change.changedAt).toLocaleString('en-IN')}</td><td>{change.variantId ? rows.find(row => row.variantId === change.variantId)?.articleCode ?? change.variantId : 'All variants'}</td><td>{change.fieldName}</td><td>{change.oldValue ?? '—'} → {change.newValue ?? '—'}</td><td>{change.reason || '—'}</td><td>{change.changedBy}</td></tr>)}</tbody></table></div>}
      </section>
      {adjusting !== null && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (!saving && event.target === event.currentTarget) setAdjusting(null) }}>
        <form className="modal" role="dialog" aria-modal="true" aria-labelledby="stock-adjust-title" onSubmit={saveStock}>
          <h2 id="stock-adjust-title">Adjust stock count</h2>
          <p className="modal-lead muted">{rows.find(row => row.variantId === adjusting)?.articleCode} · current count {rows.find(row => row.variantId === adjusting)?.qtyOnHand}</p>
          <label className="field"><span>Actual quantity on hand</span><input autoFocus type="number" min="0" step="0.001" required value={newQuantity} onChange={event => setNewQuantity(event.target.value)} /></label>
          <label className="field"><span>Reason for adjustment</span><input required maxLength={255} value={stockReason} onChange={event => setStockReason(event.target.value)} placeholder="e.g. Stock count correction" /></label>
          <div className="actions"><button className="primary" disabled={saving} type="submit">{saving ? 'Saving…' : 'Save stock count'}</button><button className="ghost" type="button" disabled={saving} onClick={() => setAdjusting(null)}>Cancel</button></div>
        </form>
      </div>}
    </div>
  )
}
