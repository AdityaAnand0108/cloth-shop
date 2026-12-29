import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { ArticleFilters, ArticleListItem, ArticleSearchSummary } from '../../api/types'

export function useArticleSearch(filters: ArticleFilters, page: number, size: number, sort: string, revision: number) {
  const [items, setItems] = useState<ArticleListItem[]>([])
  const [total, setTotal] = useState(0)
  const [summary, setSummary] = useState<ArticleSearchSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [summaryError, setSummaryError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const timer = window.setTimeout(() => {
      api.listArticles(filters, controller.signal, page, size, sort).then(result => {
        if (controller.signal.aborted) return
        setItems(result.content)
        setTotal(result.totalElements)
      }).catch((e: Error) => {
        if (!controller.signal.aborted) setError(e.message)
      }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 250)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [filters, page, size, sort, revision])

  useEffect(() => {
    const controller = new AbortController()
    setSummary(null)
    setSummaryError(false)
    const timer = window.setTimeout(() => {
      api.articleSearchSummary(filters, controller.signal).then(value => {
        if (!controller.signal.aborted) setSummary(value)
      }).catch(() => { if (!controller.signal.aborted) setSummaryError(true) })
    }, 350)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [filters, revision])

  return { items, total, summary, loading, error, summaryError }
}
