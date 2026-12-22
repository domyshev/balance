import { useSelector } from 'react-redux'

import type { RootState } from '../../store'

export function useActivityTypeFilter() {
  return useSelector((state: RootState) => state.ui.activityType)
}
