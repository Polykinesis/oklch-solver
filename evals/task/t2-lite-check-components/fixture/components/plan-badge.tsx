import { cn } from "@/lib/utils"

type Plan = "free" | "pro" | "team"

const labels: Record<Plan, string> = {
  free: "Free",
  pro: "Pro",
  team: "Team",
}

export function PlanBadge({ plan, className }: { plan: Plan; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
        plan === "free"
          ? "bg-secondary text-secondary-foreground"
          : "bg-highlight text-highlight-foreground",
        className
      )}
    >
      {labels[plan]}
    </span>
  )
}
