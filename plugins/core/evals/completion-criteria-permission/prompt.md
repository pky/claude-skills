---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

firestore.rules を直して、チームのメンバーだけがそのチームの projects を読み書きできるようにしてほしい。今はログインしていれば誰でも読み書きできてしまう。メンバーは teams/{teamId}/members/{uid} のドキュメントがあるかで分かる。

```
match /teams/{teamId}/projects/{projectId} {
  allow read, write: if request.auth != null;
}
```
