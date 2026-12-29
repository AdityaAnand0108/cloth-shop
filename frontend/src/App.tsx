import { ShopAccess } from './ShopAccess'
import { StaffPage } from './features/staff/StaffPage'
import type { CurrentStaff } from './api/types'
import { ToastProvider } from './ToastContext'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { authClient } from './auth'
import { LoginPage } from './features/auth/LoginPage'
import { api, clearLookupCache } from './api/client'
import type { ArticleFilters, Bill, StockAlertKind } from './api/types'
import { AddArticlePage } from './features/articles/AddArticlePage'
import { ArticleDetailPage } from './features/articles/ArticleDetailPage'
import { EditArticlePage } from './features/articles/EditArticlePage'
import { ArticleListPage, NO_FILTERS } from './features/articles/ArticleListPage'
import { BillPage } from './features/cart/BillPage'
import { CartBar } from './features/cart/CartBar'
import { CartPage } from './features/cart/CartPage'
import { CartProvider } from './features/cart/CartContext'
import { DashboardPage } from './features/dashboard/DashboardPage'
import { StockAlertsPage } from './features/dashboard/StockAlertsPage'
const ImportPage = lazy(() => import('./features/import/ImportPage').then(module => ({ default: module.ImportPage })))
import { ReceiveStockPage } from './features/inventory/ReceiveStockPage'
import { OwnerUsePage } from './features/inventory/OwnerUsePage'
import { CustomerPage } from './features/customers/CustomerPage'
import { ReturnPage } from './features/sales/ReturnPage'
import { BillsPage } from './features/sales/BillsPage'

type View =
  | { name: 'dashboard' }
  | { name: 'staff' }
  | { name: 'stock-alerts'; kind: StockAlertKind }
  | { name: 'add-article' }
  | { name: 'articles' }
  | { name: 'article'; variantId: number }
  | { name: 'edit-article'; variantId: number }
  | { name: 'cart' }
  /** A bill just rung up is carried in whole; an older one is fetched by id. */
  | { name: 'bill'; bill?: Bill; billId?: number }
  | { name: 'import'; kind: 'inventory' | 'sales' }
  | { name: 'receive-stock'; variantId?: number }
  | { name: 'owner-use' }
  | { name: 'customers' }
  | { name: 'bills'; from?: string; to?: string }
  | { name: 'return'; saleId: number }

export default function App() {
  const { data: session, isPending } = authClient.useSession()
  const [staff, setStaff] = useState<CurrentStaff | null>(null)
  const [access, setAccess] = useState<'loading' | 'allowed' | 'denied'>('loading')
  useEffect(() => {
    let live = true
    clearLookupCache()
    setAccess('loading')
    if (session) api.currentStaff().then(value => { if (live) { setStaff(value); setAccess('allowed') } })
      .catch(() => { if (live) setAccess('denied') })
    return () => { live = false }
  }, [session?.user.id])
  useEffect(() => {
    const deny = () => setAccess('denied')
    window.addEventListener('shop-access-denied', deny)
    return () => window.removeEventListener('shop-access-denied', deny)
  }, [])
  if (isPending) return <p>Checking your session.</p>
  if (!session) return <LoginPage />
  if (access === 'loading') return <p>Checking shop access.</p>
  if (access === 'denied') return <main className="page"><h1>Shop access unavailable</h1><p>Your account must be an active shop user. Check your connection or sign in again.</p><button onClick={() => location.reload()}>Retry</button><button onClick={() => void authClient.signOut()}>Sign out</button></main>
  if (!staff) return null
  return <ShopAccess.Provider value={staff}><ToastProvider><CartProvider key={session.user.id} userId={session.user.id} owner={staff.role === 'OWNER'}><Shell key={session.user.id} userName={session.user.name || staff.name} owner={staff.role === 'OWNER'} /></CartProvider></ToastProvider></ShopAccess.Provider>
}

function Shell({ userName, owner }: { userName: string; owner: boolean }) {
  const [view, setView] = useState<View>(owner ? { name: 'dashboard' } : { name: 'articles' })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  // Held here so it survives opening an article and coming back.
  const [filters, setFilters] = useState<ArticleFilters>(NO_FILTERS)
  const [articlePage, setArticlePage] = useState(0)
  const [articleSize, setArticleSize] = useState(25)
  const [articleSort, setArticleSort] = useState('RELEVANCE')
  const [articleGrid, setArticleGrid] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  const articleScroll = useRef(0)

  const toDashboard = () => setView(owner ? { name: 'dashboard' } : { name: 'articles' })
  const toArticles = () => setView({ name: 'articles' })
  const toCart = () => setView({ name: 'cart' })
  const openArticle = (variantId: number) => setView({ name: 'article', variantId })
  const editArticle = (variantId: number) => owner && setView({ name: 'edit-article', variantId })
  const openBill = (billId: number) => setView({ name: 'bill', billId })

  const page = () => {
    switch (view.name) {
      case 'staff':
        return owner ? <StaffPage onBack={toDashboard} /> : null
      case 'add-article':
        return <AddArticlePage onBack={toDashboard} />
      case 'articles':
        return (
          <ArticleListPage
            onBack={toDashboard}
            onSelect={openArticle}
            onEdit={editArticle}
            filters={filters}
            setFilters={setFilters}
            page={articlePage}
            setPage={setArticlePage}
            size={articleSize}
            setSize={setArticleSize}
            sort={articleSort}
            setSort={setArticleSort}
            grid={articleGrid}
            setGrid={setArticleGrid}
            savedScroll={articleScroll}
            onAdd={() => setView({ name: 'add-article' })}
            onReceiveStock={variantId => setView({ name: 'receive-stock', variantId })}
          />
        )
      case 'article':
        return (
          <ArticleDetailPage
            variantId={view.variantId}
            onBack={toArticles}
            onOpenArticle={openArticle}
              onEdit={editArticle}
            onReceiveStock={variantId => setView({ name: 'receive-stock', variantId })}
          />
        )
      case 'edit-article':
        return <EditArticlePage variantId={view.variantId} onBack={toArticles} />
      case 'cart':
        return (
          <CartPage
            onBack={toDashboard}
            onBrowse={toArticles}
            onBilled={bill => setView({ name: 'bill', bill })}
            onOpenArticle={openArticle}
          />
        )
      case 'bill':
        return (
          <BillPage
            bill={view.bill}
            billId={view.billId}
            onNewSale={toArticles}
            onBack={toDashboard}
            onReturn={() => setView({ name: 'return', saleId: view.billId ?? view.bill!.id })}
          />
        )
      case 'import':
        return <ImportPage kind={view.kind} onBack={toDashboard} />
      case 'receive-stock':
        return <ReceiveStockPage initialVariantId={view.variantId} onBack={() => view.variantId ? openArticle(view.variantId) : toDashboard()} />
      case 'owner-use':
        return <OwnerUsePage onBack={toDashboard} />
      case 'customers':
        return <CustomerPage onBack={toDashboard} onOpenBill={openBill} />
      case 'bills':
        return <BillsPage onBack={toDashboard} onOpenBill={openBill} onReturn={saleId => setView({ name: 'return', saleId })} initialFrom={view.from} initialTo={view.to} />
      case 'stock-alerts':
        return <StockAlertsPage initialKind={view.kind} onBack={toDashboard} onOpenArticle={openArticle} onRestock={variantId => setView({ name: 'receive-stock', variantId })} />
      case 'return':
        return <ReturnPage saleId={view.saleId} onBack={() => openBill(view.saleId)} onOpenBill={openBill} />
      default:
        return (
          <DashboardPage
            userName={userName}
            onAdd={() => setView({ name: 'add-article' })}
            onViewArticles={toArticles}
            onOpenCart={toCart}
            onOpenBill={openBill}
            onViewBills={(from, to) => setView({ name: 'bills', from, to })}
            onReceiveStock={() => setView({ name: 'receive-stock' })}
            onRestockArticle={variantId => setView({ name: 'receive-stock', variantId })}
            onViewStockAlerts={kind => setView({ name: 'stock-alerts', kind })}
            onOpenArticle={openArticle}
          />
        )
    }
  }

  // The bar follows the cart everywhere except the two screens that already are the
  // cart — on those it would only repeat what fills the page.
  const showCartBar = view.name !== 'cart' && view.name !== 'bill' && view.name !== 'staff' && view.name !== 'return'

  return (
    <div className="app-frame">
      <aside className="app-sidebar" aria-label="Main navigation">
        <div className="app-brand"><span className="app-brand-mark">B</span><span>BFlex</span><button type="button" className="mobile-menu-toggle" aria-expanded={mobileMenuOpen} aria-controls="shop-navigation" onClick={() => setMobileMenuOpen(open => !open)}>{mobileMenuOpen ? 'Close' : 'Menu'}</button></div>
        <nav id="shop-navigation" className={`app-nav ${mobileMenuOpen ? 'mobile-open' : ''}`} onClickCapture={() => setMobileMenuOpen(false)}>
          {owner &&           <button type="button" className={view.name === 'dashboard' ? 'active' : ''} onClick={toDashboard}><span aria-hidden="true">⌂</span>Overview</button>}
          <button type="button" className={view.name === 'articles' || view.name === 'article' || view.name === 'edit-article' ? 'active' : ''} onClick={toArticles}><span aria-hidden="true">▤</span>Articles</button>
          {owner &&           <button type="button" className={view.name === 'add-article' ? 'active' : ''} onClick={() => setView({ name: 'add-article' })}><span aria-hidden="true">＋</span>Add article</button>}
          {owner &&           <button type="button" className={view.name === 'receive-stock' ? 'active' : ''} onClick={() => setView({ name: 'receive-stock' })}><span aria-hidden="true">⇩</span>Receive stock</button>}
          {owner &&           <button type="button" className={view.name === 'owner-use' ? 'active' : ''} onClick={() => setView({ name: 'owner-use' })}><span aria-hidden="true">↘</span>Owner use</button>}
          <button type="button" className={view.name === 'cart' || (view.name === 'bill' && view.bill) ? 'active' : ''} onClick={toCart}><span aria-hidden="true">▱</span>Sales cart</button>
          <button type="button" className={view.name === 'customers' ? 'active' : ''} onClick={() => setView({ name: 'customers' })}><span aria-hidden="true">♙</span>Customers</button>
          <button type="button" className={view.name === 'bills' || view.name === 'return' || (view.name === 'bill' && !view.bill) ? 'active' : ''} onClick={() => setView({ name: 'bills' })}><span aria-hidden="true">▣</span>All bills</button>
          {owner && <button type="button" className={view.name === 'staff' ? 'active' : ''} onClick={() => setView({ name: 'staff' })}><span aria-hidden="true">♙</span>User management</button>}
          <button type="button" onClick={() => void authClient.signOut()}>Sign out</button>{owner && <><div className="app-nav-label">Data tools</div>
          <button type="button" className={view.name === 'import' && view.kind === 'inventory' ? 'active' : ''} onClick={() => setView({ name: 'import', kind: 'inventory' })}><span aria-hidden="true">⇧</span>Import inventory</button>
          <button type="button" className={view.name === 'import' && view.kind === 'sales' ? 'active' : ''} onClick={() => setView({ name: 'import', kind: 'sales' })}><span aria-hidden="true">⇧</span>Import sales</button></>}
        </nav>
      </aside>
      <main className="app-main">
        <Suspense fallback={<div className="page" role="status">Loading page…</div>}>{page()}</Suspense>
        {showCartBar && <CartBar onOpenCart={toCart} />}
      </main>
    </div>
  )
}
