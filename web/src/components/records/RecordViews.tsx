import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Alert, Box, Button, CircularProgress, IconButton, Menu, MenuItem, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material'
import GridViewRounded from '@mui/icons-material/GridViewRounded'
import TableRowsRounded from '@mui/icons-material/TableRowsRounded'
import MoreVertRounded from '@mui/icons-material/MoreVertRounded'
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type ColumnSizingState, type Header } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'

import { useStoredPreference } from './useStoredPreference'

export function RecordViewToggle({ view, onChange }: { view: 'tiles' | 'table'; onChange: (view: 'tiles' | 'table') => void }) {
  return <ToggleButtonGroup exclusive size="small" value={view} aria-label="View" onChange={(_, next: typeof view | null) => { if (next) onChange(next) }}
    sx={{ ml: 'auto', flexShrink: 0, '& .MuiToggleButton-root': { px: 1, py: 0.5 } }}>
    <Tooltip arrow title="Table"><ToggleButton value="table" aria-label="Table view"><TableRowsRounded fontSize="small" /></ToggleButton></Tooltip>
    <Tooltip arrow title="Tiles"><ToggleButton value="tiles" aria-label="Tile view"><GridViewRounded fontSize="small" /></ToggleButton></Tooltip>
  </ToggleButtonGroup>
}

export type RecordColumn<T> = {
  id: string
  header: string
  size?: number
  render: (item: T) => ReactNode
}

type PageQuery<T> = {
  currentData?: { pages: { items: T[] }[] }
  isFetching: boolean
  isError: boolean
  isFetchNextPageError?: boolean
  hasNextPage: boolean
  fetchNextPage: () => unknown
  refetch: () => unknown
}

interface RecordsProps<T> {
  section: string
  label: string
  view: 'tiles' | 'table'
  query: PageQuery<T>
  columns: RecordColumn<T>[]
  renderTile: (item: T) => ReactNode
  empty: ReactNode
  pageItems?: (pages: { items: T[] }[]) => T[]
  filterKey?: string
}

export function RecordViews<T extends { id: string }>({ section, label, query, view, empty, renderTile, columns, pageItems, filterKey }: RecordsProps<T>) {
  const pages = query.currentData?.pages
  const items = useMemo(() => {
    if (!pages) return []
    const records = pageItems ? pageItems(pages) : pages.flatMap((page) => page.items)
    const seen = new Set<string>()
    return records.filter(({ id }) => {
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
  }, [pages, pageItems])

  if (!items.length) {
    if (query.isError) return <Alert severity="error" action={<Button onClick={() => query.refetch()}>Retry</Button>}>{label} could not be loaded.</Alert>
    if (!pages) return <CircularProgress size={26} aria-label={`Loading ${label.toLowerCase()}`} />
    return <>{empty}</>
  }

  return <Stack spacing={1}>
    <Box key={filterKey ?? section}>
      {view === 'table'
        ? <VirtualTable section={section} label={label} items={items} columns={columns} query={query} />
        : <VirtualTiles label={label} items={items} renderTile={renderTile} query={query} />}
    </Box>
    {query.isError && <Alert severity="error" action={<Button onClick={() => query.isFetchNextPageError ? query.fetchNextPage() : query.refetch()}>Retry</Button>}>
      {query.isFetchNextPageError ? 'The next page could not be loaded.' : `${label} could not be refreshed.`}
    </Alert>}
    {query.isFetching && <Typography role="status" variant="caption" color="text.secondary">Loading {label.toLowerCase()}…</Typography>}
  </Stack>
}

const viewportStyle = {
  maxHeight: { xs: '70dvh', sm: '76dvh' },
  overflow: 'auto',
  scrollbarWidth: 'thin',
  borderRadius: 2,
}

function useVirtualRecords(count: number, estimate: number, query: PageQuery<unknown>, itemKey: (index: number) => string, scrollMargin = 0) {
  const viewport = useRef<HTMLDivElement>(null)
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({
    count,
    getScrollElement: () => viewport.current,
    estimateSize: () => estimate,
    getItemKey: itemKey,
    overscan: 4,
    scrollMargin,
    initialRect: { height: 560, width: 0 },
  })
  const rows = virtual.getVirtualItems()
  const last = rows.at(-1)?.index ?? -1
  const { hasNextPage, isFetching, isError, fetchNextPage } = query
  useEffect(() => {
    if (last >= 0 && last >= count - 2 && hasNextPage && !isFetching && !isError) void fetchNextPage()
  }, [count, last, hasNextPage, isFetching, isError, fetchNextPage])
  return { virtual, viewport, rows }
}

function VirtualTiles<T extends { id: string }>({ label, items, renderTile, query }: {
  label: string
  items: T[]
  renderTile: (item: T) => ReactNode
  query: PageQuery<T>
}) {
  const theme = useTheme()
  const twoColumns = useMediaQuery(theme.breakpoints.up('md'))
  const lanes = twoColumns ? 2 : 1
  const rowKey = useCallback((index: number) => `${lanes}:${items[index * lanes]?.id ?? index}`, [items, lanes])
  const { virtual, viewport, rows } = useVirtualRecords(Math.ceil(items.length / lanes), 192, query, rowKey)
  return <Box ref={viewport} tabIndex={0} role="region" aria-label={`${label} tiles`} sx={viewportStyle}>
    <Box role="list" sx={{ position: 'relative', height: virtual.getTotalSize() }}>
      {rows.map((row) => <Box role="presentation" key={row.key} data-index={row.index} ref={virtual.measureElement} sx={{
        position: 'absolute', top: 0, width: '100%', transform: `translateY(${row.start}px)`, pb: 1.5,
        display: 'grid', gridTemplateColumns: `repeat(${lanes}, minmax(0, 1fr))`, gap: 1.5,
      }}>
        {items.slice(row.index * lanes, (row.index + 1) * lanes).map((item) =>
          <Box role="listitem" key={item.id} sx={{ minWidth: 0 }}>{renderTile(item)}</Box>)}
      </Box>)}
    </Box>
  </Box>
}

const headerHeight = 44

function VirtualTable<T extends { id: string }>({ section, label, items, columns, query }: {
  section: string
  label: string
  items: T[]
  columns: RecordColumn<T>[]
  query: PageQuery<T>
}) {
  const [storedOrder, storeOrder] = useStoredPreference<string[]>(`${section}:column-order`, [])
  const [columnSizing, setColumnSizing] = useStoredPreference<ColumnSizingState>(`${section}:column-widths`, {})
  const [columnMenu, setColumnMenu] = useState<{ id: string; anchor: HTMLElement }>()
  const definitions = useMemo<ColumnDef<T>[]>(() => columns.map(({ id, header, size, render }) => ({
    id, header, size: size ?? 150, cell: ({ row }) => render(row.original),
  })), [columns])
  const columnIds = columns.map(({ id }) => id)
  const columnOrder = [...storedOrder.filter((id) => columnIds.includes(id)), ...columnIds.filter((id) => !storedOrder.includes(id))]
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: items, columns: definitions, getCoreRowModel: getCoreRowModel(), getRowId: ({ id }) => id,
    defaultColumn: { minSize: 88, maxSize: 640 },
    state: { columnOrder, columnSizing }, onColumnSizingChange: setColumnSizing,
  })
  const records = table.getRowModel().rows
  const rowKey = useCallback((index: number) => records[index]?.id ?? String(index), [records])
  const { virtual, viewport, rows } = useVirtualRecords(records.length, 52, query, rowKey, headerHeight)
  const headers = table.getLeafHeaders()
  const gridTemplateColumns = headers.map((header) => `${header.getSize()}px`).join(' ')
  const menuIndex = columnMenu ? columnOrder.indexOf(columnMenu.id) : -1

  function moveColumn(index: number, target: number) {
    if (index < 0 || target < 0 || index === target || target >= columnOrder.length) return
    const order = [...columnOrder]
    const id = order[index]
    if (!id) return
    order.splice(index, 1)
    order.splice(target, 0, id)
    storeOrder(order)
  }

  function resizeByKey(event: React.KeyboardEvent, header: Header<T, unknown>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home') return
    event.preventDefault()
    if (event.key === 'Home') {
      header.column.resetSize()
      return
    }
    const size = header.getSize() + (event.key === 'ArrowLeft' ? -12 : 12)
    setColumnSizing({ ...columnSizing, [header.column.id]: Math.max(88, Math.min(640, size)) })
  }

  return <Box ref={viewport} tabIndex={0} role="region" aria-label={`${label} table scroll area`}
    sx={{ ...viewportStyle, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
    <Box role="table" aria-label={label} aria-rowcount={query.hasNextPage ? -1 : records.length + 1} sx={{ width: table.getTotalSize(), minWidth: '100%' }}>
      <Box role="row" sx={{ display: 'grid', gridTemplateColumns, position: 'sticky', top: 0, zIndex: 2, height: headerHeight, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
        {headers.map((header, index) => {
          const label = String(header.column.columnDef.header)
          return <Box role="columnheader" key={header.id} sx={{ display: 'flex', alignItems: 'center', position: 'relative', pl: 1.25, pr: 0.75, minWidth: 0 }}
            onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-balance-column')) event.preventDefault() }}
            onDrop={(event) => {
              const id = event.dataTransfer.getData('application/x-balance-column')
              if (id) { event.preventDefault(); moveColumn(columnOrder.indexOf(id), index) }
            }}>
            <Typography variant="body2" noWrap draggable onDragStart={(event) => {
              event.dataTransfer.setData('application/x-balance-column', header.column.id)
              event.dataTransfer.effectAllowed = 'move'
            }} sx={{ flex: 1, cursor: 'grab', fontWeight: 700 }} title={label}>{label}</Typography>
            <IconButton size="small" aria-label={`Column options for ${label}`} aria-haspopup="menu" onClick={(event) => setColumnMenu({ id: header.column.id, anchor: event.currentTarget })}>
              <MoreVertRounded sx={{ fontSize: 16 }} />
            </IconButton>
            <Box role="separator" aria-label={`Resize ${label}`} aria-orientation="vertical" aria-valuenow={header.getSize()} aria-valuemin={88} aria-valuemax={640}
              tabIndex={0} onMouseDown={header.getResizeHandler()} onTouchStart={header.getResizeHandler()}
              onKeyDown={(event) => resizeByKey(event, header)} onDoubleClick={() => header.column.resetSize()}
              sx={{ position: 'absolute', top: 0, right: 0, height: '100%', width: 8, cursor: 'col-resize', touchAction: 'none', userSelect: 'none',
                borderRight: '1px solid', borderColor: 'divider', '&:hover, &:focus-visible': { bgcolor: 'action.selected' } }} />
          </Box>
        })}
      </Box>
      <Box role="rowgroup" sx={{ position: 'relative', height: virtual.getTotalSize() }}>
        {rows.map((item) => {
          const row = records[item.index]
          if (!row) return null
          return <Box role="row" aria-rowindex={item.index + 2} key={row.id} data-index={item.index} ref={virtual.measureElement} sx={{
            position: 'absolute', top: 0, width: '100%', transform: `translateY(${item.start - headerHeight}px)`,
            display: 'grid', gridTemplateColumns, minHeight: 52, borderBottom: '1px solid', borderColor: 'divider',
            bgcolor: item.index % 2 ? 'action.hover' : 'transparent', alignItems: 'center',
          }}>
            {row.getVisibleCells().map((cell) => <Box role="cell" key={cell.id} sx={{
              minWidth: 0, px: 1.25, py: 0.75, typography: 'body2', overflowWrap: 'anywhere',
            }}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</Box>)}
          </Box>
        })}
      </Box>
    </Box>
    <Menu anchorEl={columnMenu?.anchor} open={Boolean(columnMenu)} onClose={() => setColumnMenu(undefined)}>
      <MenuItem disabled={menuIndex <= 0} onClick={() => { moveColumn(menuIndex, menuIndex - 1); setColumnMenu(undefined) }}>Move left</MenuItem>
      <MenuItem disabled={menuIndex >= columnOrder.length - 1} onClick={() => { moveColumn(menuIndex, menuIndex + 1); setColumnMenu(undefined) }}>Move right</MenuItem>
      <MenuItem onClick={() => { if (columnMenu) table.getColumn(columnMenu.id)?.resetSize(); setColumnMenu(undefined) }}>Reset width</MenuItem>
    </Menu>
  </Box>
}
