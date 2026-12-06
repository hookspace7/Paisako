import { useState } from "react"
import { EmptyState, Tabs } from "./ui"
import PreviewShell, { type PageId } from "./preview/PreviewShell"
import TradersMock from "./preview/TradersMock"
import HomeMock from "./preview/HomeMock"
import KitMock from "./preview/KitMock"

const TITLES: Record<PageId, string> = {
  home: "Good evening, Bikram",
  traders: "Traders",
  activity: "Activity",
  markets: "Markets",
  settings: "Settings",
}

export default function DesignPreview() {
  const [view, setView] = useState<"app" | "kit">("app")
  const [page, setPage] = useState<PageId>("traders")
  return (
    <div className="min-h-screen bg-canvas font-ui text-[13px] text-ink antialiased">
      <div className="flex items-center gap-4 border-b border-line bg-panel px-5">
        <p className="py-2 text-xs font-medium text-ink-muted">Design preview · mock data</p>
        <Tabs label="Preview" value={view} onChange={setView} tabs={[{ id: "app", label: "App layout" }, { id: "kit", label: "Component kit" }]} />
      </div>
      {view === "kit" ? <KitMock /> : (
        <PreviewShell page={page} onNavigate={setPage} title={TITLES[page]}>
          {page === "traders" ? <TradersMock /> : page === "home" ? <HomeMock /> : (
            <div className="rounded-2xl border border-line/70 bg-panel shadow-card">
              <EmptyState title={`${TITLES[page]} is not in this preview`}>Home and Traders show the new layout.</EmptyState>
            </div>
          )}
        </PreviewShell>
      )}
    </div>
  )
}
