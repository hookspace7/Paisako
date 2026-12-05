import { Link } from "react-router-dom";
import { JOURNEY_STEPS, type JourneyStepId } from "../journey";

export type { JourneyStepId };

export default function JourneyRail({ current }: { current: JourneyStepId }) {
  const currentIndex = JOURNEY_STEPS.findIndex((step) => step.id === current);

  return (
    <ol className="flex gap-2 overflow-x-auto pb-1">
      {JOURNEY_STEPS.map((step, index) => {
        const done = index < currentIndex;
        const active = step.id === current;
        return (
          <li key={step.id} className="min-w-fit">
            <Link
              to={step.to}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "border-[#145cff] bg-[#145cff] text-white"
                  : done
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700"
              }`}
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black/10 text-[10px]">
                {index + 1}
              </span>
              {step.label}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
