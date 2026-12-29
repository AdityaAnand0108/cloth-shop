import { useShopAccess } from '../../ShopAccess'
import type { ArticleListItem } from '../../api/types'
import { AddToCartButton } from '../cart/AddToCartButton'
import { amount, rupees } from '../../money'
import { ArticlePhoto, StockBadge } from './ArticleQuickView'

function Highlight({ text, query }: { text: string, query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!terms.length) return <>{text}</>
  const pattern = new RegExp(`(${terms.join('|')})`, 'ig')
  return <>{text.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}

type Props = { query: string, items: ArticleListItem[], selected: Set<number>, toggle: (id: number) => void, toggleAll: () => void, onSelect: (item: ArticleListItem) => void, onEdit: (id: number) => void }

export function ArticleTable({ query, items, selected, toggle, toggleAll, onSelect, onEdit }: Props) {
  const owner = useShopAccess().role === 'OWNER'
  return <div className="table-scroll catalogue-table"><table><thead><tr>
    <th><input type="checkbox" aria-label="Select all on this page" checked={items.length > 0 && items.every(a => selected.has(a.variantId))} onChange={toggleAll} /></th>
    <th>Article</th><th>Colour / size</th><th className="r">Avg cost</th><th className="r">Selling</th><th>Stock</th><th>Last sold / age</th><th>Actions</th>
  </tr></thead><tbody>{items.map(a => <tr key={a.variantId}>
    <td><input type="checkbox" aria-label={`Select ${a.articleCode}`} checked={selected.has(a.variantId)} onChange={() => toggle(a.variantId)} /></td>
    <td><div className="catalogue-identity"><ArticlePhoto url={a.photoUrl} name={`${a.displayName} in ${a.colour}`} onClick={() => onSelect(a)} /><div><button className="code-link" onClick={() => onSelect(a)}><Highlight text={a.articleCode} query={query} /></button><span><Highlight text={a.displayName} query={query} /></span></div></div></td>
    <td><span className="swatch sm" style={{ background: a.colourHex ?? 'transparent' }} />{a.colour}<span className="catalogue-size">{a.size}</span></td>
    <td className="r num">{amount(a.avgCost)}</td><td className="r num">{amount(a.sellingPrice)}</td><td><StockBadge item={a} /></td>
    <td className="small">{a.lastSaleAt ? new Date(a.lastSaleAt).toLocaleDateString('en-IN') : '—'}<small className="catalogue-size">{a.createdAt ? `${Math.max(0, Math.floor((Date.now() - Date.parse(a.createdAt)) / 86400000))}d in catalogue` : '—'}</small></td>
    <td><div className="row-actions">{a.status !== 'ARCHIVED' && <AddToCartButton variantId={a.variantId} qtyOnHand={Number(a.qtyOnHand)} iconOnly />}{owner && <button className="ghost small-btn" onClick={() => onEdit(a.variantId)}>Edit</button>}<button className="ghost small-btn" onClick={() => onSelect(a)} aria-label={`View ${a.articleCode}`}>View</button></div></td>
  </tr>)}</tbody></table></div>
}

export function ArticlePhotoGrid({ query, items, selected, toggle, onSelect, onEdit }: Omit<Props, 'toggleAll'>) {
  const owner = useShopAccess().role === 'OWNER'
  return <div className="catalogue-grid">{items.map(a => <article className="catalogue-tile" key={a.variantId}>
    <ArticlePhoto url={a.photoUrl} name={`${a.displayName} in ${a.colour}`} onClick={() => onSelect(a)} />
    <div className="catalogue-tile-content"><div className="catalogue-tile-heading"><button className="code-link" onClick={() => onSelect(a)}><Highlight text={a.articleCode} query={query} /></button><input type="checkbox" aria-label={`Select ${a.articleCode}`} checked={selected.has(a.variantId)} onChange={() => toggle(a.variantId)} /></div>
      <strong><Highlight text={a.displayName} query={query} /></strong><small>{a.colour} · {a.size}</small><StockBadge item={a} /><div className="catalogue-tile-heading"><strong>{rupees(a.sellingPrice)}</strong><div className="row-actions">{a.status !== 'ARCHIVED' && <AddToCartButton variantId={a.variantId} qtyOnHand={Number(a.qtyOnHand)} iconOnly />}{owner && <button className="ghost small-btn" onClick={() => onEdit(a.variantId)}>Edit</button>}</div></div></div>
  </article>)}</div>
}

/** Consolidate visible variants without loading additional products or images. */
export function ArticleGroupedGrid({ query, items, selected, toggle, onSelect, onEdit }: Omit<Props, 'toggleAll'>) {
  const owner = useShopAccess().role === 'OWNER'
  const groups = new Map<string, ArticleListItem[]>()
  for (const item of items) {
    const key = JSON.stringify([item.articleType, item.brand, item.material, item.displayName, item.colour])
    const group = groups.get(key) ?? []
    group.push(item); groups.set(key, group)
  }
  return <div className="catalogue-group-grid">{Array.from(groups.entries()).map(([key, group]) => {
    const first = group[0]
    const prices = group.map(item => Number(item.sellingPrice))
    const low = Math.min(...prices), high = Math.max(...prices)
    return <article className="catalogue-tile" key={key}>
      <ArticlePhoto url={first.photoUrl} name={`${first.displayName} in ${first.colour}`} onClick={() => onSelect(first)} />
      <div className="catalogue-tile-content"><strong><Highlight text={first.displayName} query={query} /></strong><small>{first.colour} · {group.length} {group.length === 1 ? 'size' : 'sizes'} on this page</small><strong>{rupees(low)}{low !== high ? ` – ${rupees(high)}` : ''}</strong>
        <div className="catalogue-group-variants">{group.map(item => <div key={item.variantId}><input type="checkbox" checked={selected.has(item.variantId)} onChange={() => toggle(item.variantId)} aria-label={`Select ${item.articleCode}`} /><button type="button" className="code-link" onClick={() => onSelect(item)}>{item.size}<small>{item.articleCode}</small></button><StockBadge item={item} />{item.status !== 'ARCHIVED' && <AddToCartButton variantId={item.variantId} qtyOnHand={Number(item.qtyOnHand)} iconOnly />}</div>)}</div>
        {owner && <button type="button" className="ghost" onClick={() => onEdit(first.variantId)}>Edit article group</button>}
      </div>
    </article>
  })}</div>
}
