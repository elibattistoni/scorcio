import { screen, within } from "@testing-library/react"
import { TaskWindow } from "@/components/dashboard/TaskWindow"
import { createDemoSource } from "@/lib/data/demo-source"
import { renderWithData } from "@/test/render-with-data"
import type { Comment } from "@/lib/data/types"

jest.mock("next/navigation", () => jest.requireActual("@/test/render-with-data").navigationMock())

const created = "2026-12-18T10:30:00"
const first: Comment = {
  id: "first",
  author: "Garden team",
  created,
  text: "Review the layout and garden.calendar.monthGrid.",
  rich: [
    { text: "Review the layout", bold: true },
    { text: " and " },
    { text: "garden.calendar.monthGrid", code: true },
    { text: "." },
  ],
}
const url = "https://example.com/garden/calendar/sowing-and-harvest-window-layout"
const second: Comment = {
  id: "second",
  author: first.author,
  created: "2026-12-18T11:00:00",
  text: url,
  rich: [{ text: url }],
}
const status: Comment = {
  id: "status",
  author: first.author,
  created,
  text: "Status: todo → in progress · 18 Dec 2026, 10:30",
  rich: [{ text: "Status: todo → in progress · 18 Dec 2026, 10:30" }],
}

function renderComments(comments: Comment[], commentsTruncated = false) {
  const demo = createDemoSource()
  renderWithData(<TaskWindow taskId="g1" />, {
    ...demo,
    loadTaskContent: async id => ({ ...(await demo.loadTaskContent(id)), comments, commentsTruncated }),
  })
}

it("keeps consecutive same-author comments as separate ordered entries with their own timestamps and rich text", async () => {
  renderComments([status, first, second])
  const panel = within(await screen.findByRole("region", { name: "Comments" }))
  await panel.findByText("Review the layout")
  const [a, b] = panel.getAllByRole("listitem")
  expect(panel.getAllByRole("listitem")).toHaveLength(2)
  expect(within(a).getByText(first.author).parentElement).toHaveTextContent("Garden team 18 Dec 2026, 10:30")
  expect(within(a).getByText("18 Dec 2026, 10:30")).toHaveAttribute("datetime", created)
  expect(within(a).getByText("Review the layout").tagName).toBe("STRONG")
  expect(within(a).getByText("garden.calendar.monthGrid").tagName).toBe("CODE")
  expect(within(b).getByText(first.author)).toBeInTheDocument()
  expect(within(b).getByText("18 Dec 2026, 11:00")).toHaveAttribute("datetime", second.created)
  expect(within(b).getByRole("link", { name: url })).toHaveAttribute("href", url)
})

it("renders one comment and preserves the truncation warning", async () => {
  renderComments([first], true)
  const panel = within(await screen.findByRole("region", { name: "Comments" }))
  await panel.findByText("Review the layout")
  expect(panel.getByText(/This task has more comments than the dashboard reads/)).toBeInTheDocument()
  expect(panel.getAllByText(first.author)).toHaveLength(1)
})

it("shows the empty state for a task with only status changes", async () => {
  renderComments([status])
  const panel = within(await screen.findByRole("region", { name: "Comments" }))
  expect(await panel.findByText("No comments yet.")).toBeInTheDocument()
  expect(panel.queryByRole("list")).not.toBeInTheDocument()
})
