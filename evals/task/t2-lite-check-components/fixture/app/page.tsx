import { PlanBadge } from "@/components/plan-badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

export default function Home() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Workspace</h1>
        <PlanBadge plan="pro" />
      </header>

      <Tabs defaultValue="usage">
        <TabsList>
          <TabsTrigger value="usage">Usage</TabsTrigger>
          <TabsTrigger value="billing">Billing</TabsTrigger>
        </TabsList>
        <TabsContent value="usage">
          <Card>
            <CardHeader>
              <CardTitle>This month</CardTitle>
              <CardDescription>12,480 of 20,000 requests used</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                Usage resets on the 1st of each month.
              </p>
              <Button>Upgrade plan</Button>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="billing">
          <Card>
            <CardHeader>
              <CardTitle>Billing</CardTitle>
              <CardDescription>Next invoice on 1 December</CardDescription>
            </CardHeader>
          </Card>
        </TabsContent>
      </Tabs>
    </main>
  )
}
