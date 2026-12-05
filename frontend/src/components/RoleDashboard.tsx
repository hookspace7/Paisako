import { useAuth } from "../hooks/useAuth";
import { isHostRole } from "../roles";
import HostTradingWorkspace from "./HostTradingWorkspace";
import SubscriberDesk from "./SubscriberDesk";
import StrategyIntelligence from "./StrategyIntelligence";
import TradePanel from "./TradePanel";

export default function RoleDashboard() {
  const { user } = useAuth();
  if (isHostRole(user?.role)) return <HostTradingWorkspace />;
  if (user?.trading_mode === "MANUAL") return <TradePanel />;
  if (user?.trading_mode !== "COPY") return <StrategyIntelligence />;
  return <SubscriberDesk />;
}
