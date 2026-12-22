**English** · [Português](docs/pt-BR/CONTRIBUTING.md) · [Español](docs/es/CONTRIBUTING.md)

# Contributing to sCenter

Thanks for your interest in contributing. Fixes, improvements, translations
and bug reports are welcome.

> **Found a security flaw?** Do not open a public issue. Follow
> [SECURITY.md](SECURITY.md).

## Before you start

- **Bug or question:** open an [issue](https://github.com/silastammerik/scenter/issues)
  describing what happened, what you expected and how to reproduce it
  (sCenter version, self-hosted or SaaS, OS of the monitored server).
- **Large change** (new feature, schema change, dependency swap): open an
  issue first to align on the idea. It avoids wasted work.
- **Small change** (typo, text tweak, one-off fix): you can send the PR
  directly.

## Development environment

**Prerequisites:** Node 22.x, pnpm 10.x, Postgres 16+ and Redis 7+ running.
Docker is not required.

```bash
git clone https://github.com/<your-username>/scenter
cd scenter
pnpm install

cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# edit DATABASE_URL, REDIS_URL etc. in the backend .env

pnpm --filter @scenter/backend prisma db push
pnpm --filter @scenter/backend prisma generate

pnpm dev
```

The backend starts on `:3010` and the frontend on `:5174`. More details in
the "Local setup (dev)" section of the [README](README.md).

To test the self-hosted build (no billing screens), start the backend with
`SELF_HOSTED=true` and the frontend with `VITE_SELF_HOSTED=true`.

## Branch flow

```
your branch  ──PR──▶  develop  ──merge──▶  main  ──▶  release (tag vX.Y.Z)
```

- Create your branch from `develop` (`feat/my-feature`, `fix/my-bug`).
- Open the PR **against `develop`**, never directly against `main`.
- `main` only receives merges from `develop`. The version and `CHANGELOG.md`
  are updated by the maintainer at release time, so **do not change the
  version or the CHANGELOG in your PR**.

## Commits

We use [Conventional Commits](https://www.conventionalcommits.org/en/),
with messages in pt-BR. They are still required because they keep the
history and the CHANGELOG readable, but they no longer drive the version
automatically: releases are manual (the maintainer bumps the version, writes
the CHANGELOG section and creates the tag).

| Type | When to use |
|---|---|
| `feat:` | new functionality |
| `fix:` | bug fix |
| `perf:` | performance improvement |
| `docs:` | documentation only |
| `refactor:` | internal change with no change in behavior |
| `chore:` / `ci:` | maintenance, dependencies, automation |

Example: `fix(agent): tratar timeout na coleta de pacotes`

## Code conventions

- **UI text is never hardcoded.** Use `t('namespace:key')` via i18next,
  with the key in `apps/frontend/src/locales/`.
- **The backend validates every input with Zod** before touching Prisma.
- **Shared types live in `@repo/types`.** No types duplicated between front
  and back.
- **No Prisma migration files.** The schema is declarative
  (`prisma db push`) and the source of truth is `schema.prisma`.
- **Never commit secrets**: `.env`, tokens, keys, passwords or real customer
  data (including in examples and tests).

## Translations

sCenter ships in Portuguese, English and Spanish, and accepts community
languages. The steps to add or fix a language are in the
[translation guide](docs/TRANSLATING.md). The rule for anyone changing code:

- user-facing text is never hardcoded;
- new keys go into `pt-BR`, `en` and `es` in the same pull request;
- `pnpm i18n:check` must pass.

## Before opening the PR

```bash
pnpm type-check
pnpm build
pnpm i18n:check
```

All three must pass. In the PR, tell us:

- what changes and why;
- how you tested it;
- whether it changes `schema.prisma`, environment variables or the agent
  (that affects everyone who already has sCenter installed).

Small PRs focused on a single topic get reviewed faster.

## License

The project uses the [MIT](LICENSE) license. By submitting a contribution,
you agree that it is distributed under the same license.
