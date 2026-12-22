[English](../../SECURITY.md) · **Português** · [Español](../es/SECURITY.md)

# Política de segurança

O sCenter roda com acesso a servidores, então falhas de segurança são
tratadas com prioridade.

## Versões com suporte

Correções de segurança saem para a **versão mais recente** publicada em
[Releases](https://github.com/silastammerik/scenter/releases). Se você usa
uma versão antiga, atualize antes de reportar.

## Como reportar uma vulnerabilidade

**Não abra issue pública, PR nem comente em redes sociais** sobre uma falha
ainda não corrigida.

Envie um e-mail para **[silas@tammerik.com](mailto:silas@tammerik.com)** com
o assunto começando por `[sCenter security]`.

Inclua, se possível:

- o que a falha permite fazer (impacto);
- passo a passo para reproduzir, ou uma prova de conceito;
- versão do sCenter e tipo de instalação (self-hosted ou scenter.cloud);
- componente afetado (backend, frontend, agent, imagem Docker);
- como prefere ser creditado, se quiser crédito.

Não envie dados reais de terceiros. Use dados de teste na demonstração.

## O que esperar

1. Confirmação de recebimento.
2. Avaliação do relato e, se confirmado, correção em uma nova versão.
3. Divulgação da falha depois que a correção estiver publicada, com crédito
   a quem reportou (se a pessoa quiser).

O projeto é mantido por uma pessoa, então os prazos são de melhor esforço.
Pedimos que a falha fique em sigilo até a correção sair.

## Escopo

**Dentro do escopo**

- código deste repositório (backend, frontend, agent, tipos);
- arquivos de instalação (`docker-compose*.yml`, Dockerfiles, script de
  instalação do agent);
- o serviço [scenter.cloud](https://scenter.cloud).

**Fora do escopo**

- falhas que dependem de configuração insegura feita por quem instalou
  (por exemplo, senha fraca ou `JWT_SECRET` exposto);
- vulnerabilidades em dependências sem demonstração de impacto no sCenter
  (para essas, uma issue comum resolve);
- ataques de negação de serviço por volume, engenharia social e spam.

## Testes

Teste apenas em instalações suas. No scenter.cloud, não acesse dados de
outras contas, não degrade o serviço e pare ao confirmar a falha.

## Para quem instala (self-hosted)

- Defina `JWT_SECRET` e `POSTGRES_PASSWORD` fortes e únicos.
- Publique o painel somente por HTTPS.
- Não exponha Postgres nem Redis para a internet.
- Mantenha o sCenter atualizado com a última versão.
