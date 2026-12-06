import type { ReactNode } from "react"

export type Column<T> = {
  key: string
  header: string
  align?: "left" | "right"
  render: (row: T) => ReactNode
}

type Props<T> = {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  empty?: ReactNode
}

export default function DataTable<T>({ columns, rows, rowKey, empty }: Props<T>) {
  if (!rows.length && empty) return <>{empty}</>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b border-line">
            {columns.map((col) => (
              <th key={col.key} scope="col" className={`px-5 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-ink-subtle ${col.align === "right" ? "text-right" : "text-left"}`}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-line last:border-0 hover:bg-canvas/60">
              {columns.map((col) => (
                <td key={col.key} className={`px-5 py-3 text-ink ${col.align === "right" ? "text-right font-medium tabular-nums" : ""}`}>
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
