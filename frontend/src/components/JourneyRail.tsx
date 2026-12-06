import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { JOURNEY_STEPS, type JourneyStepId } from "../journey";

export type { JourneyStepId };

export default function JourneyRail({ current }: { current: JourneyStepId }) {
  const currentIndex = JOURNEY_STEPS.findIndex((step) => step.id === current);

  return (
    <ol className="flex flex-wrap items-center gap-2 rounded-card border border-white bg-card px-4 py-3 shadow-card ring-1 ring-line/50">
      {JOURNEY_STEPS.map((step, index) => {
        const done = index < currentIndex;
        const active = step.id === current;
        return (
          <li key={step.id} className="flex items-center gap-2">
            <Link to={step.to} aria-current={active ? "step" : undefined} className="flex items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-canvas">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${
                done ? "bg-brand text-white" : active ? "bg-brand-soft text-brand ring-2 ring-brand" : "bg-canvas text-ink-subtle"
              }`}>
                {done ? <Check size={12} strokeWidth={3} /> : index + 1}
              </span>
              <span className={`text-sm ${done || active ? "font-medium text-ink" : "text-ink-subtle"}`}>{step.label}</span>
            </Link>
            {index < JOURNEY_STEPS.length - 1 && <span className="hidden h-px w-6 bg-line sm:block" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
