import { useEffect, useState } from 'react'

export function useStoredPreference<T>(name: string, initialValue: T) {
  const key = `balance:${name}`
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key)
      return stored === null ? initialValue : JSON.parse(stored) as T
    } catch {
      return initialValue
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // The preference remains usable in memory if storage is unavailable.
    }
  }, [key, value])

  return [value, setValue] as const
}

export function useRecordView(section: string) {
  return useStoredPreference<'tiles' | 'table'>(`${section}:view`, 'tiles')
}
