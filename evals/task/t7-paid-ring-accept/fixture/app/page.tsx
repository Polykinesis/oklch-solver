import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"

export default function Home() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <h1 className="text-2xl font-semibold">Workspace</h1>
      <Card>
        <CardHeader>
          <CardTitle>Invite a teammate</CardTitle>
          <CardDescription>They get access to every project here.</CardDescription>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Input type="email" placeholder="name@example.com" />
          <Button>Send invite</Button>
          <Button variant="outline">Copy link</Button>
        </CardContent>
      </Card>
    </main>
  )
}
