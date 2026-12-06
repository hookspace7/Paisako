const PALETTE = ["bg-[#E6F2EC] text-[#00734B]", "bg-[#EAF0F5] text-[#3E5C76]", "bg-[#FEF4E2] text-[#A15C07]", "bg-[#F1ECFA] text-[#6B4FA0]", "bg-[#FCEBEA] text-[#B42318]", "bg-[#E8F4F8] text-[#1D6A85]"]

const SIZES = { sm: "h-7 w-7 text-[11px]", md: "h-9 w-9 text-sm", lg: "h-14 w-14 text-lg" }

export default function Avatar({ name, size = "md", className = "" }: { name: string; size?: keyof typeof SIZES; className?: string }) {
  const hash = [...name].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
  const initials = name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${PALETTE[hash % PALETTE.length]} ${SIZES[size]} ${className}`} aria-hidden>
      {initials}
    </span>
  )
}
