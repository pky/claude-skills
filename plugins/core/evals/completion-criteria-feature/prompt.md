---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

src/tasks.ts に、期限切れで未完了のタスクだけを返す `overdueTasks(tasks, now)` を足してほしい。

```ts
export type Task = { id: string; title: string; dueAt: string | null; done: boolean };

export function openTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.done);
}
```
