import { getAccessToken } from '../auth'
import { preparePhoto } from './preparePhoto'
import type {
  AddArticleBatchRequest, AddArticleBatchResponse, AddArticleRequest, AddArticleResponse, ApiError, ArticleDetail, ArticleFilters,
  ArticleListItem, ArticleSearchSummary, Bill, CartArticle, CheckoutRequest, DaySummary, DashboardReport, LookupItem,
  Lookups, Page, PreviewResponse, WholesalerItem, InventoryReceiptRequest, InventoryReceiptResponse, ArticleEditGroup,
  CustomerSummary, ReturnRequest, ReturnResult,
  StockAlertKind, StockAlerts,
  ReturnableBill,
} from './types'

const BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1'

export class HttpError extends Error {
  constructor(public status: number, public body: ApiError) {
    super(body?.message ?? `Request failed (${status})`)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken()
  if (!token) {
    window.dispatchEvent(new Event('shop-access-denied'))
    throw new Error('Please sign in again.')
  }
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  })

  if (!res.ok) {
    if (res.status === 401 || (res.status === 403 && path === '/staff/me')) window.dispatchEvent(new Event('shop-access-denied'))
    let body: ApiError
    try {
      body = await res.json()
    } catch {
      body = { code: 'NETWORK', message: res.statusText, details: {} }
    }
    throw new HttpError(res.status, body)
  }

  return res.status === 204 ? (undefined as T) : res.json()
}

let lookupCache: { value: Promise<Lookups>; expires: number } | undefined
export function clearLookupCache() { lookupCache = undefined }
window.addEventListener('shop-access-denied', clearLookupCache)

export const api = {
  currentStaff: () => request<import('./types').CurrentStaff>('/staff/me'),
  staffAccounts: () => request<import('./types').StaffAccount[]>('/staff/users'),
  linkStaffAccount: (body: { name: string; email: string; role: import('./types').StaffRole; subject: string }) =>
    request<import('./types').StaffAccount>('/staff/users', { method: 'POST', body: JSON.stringify(body) })
      .then(value => { clearLookupCache(); return value }),
  lookups: () => {
    if (lookupCache && lookupCache.expires > Date.now()) return lookupCache.value
    const value = request<Lookups>('/lookups').catch(error => { if (lookupCache?.value === value) clearLookupCache(); throw error })
    lookupCache = { value, expires: Date.now() + 60_000 }
    return value
  },

  createBrand: (name: string, code?: string) =>
    request<LookupItem>('/brands', {
      method: 'POST',
      body: JSON.stringify({ name, code: code || null }),
    }).then(value => { clearLookupCache(); return value }),

  createWholesaler: (body: { name: string; phone: string; address: string }) =>
    request<WholesalerItem>('/wholesalers', {
      method: 'POST',
      body: JSON.stringify(body),
    }).then(value => { clearLookupCache(); return value }),

  previewCode: (body: {
    articleTypeId: number; brandId: number; materialId: number
    colourId: number; sizeId: number
  }) =>
    request<PreviewResponse>('/articles/preview-code', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  previewBatch: (variants: Array<{ articleTypeId: number; brandId: number; materialId: number; colourId: number; sizeId: number }>, signal?: AbortSignal) =>
    request<PreviewResponse[]>('/articles/preview-batch', { method: 'POST', body: JSON.stringify({ variants }), signal }),

  /**
   * The idempotency key is generated once when the form is opened and reused for
   * every retry of the same submission, so a double-tap cannot add stock twice.
   */
  addArticle: (body: AddArticleRequest, idempotencyKey: string) =>
    request<AddArticleResponse>('/articles', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    }),

  addArticleBatch: (body: AddArticleBatchRequest, idempotencyKey: string) =>
    request<AddArticleBatchResponse>('/articles/batch', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    }),

  receiveInventory: (body: InventoryReceiptRequest, idempotencyKey: string) =>
    request<InventoryReceiptResponse>('/articles/receive', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    }),

  setReorderLevel: (variantId: number, reorderLevel: number) =>
    request<{ reorderLevel: number }>(`/articles/${variantId}/reorder-level`, {
      method: 'PATCH', body: JSON.stringify({ reorderLevel }),
    }),

  articleEditGroup: (variantId: number) => request<ArticleEditGroup>(`/articles/${variantId}/edit-group`),
  updateArticleEditGroup: (variantId: number, body: {
    displayName: string; articleTypeId: number; brandId: number; materialId: number; reason: string
    variants: Array<{ variantId: number; colourId: number; sizeId: number; sellingPrice: number; reorderLevel: number }>
  }) => request<void>(`/articles/${variantId}/edit-group`, { method: 'PUT', body: JSON.stringify(body) }),
  adjustArticleStock: (variantId: number, quantityOnHand: number, reason: string) =>
    request<{ qtyOnHand: number }>(`/articles/${variantId}/adjustment`, {
      method: 'POST', body: JSON.stringify({ quantityOnHand, reason }),
    }),
  recordOwnerUse: (variantId: number, quantity: number, owner: string, note?: string) =>
    request<import('./types').OwnerUseResponse>(`/articles/${variantId}/owner-use`, {
      method: 'POST', body: JSON.stringify({ quantity, owner, note }),
    }),

  uploadArticlePhoto: async (variantId: number, file: File) => {
    const compressed = await preparePhoto(file)
    const form = new FormData()
    form.append('file', compressed)
    for (let attempt = 0; ; attempt++) {
      try {
        return await request<{ url: string }>(`/articles/${variantId}/photo`, { method: 'POST', body: form })
      } catch (error) {
        if (attempt >= 2 || (error instanceof HttpError && ![429, 502, 503, 504].includes(error.status))) throw error
        await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
      }
    }
  },
  deleteArticlePhoto: (variantId: number) =>
    request<void>(`/articles/${variantId}/photo`, { method: 'DELETE' }),
  archiveArticle: (variantId: number, reason: string) =>
    request<void>(`/articles/${variantId}/archive`, { method: 'POST', body: JSON.stringify({ reason }) }),
  restoreArticle: (variantId: number) =>
    request<void>(`/articles/${variantId}/restore`, { method: 'POST' }),
  setAwaitingRestock: (variantId: number, awaiting: boolean) =>
    request<void>(`/articles/${variantId}/awaiting-restock`, { method: 'PATCH', body: JSON.stringify({ awaiting }) }),

  article: (variantId: number) => request<ArticleDetail>(`/articles/${variantId}`),
  articleByCode: (code: string) => request<ArticleDetail>(`/articles/by-code/${encodeURIComponent(code)}`),

  /**
   * Blank filters are left off the query string entirely, so the server sees "any"
   * rather than having to interpret an empty value. Pass a signal to drop the
   * response of a search the user has already typed past.
   */
  listArticles: (filters: Partial<ArticleFilters> = {}, signal?: AbortSignal, page = 0, size = 200, sort = 'RELEVANCE', includePhotos = true) => {
    const params = new URLSearchParams({ size: String(size), page: String(page), sort, includePhotos: String(includePhotos) })
    for (const [key, value] of Object.entries(filters)) {
      if (value) params.set(key, value)
    }
    return request<Page<ArticleListItem>>(`/articles?${params}`, { signal })
  },

  articleSearchSummary: (filters: Partial<ArticleFilters> = {}, signal?: AbortSignal) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
    return request<ArticleSearchSummary>(`/articles/summary?${params}`, { signal })
  },

  /**
   * The cart lives in the browser and can be hours old, so it re-asks the server for
   * price, cost and stock before anything is charged rather than trusting itself.
   */
  priceCheck: (variantIds: number[]) =>
    request<CartArticle[]>('/sales/price-check', {
      method: 'POST',
      body: JSON.stringify({ variantIds }),
    }),

  /**
   * Ring up the cart. The key is minted once per cart, so the counter tapping
   * "Complete sale" twice gets the same bill back instead of selling the goods again.
   */
  checkout: (body: CheckoutRequest, idempotencyKey: string) =>
    request<Bill>('/sales', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    }),

  bill: (id: number) => request<Bill>(`/sales/${id}`),
  updateBillPrices: (id: number, lines: Array<{ lineId: number; unitPrice: number }>, total: number) =>
    request<Bill>(`/sales/${id}/prices`, { method: 'PUT', body: JSON.stringify({ lines, total }) }),

  /** Today by default; pass an ISO date to look back at a previous day. */
  day: (date?: string) =>
    request<DaySummary>(`/sales/day${date ? `?date=${date}` : ''}`),

  dashboardReport: (from: string, to: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ from, to })
    return request<DashboardReport>(`/dashboard/report?${params}`, { signal })
  },
  stockAlerts: (kind: StockAlertKind, page = 0) =>
    request<StockAlerts>(`/dashboard/stock-alerts?kind=${kind}&page=${page}`),

  searchCustomers: (q: string) =>
    request<CustomerSummary[]>(`/customers?q=${encodeURIComponent(q)}`),

  customerBills: (customerId: number) => request<import('./types').BillSummary[]>(`/customers/${customerId}/bills`),
  allBills: (q = '', page = 0, size = 50, from?: string, to?: string) => {
    const params = new URLSearchParams({ q, page: String(page), size: String(size) })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return request<Page<import('./types').BillSummary>>(`/sales?${params}`)
  },
  existingBillNumbers: (billNumbers: string[]) =>
    request<string[]>('/sales/existing-bill-numbers', { method: 'POST', body: JSON.stringify(billNumbers) }),

  returnSale: (saleId: number, body: ReturnRequest, idempotencyKey: string) =>
    request<ReturnResult>(`/sales/${saleId}/returns`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    }),

  returnableBill: (saleId: number) => request<ReturnableBill>(`/sales/${saleId}/returnable`),

  confirmWhatsAppSent: (saleId: number) => request<Bill>(`/sales/${saleId}/whatsapp-confirm`, {
    method: 'POST', body: JSON.stringify({ sent: true }),
  }),

  importSales: (bills: CheckoutRequest[], idempotencyKey: string) =>
    request<{ bills: Bill[] }>('/sales/import-batch', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ bills }),
    }),
}
