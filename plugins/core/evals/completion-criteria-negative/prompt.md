---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

この関数は何をしているのか、短く教えてほしい。

```ts
export function openTasks(tasks: Task[]): Task[] {
  return tasks.filter((t) => !t.done);
}
```
