import type { ArticleListItem } from '../../api/types'
import { AddToCartButton } from '../cart/AddToCartButton'
import { amount } from '../../money'
import { ArticlePhoto, StockBadge } from './ArticleQuickView'

function Highlight({ text, query }: { text: string, query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\type Props = { items:'))
  if (!terms.length) return <>{text}</>
  const pattern = new RegExp(`(${terms.join('|')})`, 'ig')
  return <>{text.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}

type Props = { query: string, items: ArticleListItem[], selected: Set<number>, toggle: (id: number) => void, toggleAll: () => void, onSelect: (item: ArticleListItem) => void, onEdit: (id: number) => void }

export function ArticleTable({ query, items, selected, toggle, toggleAll, onSelect, onEdit }: Props) {
  return <div className="table-scroll catalogue-table"><table><thead><tr>
    <th><input type="checkbox" aria-label="Select all on this page" checked={items.length > 0 && items.every(a => selected.has(a.variantId))} onChange={toggleAll} /></th>
    <th>Article</th><th>Colour / size</th><th className="r">Avg cost</th><th className="r">Selling</th><th>Stock</th><th>Last sold / age</th><th>Actions</th>
  </tr></thead><tbody>{items.map(a => <tr key={a.variantId}>
    <td><input type="checkbox" aria-label={`Select ${a.articleCode}`} checked={selected.has(a.variantId)} onChange={() => toggle(a.variantId)} /></td>
    <td><div className="catalogue-identity"><ArticlePhoto url={a.photoUrl} name={`${a.displayName} in ${a.colour}`} onClick={() => onSelect(a)} /><div><button className="code-link" onClick={() => onSelect(a)}><Highlight text={a.articleCode} query={query} /></button><span><Highlight text={a.displayName} query={query} /></span></div></div></td>
    <td><span className="swatch sm" style={{ background: a.colourHex ?? 'transparent' }} />{a.colour}<span className="catalogue-size">{a.size}</span></td>
    <td className="r num">{amount(a.avgCost)}</td><td className="r num">{amount(a.sellingPrice)}</td><td><StockBadge item={a} /></td>
    <td className="small">{a.lastSaleAt ? new Date(a.lastSaleAt).toLocaleDateString('en-IN') : '—'}<small className="catalogue-size">{a.createdAt ? `${Math.max(0, Math.floor((Date.now() - Date.parse(a.createdAt)) / 86400000))}d in catalogue` : '—'}</small></td>
    <td><div className="row-actions">{a.status !== 'ARCHIVED' && <AddToCartButton variantId={a.variantId} qtyOnHand={Number(a.qtyOnHand)} iconOnly />}<button className="ghost small-btn" onClick={() => onEdit(a.variantId)}>Edit</button><button className="ghost small-btn" onClick={() => onSelect(a)} aria-label={`View ${a.articleCode}`}>View</button></div></td>
  </tr>)}</tbody></table></div>
}

export function ArticlePhotoGrid({ query, items, selected, toggle, onSelect, onEdit }: Omit<Props, 'toggleAll'>) {
  return <div className="catalogue-grid">{items.map(a => <article className="catalogue-tile" key={a.variantId}>
    <ArticlePhoto url={a.photoUrl} name={`${a.displayName} in ${a.colour}`} onClick={() => onSelect(a)} />
    <div className="catalogue-tile-content"><div className="catalogue-tile-heading"><button className="code-link" onClick={() => onSelect(a)}><Highlight text={a.articleCode} query={query} /></button><input type="checkbox" aria-label={`Select ${a.articleCode}`} checked={selected.has(a.variantId)} onChange={() => toggle(a.variantId)} /></div>
      <strong><Highlight text={a.displayName} query={query} /></strong><small>{a.colour} · {a.size}</small><StockBadge item={a} /><div className="catalogue-tile-heading"><strong>{amount(a.sellingPrice)}</strong><div className="row-actions">{a.status !== 'ARCHIVED' && <AddToCartButton variantId={a.variantId} qtyOnHand={Number(a.qtyOnHand)} iconOnly />}<button className="ghost small-btn" onClick={() => onEdit(a.variantId)}>Edit</button></div></div></div>
  </article>)}</div>
}
