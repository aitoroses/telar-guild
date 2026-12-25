# Why guild

Software teams using agents hit the same failure mode. Process rules live in scattered prompts, team secrets mix with shared templates, and nobody can prove why a change shipped or who approved it.

guild solves this as an installation of [telar](https://github.com/aitoroses/telar). It encodes one checked way of working for people and agents that design, build, verify, and ship software. Every team imports the same specification, supplies its own private configuration, and lets telar enforce every step in one append-only trail.

## Three layers

Mixing process rules, team settings, and runtime state in one repository breaks reuse and leaks private names. Every change to an account or machine then edits the process itself.

guild separates those concerns into three layers:

1. **guild** is the way of working. It declares the rules, schemas, and queries, and names no person, company, account, or machine.
2. **Configuration** is one team's private `telar.config.ts`. It imports [`guild`](../reference/exports.md#guild) and declares only that team's areas, projects, accounts, machines, and preferences.
3. **The trail** is telar's append-only SQLite record in the installation home. Nobody writes state by hand. Every live state derives by replaying the trail.

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.77.19";

export default guild.config({
  name: "acme",
  projects: [
    {
      id: "storefront",
      kinds: ["library"],
      repos: [
        {
          id: "storefront",
          remote: "https://github.com/acme/storefront.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
        },
      ],
      doneWhen: "CI passes on main",
      productionReady: false,
    },
  ],
});
```

<!-- x-release-please-end -->

Passing a [`GuildHostConfigInput`](../reference/exports.md#guildhostconfiginput) to [`guild.config`](../reference/exports.md#guild) produces a [`GuildHostConfig`](../reference/exports.md#guildhostconfig) that `telar check` admits before the host runs. Separating the three layers lets one team upgrade guild without touching its private configuration or losing its history.

## Areas, projects, and repos

A growing team cannot put every repository under one flat bucket. Repositories need different branches and checks, while groups of related projects share limits and context.

guild organizes a team's configuration into three nested scopes:

- An **area** is a long-lived root case that groups related projects. Single-area teams omit `areas` and default to one area named after the configuration's `name`.
- A **project** belongs to one area. It declares its repos, its `doneWhen` criteria, and its limits.
- A **repo** is a first-class part of a project. Each repo carries its own `id`, `remote` and `defaultBranch`. It can also name an `idealPath`. A project has one or more repos.

<!-- x-release-please-start-version -->

```ts
import { guild } from "github:aitoroses/telar-guild@v0.77.19";

export default guild.config({
  name: "acme",
  areas: [{ id: "commerce" }, { id: "platform" }],
  projects: [
    {
      id: "storefront",
      area: "commerce",
      kinds: ["service"],
      repos: [
        {
          id: "storefront-web",
          remote: "https://github.com/acme/storefront-web.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
        },
        {
          id: "storefront-api",
          remote: "https://github.com/acme/storefront-api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
        },
      ],
      doneWhen: "Checkout passes in production",
      productionReady: true,
    },
  ],
});
```

<!-- x-release-please-end -->

<details>
<summary>When a team declares more than one area</summary>

When `areas` contains two or more entries, every project must set `area` explicitly. Admission refuses a multi-area configuration that omits `projects[].area` or names an undeclared area.

</details>

Areas, projects, and repos establish where work lives. Next, [Work and roles](work-and-roles.md) explains the cases that run inside them and the roles that answer each step.
