# Traduzindo o sCenter

[English](../TRANSLATING.md) · **Português** · [Español](../es/TRANSLATING.md)

O sCenter vem em português (Brasil), inglês e espanhol. Adicionar um idioma, ou
corrigir um, significa editar arquivos JSON. Você não precisa saber React nem
TypeScript, e nenhum código precisa mudar.

## Como funciona

Cada idioma é uma pasta em `apps/frontend/src/locales/`:

```
apps/frontend/src/locales/
├── pt-BR/          idioma de origem: todo texto nasce aqui
├── en/             fallback: usado quando falta um texto na tradução
├── es/
└── fr/             um idioma novo é só uma pasta nova
    ├── _meta.json  o nome do idioma, a bandeira e os formatos
    ├── common.json
    ├── server.json
    └── …           um arquivo por área do produto
```

O app, a API e os e-mails leem esses mesmos arquivos. Uma pasta que tem um
`_meta.json` aparece no menu de idiomas no próximo build.

Uma tradução pode estar incompleta. Qualquer texto que falte cai para o
inglês, depois para o português, então um idioma pela metade nunca quebra uma
tela.

## Adicionar um idioma

Você precisa de [Node.js 22+](https://nodejs.org) e [pnpm](https://pnpm.io).

```bash
git clone https://github.com/silastammerik/scenter.git
cd scenter
pnpm install

# código, nome escrito no próprio idioma, bandeira
pnpm i18n:new fr "Français" 🇫🇷
```

Isso cria `apps/frontend/src/locales/fr/` com todos os arquivos copiados do
inglês. Agora traduza os valores:

```json
{
  "save": "Save",
  "servers_count": "{{count}} servers"
}
```

vira

```json
{
  "save": "Enregistrer",
  "servers_count": "{{count}} serveurs"
}
```

Use um código de idioma no formato [BCP 47](https://en.wikipedia.org/wiki/IETF_language_tag):
`fr`, `de`, `it`, `pt-PT`, `zh-Hans`. Para partir de outro idioma em vez do
inglês, adicione `--from`, por exemplo
`pnpm i18n:new pt-PT "Português (Portugal)" 🇵🇹 --from pt-BR`.

## Regras

1. **Traduza os valores, nunca as chaves.** Em `"save": "Save"`, só `"Save"`
   muda.
2. **Mantenha os placeholders exatamente como estão.** `{{count}}`, `{{name}}`
   e similares são preenchidos pelo app. Você pode movê-los dentro da frase.
3. **Mantenha as tags como estão.** `<strong>…</strong>`, `<1>…</1>` e
   similares marcam texto em negrito ou links. Traduza o texto de dentro,
   mantenha a tag.
4. **Não traduza** nomes de produto (sCenter, cPanel, WHM, Plesk), comandos,
   caminhos de arquivo, nem termos técnicos que a sua comunidade usa em inglês
   (CVE, SSH, backup, kernel).
5. **Plurais.** Chaves terminadas em `_one` e `_other` são o singular e o
   plural do mesmo texto. Se o seu idioma tem mais formas, adicione-as com o
   mesmo nome base: `_zero`, `_two`, `_few`, `_many`. O app escolhe a certa.
6. **Mantenha o tom**: curto, direto, informal mas respeitoso.

## O arquivo `_meta.json`

```json
{
  "name": "Français",
  "englishName": "French",
  "flag": "🇫🇷",
  "dir": "ltr",
  "intl": "fr-FR",
  "og": "fr_FR"
}
```

| Campo | O que é |
|---|---|
| `name` | O nome do idioma, escrito no próprio idioma. Aparece no menu. Obrigatório. |
| `englishName` | O nome em inglês. Usado quando a IA traduz sugestões do roadmap. |
| `flag` | O emoji exibido ao lado do nome. |
| `dir` | `ltr`, ou `rtl` para idiomas escritos da direita para a esquerda, como árabe e hebraico. |
| `intl` | Locale completo usado para formatar datas e números (`fr-FR`, `de-DE`, `es-419`). |
| `og` | O valor para as prévias de compartilhamento em redes sociais (`fr_FR`). |

## Confira o seu trabalho

```bash
pnpm i18n:check fr
```

Ele lista os textos que ainda faltam, as chaves que não existem mais e os
placeholders que não batem com a origem. Textos faltando são só um aviso para
idiomas da comunidade.

Para ver o resultado na tela:

```bash
pnpm dev
```

Abra o app e escolha o seu idioma no menu de idiomas. A configuração do banco
de dados e do resto do ambiente está descrita no
[CONTRIBUTING.md](CONTRIBUTING.md).

## Envie

Abra um pull request para a branch `develop` com um título como
`feat(i18n): add French`. Traduções parciais são bem-vindas: diga no pull
request quais áreas estão prontas.

## Corrigir ou melhorar uma tradução existente

Edite o texto em `apps/frontend/src/locales/<idioma>/` e abra um pull request.
Não precisa de nenhuma ferramenta para uma correção pequena: dá para fazer com
o ícone de lápis no GitHub.

## Manter um idioma atualizado

Quando novos textos entram no sCenter, eles aparecem primeiro em português, e
em inglês e espanhol no mesmo pull request. Os outros idiomas mostram o texto
em inglês até alguém traduzir. Rode `pnpm i18n:check <código>` a qualquer
momento para ver o que há de novo.

## Para desenvolvedores

- Nunca escreva texto visível ao usuário no código. Adicione uma chave em
  `apps/frontend/src/locales/pt-BR/<arquivo>.json` e em `en` e `es` no mesmo
  pull request, depois use-a:
  - React: `const { t } = useTranslation('server'); t('tab.overview')`
  - Fora do React: `i18n.t('server:tab.overview')`
  - Backend: `t('backend-api:auth.email_taken')`, ou `tr(locale, key)` quando
    não há request (e-mails, jobs em background). Veja
    `apps/backend/src/lib/i18n.ts`.
- Arquivos chamados `backend-*.json` são usados só pela API e pelos e-mails. O
  resto é usado pelo app web.
- Formate datas e números com os helpers de `apps/frontend/src/lib/intl.ts`
  para que sigam o idioma escolhido no sCenter, não o do navegador.
- `pnpm i18n:check` precisa passar antes de um pull request ser mesclado:
  português, inglês e espanhol têm que continuar completos.
