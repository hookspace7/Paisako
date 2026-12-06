import { useId } from "react"

type Props = { data: number[]; width?: number; height?: number; className?: string }

export default function Sparkline({ data, width = 120, height = 36, className = "" }: Props) {
  const gradientId = `spark${useId().replace(/:/g, "")}`
  if (data.length < 2) return null
  const min = Math.min(...data)
  const range = Math.max(...data) - min || 1
  const step = width / (data.length - 1)
  const points = data.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - ((v - min) / range) * (height - 4)).toFixed(1)}`)
  const up = data[data.length - 1] >= data[0]
  const stroke = up ? "#2F7BF5" : "#E5484D"
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className={className} aria-hidden>
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${points.join(" ")} ${width},${height}`} fill={`url(#${gradientId})`} />
      <polyline points={points.join(" ")} fill="none" stroke={stroke} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
