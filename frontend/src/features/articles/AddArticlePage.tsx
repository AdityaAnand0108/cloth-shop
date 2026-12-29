import { useToast } from '../../ToastContext'
import { useUnsavedChanges } from '../../useUnsavedChanges'
import { rupees } from '../../money'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { api, HttpError } from '../../api/client'
import type {
  AddArticleBatchResponse, Lookups, PreviewResponse,
} from '../../api/types'
import { BatchDuplicateDialog, type DuplicateSize } from './BatchDuplicateDialog'
import { NewBrandDialog } from './NewBrandDialog'
import { NewWholesalerDialog } from './NewWholesalerDialog'

type Selection = {
  articleTypeId: string
  brandId: string
  materialId: string
}

const EMPTY: Selection = {
  articleTypeId: '', brandId: '', materialId: '',
}
const STAFF_STORAGE_KEY = 'bflex.staff.v1'
const SUPPLIER_STORAGE_KEY = 'bflex.wholesaler.v1'

const newIdempotencyKey = () =>
  (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`)

export function AddArticlePage({ onBack }: { onBack: () => void }) {
  const notify = useToast()
  const [pendingPhotos, setPendingPhotos] = useState<Array<{ colourId: string; file: File; variantId: number }>>([])
  const [photoProgress, setPhotoProgress] = useState('')
  const [keepDetails, setKeepDetails] = useState(true)
  const [savedDetails, setSavedDetails] = useState('')
  const [colourQuery, setColourQuery] = useState('')
  const [fillQuantity, setFillQuantity] = useState('')
  const submitLock = useRef(false)
  const [lookups, setLookups] = useState<Lookups | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [sel, setSel] = useState<Selection>(EMPTY)
  const [colourIds, setColourIds] = useState<string[]>([])
  const [photos, setPhotos] = useState<Record<string, File>>({})
  const [colourMenuOpen, setColourMenuOpen] = useState(false)
  const [buyingPrice, setBuyingPrice] = useState('')
  const [sellingPrice, setSellingPrice] = useState('')
  const [sellingPriceLocked, setSellingPriceLocked] = useState(true)
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [wholesalerId, setWholesalerId] = useState(() => localStorage.getItem(SUPPLIER_STORAGE_KEY) ?? '')
  // Whoever is at the counter usually enters a run of articles, so this is
  // deliberately not cleared between saves.
  const [staffId, setStaffId] = useState(() => localStorage.getItem(STAFF_STORAGE_KEY) ?? '')
  const [purchaseReference, setPurchaseReference] = useState('')
  const [reorderLevel, setReorderLevel] = useState('')

  const [showNewBrand, setShowNewBrand] = useState(false)
  const [showNewWholesaler, setShowNewWholesaler] = useState(false)

  const [previews, setPreviews] = useState<Record<string, PreviewResponse>>({})
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewVersion, setPreviewVersion] = useState(0)
  const [duplicates, setDuplicates] = useState<DuplicateSize[] | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const photoPreviews = useMemo(() => Object.fromEntries(
    Object.entries(photos).map(([colourId, file]) => [colourId, URL.createObjectURL(file)]),
  ), [photos])
  useEffect(() => () => Object.values(photoPreviews).forEach(url => URL.revokeObjectURL(url)), [photoPreviews])
  // One key per form session. Reused across retries so a double-tap is harmless;
  // reset only after a submission actually succeeds.
  const idempotencyKey = useRef(newIdempotencyKey())
  const firstFieldRef = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    api.lookups()
      .then(setLookups)
      .catch((e: Error) => setLoadError(e.message))
  }, [])

  // Sizes depend on the article type: a jean has no size M.
  const sizeGroupId = useMemo(() => {
    const type = lookups?.articleTypes.find(a => String(a.id) === sel.articleTypeId)
    return type?.sizeGroupId ?? null
  }, [lookups, sel.articleTypeId])

  const availableSizes = useMemo(
    () => lookups?.sizes.filter(s => s.sizeGroupId === sizeGroupId) ?? [],
    [lookups, sizeGroupId],
  )

  // Clear quantities for sizes that do not belong to the newly selected article type.
  useEffect(() => {
    const validIds = new Set(availableSizes.map(size => size.id))
    setQuantities(current => Object.fromEntries(
      Object.entries(current).filter(([key]) => validIds.has(Number(key.split(':')[1]))),
    ))
  }, [availableSizes])

  // Selling price follows buying price until the user takes it over.
  useEffect(() => {
    if (!sellingPriceLocked || !lookups) return
    const buy = Number(buyingPrice)
    setSellingPrice(buyingPrice === '' || Number.isNaN(buy)
      ? ''
      : (buy * lookups.defaultMarkup).toFixed(2))
  }, [buyingPrice, sellingPriceLocked, lookups])

  const selectedLines = useMemo(() => colourIds.flatMap(colourId => {
    const colour = lookups?.colours.find(c => String(c.id) === colourId)
    return availableSizes.map(size => ({
      colourId: Number(colourId), colourName: colour?.name ?? '', colourCode: colour?.code ?? '',
      sizeId: size.id, sizeName: size.name, sizeCode: size.code,
      key: `${colourId}:${size.id}`, quantity: quantities[`${colourId}:${size.id}`] ?? '',
    })).filter(line => Number(line.quantity) > 0)
  }), [availableSizes, colourIds, lookups, quantities])
  const selectedLineKey = selectedLines.map(line => line.key).join(',')
  const attributesSelected = Boolean(sel.articleTypeId && sel.brandId && sel.materialId && colourIds.length > 0)
  const selectedWholesaler = lookups?.wholesalers.find(w => String(w.id) === wholesalerId) ?? null

  // Check each size with stock entered so existing variants can be reviewed together.
  useEffect(() => {
    if (!attributesSelected || selectedLines.length === 0) {
      setPreviews({})
      setPreviewLoading(false)
      return
    }
    const controller = new AbortController()
    let cancelled = false
    setPreviewLoading(true)
    setPreviews({})
    const timer = setTimeout(() => {
      const requests = selectedLines.map(line => ({
        articleTypeId: Number(sel.articleTypeId), brandId: Number(sel.brandId), materialId: Number(sel.materialId),
        colourId: line.colourId, sizeId: line.sizeId,
      }))
      async function check() {
        const results: PreviewResponse[] = []
        for (let i = 0; i < requests.length; i += 100) results.push(...await api.previewBatch(requests.slice(i, i + 100), controller.signal))
        return Object.fromEntries(selectedLines.map((line, index) => [line.key, results[index]]))
      }
      check().then(rows => { if (!cancelled) setPreviews(rows) })
        .catch(() => {
          if (!cancelled) setPreviews({})
        })
        .finally(() => { if (!cancelled) setPreviewLoading(false) })
    }, 150)
    return () => { cancelled = true; controller.abort(); clearTimeout(timer) }
  }, [attributesSelected, selectedLineKey, previewVersion, sel.articleTypeId, sel.brandId, sel.materialId])

  const totalPieces = selectedLines.reduce((sum, line) => sum + Number(line.quantity), 0)
  const detailsSignature = JSON.stringify([sel, colourIds, buyingPrice, sellingPrice, purchaseReference, reorderLevel])
  const hasDetails = Boolean(sel.articleTypeId || sel.materialId || sel.brandId || colourIds.length || buyingPrice || sellingPrice || purchaseReference || reorderLevel)
  const dirty = selectedLines.length > 0 || Object.keys(photos).length > 0 || pendingPhotos.length > 0 || (hasDetails && savedDetails !== detailsSignature)
  useUnsavedChanges(dirty || submitting)
  function removeColour(id: string) {
    setColourIds(current => current.filter(value => value !== id))
    setQuantities(current => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${id}:`))))
    setPhotos(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)))
  }
  async function retryPhotos() {
    if (submitLock.current) return
    submitLock.current = true; setSubmitting(true)
    const failed: typeof pendingPhotos = []
    try {
      for (const [index, photo] of pendingPhotos.entries()) {
        setPhotoProgress(`Uploading photo ${index + 1} of ${pendingPhotos.length}`)
        try { await api.uploadArticlePhoto(photo.variantId, photo.file) } catch { failed.push(photo) }
      }
      setPendingPhotos(failed)
      notify(failed.length ? 'warn' : 'ok', failed.length ? `${failed.length} photos still need retrying.` : 'Photos saved successfully.')
    } finally { setPhotoProgress(''); setSubmitting(false); submitLock.current = false }
  }
  const margin = useMemo(() => {
    const buy = Number(buyingPrice), sell = Number(sellingPrice)
    if (!buy || !sell || Number.isNaN(buy) || Number.isNaN(sell)) return null
    return (((sell - buy) / sell) * 100).toFixed(1)
  }, [buyingPrice, sellingPrice])

  /**
   * Existing variants are reviewed together before their stock is added.
   */
  function handleFormSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitLock.current || !canSubmit) return
    if (selectedLines.some(line => !previews[line.key])) {
      setBanner({ kind: 'err', text: 'Could not check the selected sizes. Please try again.' })
      setPreviewVersion(version => version + 1)
      return
    }
    const existingSizes = selectedLines.flatMap(line => {
      const existing = previews[line.key]?.existing
      return existing ? [{ existing, quantity: Number(line.quantity), colourName: line.colourName }] : []
    })
    if (existingSizes.length > 0) {
      setDuplicates(existingSizes)
    } else {
      void submit(false)
    }
  }

  /**
   * @param updateExistingSellingPrice whether to apply the form's price to existing sizes.
   */
  async function submit(updateExistingSellingPrice: boolean) {
    if (submitLock.current) return
    submitLock.current = true
    setSubmitting(true)
    setBanner(null)
    try {
      const res: AddArticleBatchResponse = await api.addArticleBatch({
        articleTypeId: Number(sel.articleTypeId),
        brandId: Number(sel.brandId),
        materialId: Number(sel.materialId),
        buyingPrice: Number(buyingPrice),
        sellingPrice: Number(sellingPrice),
        wholesalerId: Number(wholesalerId),
        staffId: Number(staffId),
        purchaseReference: purchaseReference.trim() || undefined,
        reorderLevel: reorderLevel === '' ? undefined : Number(reorderLevel),
        sizes: selectedLines.map(line => ({
          colourId: line.colourId,
          sizeId: line.sizeId,
          quantity: Number(line.quantity),
          mode: previews[line.key]?.exists ? 'ADD_STOCK' : 'CREATE',
          updateSellingPrice: Boolean(previews[line.key]?.exists && updateExistingSellingPrice),
        })),
      }, idempotencyKey.current)

      const failures: typeof pendingPhotos = []
      const uploads = Object.entries(photos).filter(([colourId]) => selectedLines.some(line => String(line.colourId) === colourId))
      for (const [position, [colourId, file]] of uploads.entries()) {
        const index = selectedLines.findIndex(line => String(line.colourId) === colourId)
        const variantId = res.items[index].variantId
        setPhotoProgress(`Uploading photo ${position + 1} of ${uploads.length}`)
        try { await api.uploadArticlePhoto(variantId, file) }
        catch { failures.push({ colourId, file, variantId }) }
      }
      setPendingPhotos(failures)
      notify(failures.length ? 'warn' : 'ok', `Saved ${res.items.length} variants and ${totalPieces} pieces.${failures.length ? ` ${failures.length} photos need retrying.` : ''}`)
      setDuplicates(null)
      setPhotos({})
      setQuantities({})
      setPreviews({})
      idempotencyKey.current = newIdempotencyKey()
      if (!keepDetails) resetForm()
      else setSavedDetails(detailsSignature)
    } catch (e) {
      if (e instanceof HttpError && ['ARTICLE_EXISTS', 'ARTICLE_MISSING'].includes(e.body.code)) {
        setDuplicates(null)
        setBanner({ kind: 'err', text: 'A selected size changed while you were entering stock. Review the sizes and submit again.' })
        setPreviewVersion(version => version + 1)
      } else {
        const message = e instanceof Error ? e.message : 'Something went wrong'; setBanner({ kind: 'err', text: message }); notify('err', message)
      }
    } finally {
      setSubmitting(false); setPhotoProgress(''); submitLock.current = false
    }
  }

  function resetForm() {
    setSavedDetails('')
    setSel(EMPTY)
    setColourIds([])
    setColourMenuOpen(false)
    setColourQuery('')
    setFillQuantity('')
    setPhotos({})
    setBuyingPrice('')
    setSellingPrice('')
    setSellingPriceLocked(true)
    setQuantities({})
    setPurchaseReference('')
    setReorderLevel('')
    setPreviews({})
    setDuplicates(null)
    idempotencyKey.current = newIdempotencyKey()
    firstFieldRef.current?.focus()
  }

  const canSubmit = attributesSelected && selectedLines.length > 0
    && selectedLines.every(line => Boolean(previews[line.key]) && Number.isInteger(Number(line.quantity))) && pendingPhotos.length === 0
    && Number.isFinite(Number(buyingPrice)) && Number(buyingPrice) >= 0 && buyingPrice !== ''
    && Number.isFinite(Number(sellingPrice)) && Number(sellingPrice) >= 0 && sellingPrice !== ''
    && wholesalerId !== '' && staffId !== '' && !previewLoading && !submitting

  if (loadError) {
    return (
      <div className="page">
        <div className="banner err">
          Could not reach the server: {loadError}
          <br /><button type="button" onClick={() => location.reload()}>Retry</button>
        </div>
      </div>
    )
  }

  if (!lookups) return <div className="page"><p className="muted">Loading…</p></div>

  return (
    <div className="page article-add-page">
      <header className="page-head">
        <button type="button" className="link" onClick={onBack}>&larr; Dashboard</button>
        <h1>Add article to inventory</h1>
        <p className="muted">
          Pick the article details, then enter stock for every size in one go. Existing
          sizes are added to stock; new sizes are created together.
        </p>
      </header>

      {banner && <div className={`banner ${banner.kind}`}>{banner.text}</div>}
      {pendingPhotos.length > 0 && <div className="banner warn">Stock saved. {pendingPhotos.length} photos need retrying. <button type="button" disabled={submitting} onClick={() => void retryPhotos()}>Retry photos</button> <button type="button" disabled={submitting} onClick={() => { if (window.confirm('Discard failed photos?')) setPendingPhotos([]) }}>Discard photos</button></div>}
      {photoProgress && <p role="status">{photoProgress}</p>}

      <form className="card" onSubmit={handleFormSubmit}>
        <fieldset disabled={submitting} className="article-form-fields">
        <h2 className="section-title">Product details</h2>
        <div className="grid">
          <label className="field">
            <span>Type of article <em className="hint">required</em></span>
            <select
              ref={firstFieldRef}
              value={sel.articleTypeId}
              onChange={e => setSel(s => ({ ...s, articleTypeId: e.target.value }))}
              required
            >
              <option value="">Select…</option>
              {lookups.articleTypes.map(a => (
                <option key={a.id} value={a.id}>{a.name} ({a.code})</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Material type <em className="hint">required</em></span>
            <select
              value={sel.materialId}
              onChange={e => setSel(s => ({ ...s, materialId: e.target.value }))}
              required
            >
              <option value="">Select…</option>
              {lookups.materials.map(m => (
                <option key={m.id} value={m.id}>{m.name} ({m.code})</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>
              Brand of article
              <button type="button" className="link" onClick={() => setShowNewBrand(true)}>+ new</button>
            </span>
            <select
              value={sel.brandId}
              onChange={e => setSel(s => ({ ...s, brandId: e.target.value }))}
              required
            >
              <option value="">Select…</option>
              {lookups.brands.map(b => (
                <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
              ))}
            </select>
          </label>

          <div className="field colour-picker">
            <span>Colours <em className="hint">select one or more</em></span>
            <div className="colour-picker-control">
              <button type="button" className="colour-picker-trigger" aria-expanded={colourMenuOpen} onClick={() => setColourMenuOpen(open => !open)}>
                {colourIds.length === 0 ? 'Choose colours' : `${colourIds.length} colour${colourIds.length === 1 ? '' : 's'} selected`}
                <span aria-hidden="true">⌄</span>
              </button>
              {colourMenuOpen && (
                <div className="colour-menu" role="group" aria-label="Choose colours">
                  <input aria-label="Find colour" placeholder="Find colour" value={colourQuery} onChange={e => setColourQuery(e.target.value)} />
                  {lookups.colours.filter(c => c.name.toLowerCase().includes(colourQuery.toLowerCase())).map(c => (
                    <label key={c.id} className={`colour-option ${colourIds.includes(String(c.id)) ? 'selected' : ''}`}>
                      <input
                        type="checkbox"
                        checked={colourIds.includes(String(c.id))}
                        onChange={e => e.target.checked ? setColourIds(current => [...current, String(c.id)]) : removeColour(String(c.id))}
                      />
                      <span className="swatch sm" style={{ background: c.hex ?? 'transparent' }} />
                      {c.name}
                    </label>
                  ))}
                </div>
              )}
            </div>
            {colourIds.length > 0 && (
              <div className="selected-colour-summary">
                {colourIds.map(id => lookups.colours.find(c => String(c.id) === id)).filter(Boolean).map(c => (
                  <span key={c!.id} className="selected-colour-chip">
                    <span className="swatch sm" style={{ background: c!.hex ?? 'transparent' }} />{c!.name}<button type="button" className="link" aria-label={`Remove ${c!.name}`} onClick={() => removeColour(String(c!.id))}>×</button>
                  </span>
                ))}
              </div>
            )}
          </div>

        </div>

        <section className="batch-sizes" aria-labelledby="batch-sizes-title">
          <div className="batch-sizes-heading">
            <div>
              <h2 id="batch-sizes-title">Sizes and quantities</h2>
              <p className="muted">Enter a quantity for each size in this purchase. Leave the rest blank.</p>
            </div>
            {selectedLines.length > 0 && <span className="tag ok">{selectedLines.length} selected</span>}
          </div>
          {attributesSelected && <div className="variant-filter-bar"><label className="field"><span>Fill all quantities</span><input type="number" min="0" step="1" value={fillQuantity} onChange={e => setFillQuantity(e.target.value)} /></label><button type="button" className="ghost" disabled={!fillQuantity || Number(fillQuantity) < 0 || !Number.isInteger(Number(fillQuantity))} onClick={() => { if (!selectedLines.length || window.confirm('Replace entered quantities?')) setQuantities(Object.fromEntries(colourIds.flatMap(colour => availableSizes.map(size => [`${colour}:${size.id}`, fillQuantity])))) }}>Fill all</button></div>}
          {availableSizes.length === 0 || colourIds.length === 0 ? (
            <p className="muted">Choose an article type and colours to enter stock.</p>
          ) : (
            <div className="table-scroll">
              <table className="batch-size-table">
                <thead><tr><th>Size</th>{colourIds.map(colourId => {
                  const colour = lookups.colours.find(c => String(c.id) === colourId)
                  return <th key={colourId}>{colour?.name}</th>
                })}</tr></thead>
                <tbody>
                  {availableSizes.map(size => (
                    <tr key={size.id}>
                      <th scope="row">{size.name}</th>
                      {colourIds.map(colourId => {
                        const key = `${colourId}:${size.id}`
                        const quantity = quantities[key] ?? ''
                        const preview = previews[key]
                        const status = !quantity || Number(quantity) <= 0 ? ''
                          : previewLoading ? 'Checking…'
                            : preview?.exists ? `Stock ${preview.existing?.qtyOnHand ?? 0}`
                              : preview ? 'New' : 'Waiting…'
                        return (
                          <td key={key}>
                            <div className="quantity-stepper">
                              <button type="button" aria-label={`Decrease ${size.name} quantity`} disabled={!attributesSelected || submitting || Number(quantity || 0) <= 0} onClick={() => setQuantities(current => ({ ...current, [key]: String(Math.max(0, Number(current[key] || 0) - 1)) }))}>−</button>
                              <input
                                aria-label={`${lookups.colours.find(c => String(c.id) === colourId)?.name} quantity for size ${size.name}`}
                                type="number" min="0" step="1" inputMode="numeric"
                                placeholder="0"
                                value={quantity}
                                onChange={e => setQuantities(current => ({ ...current, [key]: e.target.value }))}
                                disabled={!attributesSelected || submitting}
                              />
                              <button type="button" aria-label={`Increase ${size.name} quantity`} disabled={!attributesSelected || submitting} onClick={() => setQuantities(current => ({ ...current, [key]: String(Number(current[key] || 0) + 1) }))}>+</button>
                            </div>
                            <small className={preview?.exists ? 'warn' : 'muted'}>{status}</small>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {colourIds.length > 0 && <section className="article-photo-picker">
          <h2 className="section-title">Article photos</h2>
          <p className="muted small">Optional. One photo per colour is shared by all its sizes. JPEG or PNG, up to 8 MB.</p>
          <div className="article-photo-grid">{colourIds.map(colourId => {
            const colour = lookups?.colours.find(item => String(item.id) === colourId)
            return <label className="field" key={colourId}>
              <span>{colour?.name ?? 'Colour'} photo</span>
              {photoPreviews[colourId] && <img className="article-photo-preview" src={photoPreviews[colourId]} alt={`${colour?.name ?? 'Article'} preview`} />}
              {photos[colourId] && <button type="button" className="ghost small-btn" onClick={() => setPhotos(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== colourId)))}>Remove selected photo</button>}
              <input key={photos[colourId] ? 'chosen' : 'empty'} type="file" accept="image/jpeg,image/png" onChange={event => {
                const file = event.target.files?.[0]
                if (file && (!['image/jpeg','image/png'].includes(file.type) || file.size > 8 * 1024 * 1024)) { notify('err', 'Choose a JPEG or PNG under 8 MB.'); event.target.value = ''; return }
                setPhotos(current => { const next = { ...current }; if (file) next[colourId] = file; else delete next[colourId]; return next })
              }} />
            </label>
          })}</div>
        </section>}

        <h2 className="section-title">Purchase details</h2>
        <div className="grid">
          <label className="field">
            <span>
              Bought from
              <button type="button" className="link" onClick={() => setShowNewWholesaler(true)}>
                + new
              </button>
            </span>
            <select
              value={wholesalerId}
              onChange={e => { setWholesalerId(e.target.value); localStorage.setItem(SUPPLIER_STORAGE_KEY, e.target.value) }}
              required
            >
              <option value="">Select…</option>
              {lookups.wholesalers.map(w => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Added by</span>
            <select
              value={staffId}
              onChange={e => { setStaffId(e.target.value); localStorage.setItem(STAFF_STORAGE_KEY, e.target.value) }}
              required
            >
              <option value="">Select…</option>
              {lookups.staff.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Supplier invoice / reference <em className="hint">optional</em></span>
            <input value={purchaseReference} onChange={e => setPurchaseReference(e.target.value)} placeholder="Invoice number or purchase reference" />
          </label>

          {selectedWholesaler && (
            <div className="field">
              <span>Supplier contact</span>
              <p className="supplier-contact">
                {selectedWholesaler.phone}
                <em>{selectedWholesaler.address}</em>
              </p>
            </div>
          )}
        </div>

        <h2 className="section-title">Pricing and reorder alert</h2>
        <div className="grid prices">
          <label className="field">
            <span>Buying price</span>
            <input
              type="number" min="0" step="0.01" inputMode="decimal"
              value={buyingPrice}
              onChange={e => setBuyingPrice(e.target.value)}
              placeholder="0.00"
              required
            />
          </label>

          <label className="field">
            <span>Reorder alert at <em className="hint">optional</em></span>
            <input type="number" min="0" step="1" inputMode="numeric" value={reorderLevel} onChange={e => setReorderLevel(e.target.value)} placeholder="Optional threshold" />
          </label>

          <label className="field">
            <span>
              Selling price
              {sellingPriceLocked && (
                <em className="hint"> auto &times;{lookups.defaultMarkup}</em>
              )}
            </span>
            <div className="with-button">
              <input
                type="number" min="0" step="0.01" inputMode="decimal"
                value={sellingPrice}
                onChange={e => setSellingPrice(e.target.value)}
                readOnly={sellingPriceLocked}
                className={sellingPriceLocked ? 'readonly' : ''}
                required
              />
              <button
                type="button"
                className="ghost"
                onClick={() => setSellingPriceLocked(v => !v)}
              >
                {sellingPriceLocked ? 'Edit' : 'Auto'}
              </button>
            </div>
          </label>

          <div className="field">
            <span>Margin</span>
            <output className="margin">{margin ? `${margin}%` : '—'}</output>
          </div>
        </div>

        </fieldset>
        {!canSubmit && !submitting && <p className="muted small" role="status">{!attributesSelected ? 'Choose product details and colours.' : !selectedLines.length ? 'Enter at least one quantity.' : previewLoading ? 'Checking selected variants…' : pendingPhotos.length ? 'Retry or discard failed photos first.' : !selectedLines.every(line => previews[line.key]) ? 'Variant check unavailable. Change a quantity or retry below.' : 'Complete prices, supplier, staff and valid quantities.'}</p>}
        {!previewLoading && selectedLines.length > 0 && !selectedLines.every(line => previews[line.key]) && <button type="button" className="ghost" onClick={() => setPreviewVersion(n => n + 1)}>Retry variant check</button>}
        <div className="form-summary"><strong>{selectedLines.length} variants · {totalPieces} pieces</strong><span>Total purchase {rupees(totalPieces * Number(buyingPrice || 0))}</span></div>
        <label className="inline-check"><input type="checkbox" checked={keepDetails} disabled={submitting} onChange={e => setKeepDetails(e.target.checked)} /> Keep article details for next purchase</label>
        <div className="actions form-save-bar">
          <button type="submit" className="primary" disabled={!canSubmit}>
            {submitting ? (photoProgress || 'Saving stock…') : previewLoading ? 'Checking variants…' : keepDetails ? `Save ${selectedLines.length} variants & add another` : `Save ${selectedLines.length} variants`}
          </button>
          <button type="button" className="ghost" onClick={() => { if (!dirty || window.confirm('Clear entered details?')) resetForm() }} disabled={submitting}>
            Clear
          </button>
        </div>
      </form>

      {showNewBrand && (
        <NewBrandDialog
          onCancel={() => setShowNewBrand(false)}
          onCreated={brand => {
            setLookups(l => l && {
              ...l,
              brands: [...l.brands, brand].sort((a, b) => a.name.localeCompare(b.name)),
            })
            setSel(s => ({ ...s, brandId: String(brand.id) }))
            setShowNewBrand(false)
            notify('ok', `Added ${brand.name} with code ${brand.code}.`)
          }}
        />
      )}

      {showNewWholesaler && (
        <NewWholesalerDialog
          onCancel={() => setShowNewWholesaler(false)}
          onCreated={wholesaler => {
            setLookups(l => l && {
              ...l,
              wholesalers: [...l.wholesalers, wholesaler].sort((a, b) => a.name.localeCompare(b.name)),
            })
            setWholesalerId(String(wholesaler.id))
            setShowNewWholesaler(false)
            notify('ok', `Added ${wholesaler.name}.`)
          }}
        />
      )}

      {duplicates && (
        <BatchDuplicateDialog
          sizes={duplicates}
          sellingPrice={Number(sellingPrice)}
          busy={submitting}
          onCancel={() => setDuplicates(null)}
          onConfirm={updateExistingSellingPrice => void submit(updateExistingSellingPrice)}
        />
      )}
    </div>
  )
}
