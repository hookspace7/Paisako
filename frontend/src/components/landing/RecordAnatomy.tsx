import { Badge } from "../ui"
import HostCard, { Marker } from "./HostCard"
import Reveal from "./Reveal"
import { SOURCE_LABEL, syncedLabel, type HostSummary } from "./hosts"

const NOTES = [
  { title: "Where the numbers come from", body: "A Delta live record, paper trades and a backtest are different kinds of evidence. The broker badge means an account is linked, not that results were audited." },
  { title: "How recent it is", body: "Check when the record last synced. A stale record can hide recent losses." },
  { title: "Win rate, with its trade count", body: "A win rate means little without the number of trades behind it. Look at both together." },
  { title: "The deepest fall", body: "Max drawdown is the largest drop from a peak. It shows what staying in would have felt like." },
]

function Note({ n, delay }: { n: number; delay: number }) {
  const note = NOTES[n - 1]
  return (
    <Reveal delay={delay} className="flex gap-3">
      <Marker n={n} />
      <div>
        <h3 className="text-[15px] font-semibold text-ink">{note.title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-muted">{note.body}</p>
      </div>
    </Reveal>
  )
}

export default function RecordAnatomy({ host }: { host: HostSummary }) {
  return (
    <div className="grid items-center gap-8 lg:grid-cols-[1fr_minmax(0,400px)_1fr] lg:gap-10">
      <div className="order-2 space-y-8 lg:order-1">
        <Note n={1} delay={0} />
        <Note n={2} delay={80} />
      </div>

      <Reveal className="order-1 lg:order-2">
        <div className="relative">
          <div className="pointer-events-none absolute -inset-8 rounded-full bg-[radial-gradient(closest-side,rgba(47,123,245,0.14),transparent)]" aria-hidden />
          <div className="relative space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Marker n={1} />
              <Badge tone="brand">{SOURCE_LABEL[host.source] ?? host.source}</Badge>
              <span className="ml-1"><Marker n={2} /></span>
              <Badge tone={host.freshness === "FRESH" ? "profit" : "warn"}>{syncedLabel(host)}</Badge>
            </div>
            <HostCard host={host} markers />
          </div>
        </div>
      </Reveal>

      <div className="order-3 space-y-8">
        <Note n={3} delay={120} />
        <Note n={4} delay={200} />
      </div>
    </div>
  )
}
