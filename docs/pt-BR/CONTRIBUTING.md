[English](../../CONTRIBUTING.md) · **Português** · [Español](../es/CONTRIBUTING.md)

# Contribuindo com o sCenter

Obrigado pelo interesse em contribuir. Correções, melhorias, traduções e
relatos de bug são bem-vindos.

> **Achou uma falha de segurança?** Não abra issue pública. Siga o
> [SECURITY.md](SECURITY.md).

## Antes de começar

- **Bug ou dúvida:** abra uma [issue](https://github.com/silastammerik/scenter/issues)
  descrevendo o que aconteceu, o que você esperava e como reproduzir
  (versão do sCenter, self-hosted ou SaaS, sistema do servidor monitorado).
- **Mudança grande** (feature nova, alteração de schema, troca de dependência):
  abra uma issue antes para alinhar a ideia. Evita trabalho jogado fora.
- **Mudança pequena** (typo, ajuste de texto, correção pontual): pode mandar
  o PR direto.

## Ambiente de desenvolvimento

**Pré-requisitos:** Node 22.x, pnpm 10.x, Postgres 16+ e Redis 7+ rodando.
Docker não é obrigatório.

```bash
git clone https://github.com/<seu-usuario>/scenter
cd scenter
pnpm install

cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
# edite DATABASE_URL, REDIS_URL etc. no .env do backend

pnpm --filter @scenter/backend prisma db push
pnpm --filter @scenter/backend prisma generate

pnpm dev
```

O backend sobe em `:3010` e o frontend em `:5174`. Mais detalhes na seção
"Setup local (dev)" do [README](README.md).

Para testar o build self-hosted (sem telas de cobrança), suba o backend com
`SELF_HOSTED=true` e o frontend com `VITE_SELF_HOSTED=true`.

## Fluxo de branches

```
sua branch  ──PR──▶  develop  ──merge──▶  main  ──▶  release (tag vX.Y.Z)
```

- Crie sua branch a partir da `develop` (`feat/minha-feature`, `fix/meu-bug`).
- Abra o PR **para a `develop`**, nunca direto para a `main`.
- A `main` só recebe merges da `develop`. A versão e o `CHANGELOG.md` são
  atualizados pelo mantenedor na hora da release, então **não altere a
  versão nem o CHANGELOG no seu PR**.

## Commits

Usamos [Conventional Commits](https://www.conventionalcommits.org/pt-br/),
com mensagens em pt-BR. Eles continuam obrigatórios porque deixam o histórico
e o CHANGELOG legíveis, mas não definem mais a versão automaticamente: as
releases são manuais (o mantenedor sobe a versão, escreve a seção do
CHANGELOG e cria a tag).

| Tipo | Quando usar |
|---|---|
| `feat:` | funcionalidade nova |
| `fix:` | correção de bug |
| `perf:` | melhoria de desempenho |
| `docs:` | só documentação |
| `refactor:` | mudança interna sem alterar comportamento |
| `chore:` / `ci:` | manutenção, dependências, automação |

Exemplo: `fix(agent): tratar timeout na coleta de pacotes`

## Convenções de código

- **Textos de tela nunca em hardcode.** Use `t('namespace:key')` via i18next,
  com a chave em `apps/frontend/src/locales/`.
- **O backend valida toda entrada com Zod** antes de tocar o Prisma.
- **Tipos compartilhados ficam em `@repo/types`.** Nada de tipo duplicado
  entre front e back.
- **Sem arquivos de migration do Prisma.** O schema é declarativo
  (`prisma db push`) e a fonte de verdade é o `schema.prisma`.
- **Nunca commite segredos**: `.env`, tokens, chaves, senhas ou dados de
  clientes reais (inclusive em exemplos e testes).

## Traduções

O sCenter está em português, inglês e espanhol, e aceita idiomas da
comunidade. O passo a passo para adicionar ou corrigir um idioma está no
[guia de tradução](TRANSLATING.md). A regra para quem mexe no código:

- texto que o usuário vê nunca fica em hardcode;
- chaves novas entram em `pt-BR`, `en` e `es` no mesmo pull request;
- `pnpm i18n:check` precisa passar.

## Antes de abrir o PR

```bash
pnpm type-check
pnpm build
pnpm i18n:check
```

Os três precisam passar. No PR, conte:

- o que muda e por quê;
- como você testou;
- se altera o `schema.prisma`, variáveis de ambiente ou o agent (isso afeta
  quem já tem o sCenter instalado).

PRs pequenos e focados em um assunto são revisados mais rápido.

## Licença

O projeto usa a licença [MIT](../../LICENSE). Ao enviar uma contribuição, você
concorda que ela seja distribuída sob a mesma licença.
