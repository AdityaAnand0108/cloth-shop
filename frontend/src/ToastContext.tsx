import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

type Tone = 'ok' | 'err' | 'warn' | 'info'
type Toast = { id: number; tone: Tone; text: string }
const ToastContext = createContext<(tone: Tone, text: string) => void>(() => {})
export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const next = useRef(0)
  const timers = useRef(new Map<number, number>())
  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id)); timers.current.delete(id)
    setItems(current => current.filter(item => item.id !== id))
  }, [])
  const notify = useCallback((tone: Tone, text: string) => {
    const id = ++next.current
    setItems(current => [...current.filter(item => item.text !== text), { id, tone, text }].slice(-4))
    if (tone === 'ok' || tone === 'info') timers.current.set(id, window.setTimeout(() => dismiss(id), 4500))
  }, [dismiss])
  useEffect(() => () => { timers.current.forEach(timer => window.clearTimeout(timer)) }, [])
  return <ToastContext.Provider value={notify}>{children}<div className="toast-stack" aria-label="Notifications">{items.map(item => <div key={item.id} className={`banner toast ${item.tone}`} role={item.tone === 'err' ? 'alert' : 'status'}><span>{item.text}</span><button type="button" className="ghost small-btn" aria-label="Dismiss notification" onClick={() => dismiss(item.id)}>×</button></div>)}</div></ToastContext.Provider>
}
