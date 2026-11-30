import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

export default function Home() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <h1 className="text-2xl font-semibold">Workspace</h1>
      <Card>
        <CardHeader>
          <CardTitle>This month</CardTitle>
          <CardDescription>12,480 of 20,000 requests used</CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Button>Upgrade plan</Button>
          <Button variant="destructive">Cancel subscription</Button>
        </CardContent>
      </Card>
    </main>
  )
}
