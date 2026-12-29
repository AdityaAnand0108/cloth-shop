import { createContext, useContext } from 'react'
import type { CurrentStaff } from './api/types'

export const ShopAccess = createContext<CurrentStaff | null>(null)
export function useShopAccess() {
  const staff = useContext(ShopAccess)
  if (!staff) throw new Error('Shop access is unavailable.')
  return staff
}
