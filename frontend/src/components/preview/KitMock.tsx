import { useState } from "react"
import { Users } from "lucide-react"
import { Alert, Badge, Button, EmptyState, Input, ModeBadge, Panel, Select, Skeleton, Sparkline, Tabs } from "../ui"
import { formatMoney, formatPct } from "../../utils/format"

const SWATCHES = [
  ["canvas", "bg-canvas"], ["panel", "bg-panel"], ["line", "bg-line"], ["ink", "bg-ink"], ["ink-muted", "bg-ink-muted"],
  ["brand", "bg-brand"], ["brand-soft", "bg-brand-soft"], ["profit", "bg-profit"], ["loss", "bg-loss"],
  ["warn", "bg-warn"], ["paper", "bg-paper"], ["live", "bg-live"],
]

export default function KitMock() {
  const [tab, setTab] = useState<"open" | "closed">("open")
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <Panel title="Colour tokens">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
          {SWATCHES.map(([name, cls]) => (
            <div key={name}>
              <div className={`h-12 rounded-lg border border-line ${cls}`} />
              <p className="mt-1.5 font-mono text-[11px] text-ink-muted">{name}</p>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Type scale">
        <div className="space-y-2">
          <p className="text-[28px] font-semibold tracking-tight">Page title · 28</p>
          <p className="text-xl font-semibold">Section title · 20</p>
          <p className="text-base">Body large · 16</p>
          <p className="text-sm">Body · 14 — default for UI text</p>
          <p className="text-xs text-ink-muted">Caption · 12</p>
          <p className="text-xl font-semibold tabular-nums">{formatMoney(1234567.89, "INR")} · {formatPct(-2.4)}</p>
        </div>
      </Panel>

      <Panel title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Close all copied positions</Button>
          <Button size="sm">Small</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Panel>

      <Panel title="Badges and sparklines">
        <div className="flex flex-wrap items-center gap-2">
          <ModeBadge mode="PAPER" /><ModeBadge mode="LIVE" />
          <Badge tone="profit">BUY</Badge><Badge tone="loss">SELL</Badge>
          <Badge tone="warn">Skipped · limit</Badge><Badge tone="brand" dot>Broker verified</Badge><Badge>Paused</Badge>
          <Sparkline data={[3, 4, 3.6, 5, 5.4, 6.2]} className="ml-4" />
          <Sparkline data={[6, 5.2, 5.6, 4.1, 4.4, 3.2]} />
        </div>
      </Panel>

      <Panel title="Form">
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label="Allocation" defaultValue="5000" suffix="USD" hint="Maximum capital for this trader" />
          <Input label="Daily loss limit" defaultValue="0" suffix="USD" error="Must be greater than 0" />
          <Select label="Copy mode" defaultValue="AUTO">
            <option value="AUTO">Automatic</option>
            <option value="MANUAL">Manual approval</option>
          </Select>
        </div>
      </Panel>

      <Panel title="Feedback">
        <div className="space-y-3">
          <Alert tone="info" title="Paper mode">Orders are simulated against mark price. Fees and funding are not included.</Alert>
          <Alert tone="success" title="Copy settings saved">Applies to future host fills only.</Alert>
          <Alert tone="error" title="Broker session expired" action={<Button size="sm" variant="secondary">Reconnect</Button>}>Live copying is paused until you reconnect Delta.</Alert>
        </div>
      </Panel>

      <Panel title="Tabs, empty and loading states">
        <Tabs label="Positions" value={tab} onChange={setTab} tabs={[{ id: "open", label: "Open", count: 0 }, { id: "closed", label: "Closed", count: 12 }]} />
        <div className="grid gap-6 pt-2 sm:grid-cols-2">
          <EmptyState icon={<Users size={18} />} title="No open positions" action={<Button size="sm" variant="secondary">Find traders</Button>}>
            Positions appear here when a trader you copy opens a trade.
          </EmptyState>
          <div className="space-y-3 py-6">
            <Skeleton className="h-4 w-1/3" /><Skeleton className="h-8 w-2/3" /><Skeleton /><Skeleton className="h-4 w-5/6" />
          </div>
        </div>
      </Panel>
    </main>
  )
}
