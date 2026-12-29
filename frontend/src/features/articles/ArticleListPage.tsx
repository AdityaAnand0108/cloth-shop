import { useShopAccess } from '../../ShopAccess'
import { useToast } from '../../ToastContext'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { ArticleFilters, ArticleListItem, Lookups } from '../../api/types'
import { ArticleGroupedGrid, ArticlePhotoGrid, ArticleTable } from './ArticleTable'
import { ArticleQuickView } from './ArticleQuickView'
import { useArticleSearch } from './useArticleSearch'

export const NO_FILTERS: ArticleFilters = { q: '', articleTypeId: '', brandId: '', materialId: '', colourId: '', sizeId: '', view: 'ACTIVE', stock: 'ALL', photo: 'ALL' }
const stockOptions: [ArticleFilters['stock'], string][] = [['ALL','All stock'],['IN_STOCK','In stock'],['LOW_STOCK','Low stock'],['OUT_OF_STOCK','Sold out'],['AWAITING_RESTOCK','Awaiting restock']]
const sortOptions = [['RELEVANCE','Relevance'],['NEWEST','Newest added'],['CODE','Article code'],['STOCK_ASC','Stock: low to high'],['STOCK_DESC','Stock: high to low'],['PRICE_ASC','Price: low to high'],['PRICE_DESC','Price: high to low'],['OLDEST','Oldest added'],['LAST_SOLD','Least recently sold']]

function csvCell(value: unknown) {
  const text = String(value ?? '')
  return '"' + (/^[\s]*[=+\-@\t\r]/.test(text) ? "'" + text : text).replace(/"/g, '""') + '"'
}

export function ArticleListPage({ onBack, onSelect, onEdit, filters, setFilters, page, setPage, size, setSize, sort, setSort, grid, setGrid, savedScroll, onAdd, onReceiveStock }: {
  onBack: () => void, onSelect: (id: number) => void, onEdit: (id: number) => void,
  filters: ArticleFilters, setFilters: React.Dispatch<React.SetStateAction<ArticleFilters>>,
  page: number, setPage: React.Dispatch<React.SetStateAction<number>>, size: number, setSize: (size: number) => void, sort: string, setSort: (sort: string) => void, grid: boolean, setGrid: (grid: boolean) => void, savedScroll: React.MutableRefObject<number>, onAdd: () => void, onReceiveStock: (id: number) => void
}) {
  const notify = useToast()
  const [lookups, setLookups] = useState<Lookups | null>(null)
  const [lookupError, setLookupError] = useState(false)
  const [revision, setRevision] = useState(0)
  const [recent, setRecent] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('bflex.article-searches') ?? '[]') } catch { return [] } })
  const [grouped, setGrouped] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [brandQuery, setBrandQuery] = useState('')
  const [colourQuery, setColourQuery] = useState('')
  const [preview, setPreview] = useState<ArticleListItem | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [bulkArchive, setBulkArchive] = useState(false)
  const [reason, setReason] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const { items, total, summary, loading, error, summaryError } = useArticleSearch(filters, page, size, sort, revision)
  const refresh = () => setRevision(n => n + 1)
  const rememberScroll = (action: (id: number) => void) => (id: number) => { savedScroll.current = window.scrollY; action(id) }
  useEffect(() => {
    if (!loading && !error && savedScroll.current > 0) {
      const offset = savedScroll.current
      savedScroll.current = 0
      requestAnimationFrame(() => window.scrollTo(0, offset))
    }
  }, [loading, error, savedScroll])

  useEffect(() => {
    let active = true
    api.lookups().then(value => { if (active) { setLookups(value); setLookupError(false) } }).catch(() => { if (active) setLookupError(true) })
    return () => { active = false }
  }, [])
  useEffect(() => {
    const focusSearch = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); search.current?.focus() } }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])
  useEffect(() => {
    if (!filters.q.trim()) return
    const timer = window.setTimeout(() => setRecent(old => {
      const values = [filters.q.trim(), ...old.filter(q => q !== filters.q.trim())].slice(0, 5)
      try { localStorage.setItem('bflex.article-searches', JSON.stringify(values)) } catch { /* storage unavailable */ }
      return values
    }), 1200)
    return () => clearTimeout(timer)
  }, [filters.q])
  const availableSizes = useMemo(() => {
    const type = lookups?.articleTypes.find(a => String(a.id) === filters.articleTypeId)
    return lookups?.sizes.filter(s => !type || s.sizeGroupId === type.sizeGroupId) ?? []
  }, [lookups, filters.articleTypeId])
  const set = (patch: Partial<ArticleFilters>) => { setPage(0); setSelected(new Set()); setBulkArchive(false); setFilters(f => ({ ...f, ...patch })) }
  const anyFilter = Object.entries(NO_FILTERS).some(([key, value]) => filters[key as keyof ArticleFilters] !== value)
  const toggle = (id: number) => setSelected(old => { const next = new Set(old); next.has(id) ? next.delete(id) : next.add(id); return next })
  const toggleAll = () => setSelected(items.every(a => selected.has(a.variantId)) ? new Set() : new Set(items.map(a => a.variantId)))
  const pageCount = Math.max(1, Math.ceil(total / size))
  useEffect(() => { if (!loading && !error && page >= pageCount) setPage(pageCount - 1) }, [loading, error, page, pageCount, setPage])
  const chosen = items.filter(a => selected.has(a.variantId))
  const eligible = chosen.filter(a => a.status === 'ACTIVE' && Number(a.qtyOnHand) <= 0)
  async function bulk(action: 'archive' | 'restock' | 'restore') {
    const targets = action === 'restore' ? chosen.filter(a => a.status === 'ARCHIVED') : eligible
    setBusy(true)
    let success = 0; const failures: string[] = []
    for (const a of targets) {
      try {
        if (action === 'archive') await api.archiveArticle(a.variantId, reason.trim())
        else if (action === 'restore') await api.restoreArticle(a.variantId)
        else await api.setAwaitingRestock(a.variantId, true)
        success++
      } catch (e) { failures.push(`${a.articleCode}: ${e instanceof Error ? e.message : 'Failed'}`) }
    }
    notify(failures.length ? 'warn' : 'ok', `${success} of ${targets.length} updated. ${failures.join(' · ')}`); setBusy(false); setBulkArchive(false); setSelected(new Set()); refresh()
  }
  async function exportCsv() {
    setBusy(true)
    try {
      const lines = [['Code','Article','Brand','Colour','Size','Cost','Selling','Stock','Status','Last sold'].map(csvCell).join(',')]
      let offset = 0, count = 0
      do {
        const result = await api.listArticles(filters, undefined, offset++, 100, sort, false)
        for (const a of result.content) lines.push([a.articleCode,a.displayName,a.brand,a.colour,a.size,a.avgCost,a.sellingPrice,a.qtyOnHand,a.status,a.lastSaleAt].map(csvCell).join(','))
        count += result.content.length
        if (!result.content.length || count >= result.totalElements) break
      } while (true)
      const url = URL.createObjectURL(new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a'); link.href = url; link.download = 'bflex-articles.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      notify('ok', `Exported ${count} matching variants.`)
    } catch (e) { notify('err', e instanceof Error ? e.message : 'Export failed') }
    finally { setBusy(false) }
  }
  const field = (label: string, key: 'articleTypeId' | 'brandId' | 'materialId' | 'colourId' | 'sizeId', options: { id: number, name: string }[]) => <label className="field"><span>{label}</span><select value={filters[key]} onChange={e => set(key === 'articleTypeId' ? { articleTypeId: e.target.value, sizeId: '' } : { [key]: e.target.value })}><option value="">All</option>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
  const owner = useShopAccess().role === 'OWNER'
  const tableProps = { query: filters.q, items, selected, toggle, onSelect: setPreview, onEdit: rememberScroll(onEdit) }
  return <div className="page catalogue-page">
    <header className="catalogue-heading"><div><button className="link" onClick={onBack}>← Dashboard</button><h1>Articles</h1></div>{owner && <button onClick={onAdd}>+ Add article</button>}</header>
    <section className="card catalogue-controls" aria-label="Search controls">
      <div className="catalogue-search"><input ref={search} aria-label="Search articles" maxLength={160} placeholder="Search code, name, brand, colour or size" value={filters.q} onChange={e => set({ q: e.target.value })} /><button className="ghost" onClick={() => set({ q: '' })} disabled={!filters.q}>Clear</button></div>
      {!filters.q && recent.length > 0 && <div className="catalogue-recent"><small>Recent</small>{recent.map(q => <button key={q} className="ghost small-btn" onClick={() => set({q})}>{q}</button>)}</div>}
      <div className="catalogue-tabs" aria-label="Catalogue"><button aria-pressed={filters.view === 'ACTIVE'} onClick={() => set({ view: 'ACTIVE', stock: 'ALL' })}>Current</button><button aria-pressed={filters.view === 'ARCHIVED'} onClick={() => set({ view: 'ARCHIVED', stock: 'ALL' })}>Archived</button></div>
      {filters.view === 'ACTIVE' && <div className="catalogue-tabs" aria-label="Stock filters">{stockOptions.map(([value,label]) => <button key={value} aria-pressed={filters.stock === value} onClick={() => set({ stock: value })}>{label}</button>)}</div>}
      {lookupError && <p className="muted small">Lookup filters unavailable. Search by text is still available.</p>}
      <div className="catalogue-filters">{field('Type','articleTypeId',lookups?.articleTypes ?? [])}{field('Brand','brandId',(lookups?.brands ?? []).filter(b => String(b.id) === filters.brandId || b.name.toLowerCase().includes(brandQuery.toLowerCase())))}{field('Colour','colourId',(lookups?.colours ?? []).filter(c => String(c.id) === filters.colourId || c.name.toLowerCase().includes(colourQuery.toLowerCase())))}{field('Size','sizeId',availableSizes)}<button className="ghost" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>More filters{filters.materialId || filters.photo !== 'ALL' ? ' •' : ''}</button>{anyFilter && <button className="ghost" onClick={() => { set(NO_FILTERS); setBrandQuery(''); setColourQuery('') }}>Reset</button>}</div>
      {advanced && <div className="catalogue-filters">{field('Material','materialId',lookups?.materials ?? [])}<label className="field"><span>Find brand</span><input placeholder="Filter brand choices" value={brandQuery} onChange={e => setBrandQuery(e.target.value)} /></label><label className="field"><span>Find colour</span><input placeholder="Filter colour choices" value={colourQuery} onChange={e => setColourQuery(e.target.value)} /></label><label className="field"><span>Photos</span><select value={filters.photo} onChange={e => set({photo: e.target.value as ArticleFilters['photo']})}><option value="ALL">All photos</option><option value="MISSING">Missing photo</option></select></label></div>}
      {anyFilter && <div className="active-filter-chips">{(['articleTypeId','brandId','colourId','sizeId','materialId'] as const).map(key => { const options = key === 'articleTypeId' ? lookups?.articleTypes : key === 'brandId' ? lookups?.brands : key === 'colourId' ? lookups?.colours : key === 'sizeId' ? lookups?.sizes : lookups?.materials; return filters[key] && <button key={key} type="button" className="ghost small-btn" onClick={() => set(key === 'articleTypeId' ? { articleTypeId: '', sizeId: '' } : { [key]: '' })}>{options?.find(item => String(item.id) === filters[key])?.name ?? key} ×</button> })}{filters.photo === 'MISSING' && <button type="button" className="ghost small-btn" onClick={() => set({ photo: 'ALL' })}>Missing photo ×</button>}</div>}
    </section>
    <section className="catalogue-summary" aria-label="Search summary"><span><strong>{summary?.matchingVariants ?? '—'}</strong> Variants</span><button className="ghost" onClick={() => set({ view: 'ACTIVE', stock: filters.stock === 'IN_STOCK' ? 'ALL' : 'IN_STOCK' })}><strong>{summary?.inStockVariants ?? '—'}</strong> In stock</button><span><strong>{summary?.unitsOnHand ?? '—'}</strong> Units</span>{summaryError && <button className="link" onClick={refresh}>Retry summary</button>}</section>
    <section className="card catalogue-results" aria-busy={loading}>
      <div className="catalogue-results-head"><div><strong>{loading ? 'Updating…' : `${total.toLocaleString('en-IN')} articles`}</strong><small className="muted">{total ? `Showing ${page * size + 1}–${Math.min((page+1)*size,total)}` : ''}</small></div><div className="catalogue-result-tools"><label className="small">Sort <select value={sort} onChange={e => { setSort(e.target.value); setPage(0); setSelected(new Set()) }}>{sortOptions.map(([v,l]) => <option value={v} key={v}>{l}</option>)}</select></label><label className="small">Rows <select value={size} onChange={e => {setSize(Number(e.target.value)); setPage(0); setSelected(new Set())}}><option>25</option><option>50</option><option>100</option></select></label><button className="ghost small-btn" aria-pressed={!grid} onClick={() => { setGrid(false); setGrouped(false) }}>Table</button><button className="ghost small-btn" aria-pressed={grid && !grouped} onClick={() => { setGrid(true); setGrouped(false) }}>Photos</button><button className="ghost small-btn" aria-pressed={grid && grouped} onClick={() => { setGrid(true); setGrouped(true) }}>Grouped photos</button>{owner && <button className="ghost small-btn" onClick={() => void exportCsv()} disabled={busy || loading || !total}>Export CSV</button>}<button className="ghost small-btn" onClick={refresh} disabled={loading}>Refresh</button></div></div>
      {owner && !loading && chosen.length > 0 && <div className="catalogue-bulk"><strong>{chosen.length} selected</strong>{filters.view === 'ARCHIVED' ? <button disabled={busy} onClick={() => void bulk('restore')}>Restore selected</button> : <><button disabled={busy || !eligible.length} onClick={() => void bulk('restock')}>Mark {eligible.length} for restock</button><button className="ghost" disabled={busy || !eligible.length} onClick={() => setBulkArchive(true)}>Archive {eligible.length}</button></>}<button className="link" onClick={() => setSelected(new Set())}>Clear selection</button></div>}
      {owner && bulkArchive && <form className="catalogue-bulk" onSubmit={e => {e.preventDefault(); void bulk('archive')}}><label className="field">Reason to archive {eligible.length} sold-out variants<input value={reason} onChange={e => setReason(e.target.value)} required maxLength={255} /></label><button disabled={busy || !reason.trim()}>Confirm archive</button><button type="button" className="ghost" onClick={() => setBulkArchive(false)}>Cancel</button></form>}
      {error ? <div className="banner err" role="alert">{error} <button className="ghost" onClick={refresh}>Retry</button></div> : loading ? <div className="catalogue-loading" role="status">Loading articles…</div> : items.length === 0 ? <div className="catalogue-loading">No articles match. {anyFilter && <button className="link" onClick={() => set(NO_FILTERS)}>Reset filters</button>}</div> : grid ? grouped ? <ArticleGroupedGrid {...tableProps} /> : <ArticlePhotoGrid {...tableProps} /> : <ArticleTable {...tableProps} toggleAll={toggleAll} />}
      <div className="article-pagination"><span className="muted small">Page {page+1} of {pageCount}</span><div className="row-actions"><button className="ghost" disabled={page === 0 || loading || busy} onClick={() => {setSelected(new Set());setPage(p => p-1)}}>Previous</button><button className="ghost" disabled={page+1 >= pageCount || loading || busy} onClick={() => {setSelected(new Set());setPage(p => p+1)}}>Next</button></div></div>
    </section>
    {preview && <ArticleQuickView item={preview} onClose={() => setPreview(null)} onSelect={rememberScroll(onSelect)} onEdit={rememberScroll(onEdit)} onReceiveStock={rememberScroll(onReceiveStock)} onRefresh={refresh} />}
  </div>
}
