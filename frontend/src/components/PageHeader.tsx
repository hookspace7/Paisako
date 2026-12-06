import type { ReactNode } from "react";
import { useAuth } from "../hooks/useAuth";
import { isHostRole } from "../roles";
import JourneyRail, { type JourneyStepId } from "./JourneyRail";

/** Page intro under the shell title: a short heading, context and actions. */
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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          {kicker ? <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-subtle">{kicker}</p> : null}
          <h2 className="mt-1 text-lg font-semibold text-ink">{title}</h2>
          {subtitle ? <p className="mt-1 max-w-xl text-sm leading-6 text-ink-muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </section>
  );
}
