const HEIGHTS = { sm: "h-7", md: "h-8", lg: "h-10" }

export function BrandMark({ size = 30, className = "" }: { size?: number; className?: string }) {
  return <img src="/brand/paisako-mark.png" width={size} height={size} alt="" className={className} aria-hidden />
}

export default function BrandLogo({ size = "md", tone = "dark", className = "" }: { size?: keyof typeof HEIGHTS; tone?: "dark" | "light"; className?: string }) {
  return (
    <img
      src={tone === "light" ? "/brand/paisako-logo-light.png" : "/brand/paisako-logo.png"}
      alt="PaisaKo"
      width={743}
      height={196}
      className={`block w-auto ${HEIGHTS[size]} ${className}`}
    />
  )
}
