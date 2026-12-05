import type { ReactNode } from "react";
import { useAuth } from "../hooks/useAuth";
import { isHostRole } from "../roles";
import JourneyRail, { type JourneyStepId } from "./JourneyRail";

export default function PageHeader({
  kicker,
  title,
  subtitle,
  actions,
  step,
}: {
  kicker?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  step?: JourneyStepId;
}) {
  const { user, isAuthenticated } = useAuth();
  const showJourney = !isAuthenticated || !isHostRole(user?.role);

  return (
    <section className="space-y-4">
      {step && showJourney ? <JourneyRail current={step} /> : null}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          {kicker ? <p className="text-xs font-medium uppercase tracking-[0.16em] text-[#145cff]">{kicker}</p> : null}
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.03em] text-[#102033] md:text-[1.75rem]">{title}</h1>
          {subtitle ? <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </section>
  );
}
