# Changelog

## [1.3.0](https://github.com/silastammerik/scenter/compare/v1.2.0...v1.3.0) (2026-12-21)


### Features

* **admin:** cancelar assinatura paga — imediato ou no fim do período ([4555ab4](https://github.com/silastammerik/scenter/commit/4555ab44f2a03c9dd63b987a0cb8704a03948064))
* **admin:** dashboard de visão geral do sistema ([#24](https://github.com/silastammerik/scenter/issues/24)) ([3a75c99](https://github.com/silastammerik/scenter/commit/3a75c997eff466034ecb39d495371f44a5402402))
* **admin:** gráficos no overview + clientes por nº de servidores ([#26](https://github.com/silastammerik/scenter/issues/26)) ([512d93c](https://github.com/silastammerik/scenter/commit/512d93c95c6f34523c5f973d5f3a9d5af74780f6))
* **agent:** opção --uninstall com remoção completa ([b69ecb9](https://github.com/silastammerik/scenter/commit/b69ecb9c9ee336b6524a4e14280b97dbf5e287df))
* **billing:** gateway Stripe (USD) coexistindo com AbacatePay (BRL) ([cfa1fa2](https://github.com/silastammerik/scenter/commit/cfa1fa261a3d3599e47dcd7941be60d59737b68c))
* **billing:** moeda automática por país (CF-IPCountry) + override + lock ([e6d4146](https://github.com/silastammerik/scenter/commit/e6d4146c8d909a86072785f9159a719187c6ee97))
* **billing:** número humano de 8 dígitos por fatura ([cf91195](https://github.com/silastammerik/scenter/commit/cf911954f669cc771dcd67787645e0d58f8ff7b6))
* **billing:** roteamento de checkout ciente de gateways ativos (fallback) ([5f00118](https://github.com/silastammerik/scenter/commit/5f001180b1fc5ae544e8cbaa2a824af025bb2c80))
* **billing:** tabela de planos com cards 3-col + matriz de comparação ([134f961](https://github.com/silastammerik/scenter/commit/134f961e72d3acdd50e9454feb2aa252ef9955b7))
* **cve:** integrar cve.now como 3ª fonte de CVEs ([12b5ace](https://github.com/silastammerik/scenter/commit/12b5ace6bc78664d819796bacb8e3c58d20b81d3))
* **plans:** Free vê updates mas não aplica pelo sCenter ([#19](https://github.com/silastammerik/scenter/issues/19)) ([5304a6b](https://github.com/silastammerik/scenter/commit/5304a6b6d89cbe14f1a9562b037506537915c7d2))
* **plans:** teaser de segurança no Free + addon DirectAdmin ([01d58d6](https://github.com/silastammerik/scenter/commit/01d58d67407e15ae3026fad61aedccdca82aae1a))
* **roadmap:** board público votável com tradução e descrição por IA ([87c945f](https://github.com/silastammerik/scenter/commit/87c945ff5bccd7796d358a63de6e0325b6a5f01a))
* **security:** notificar auto-apply de CVE (popup nativo + destaque no feed) ([6baf2af](https://github.com/silastammerik/scenter/commit/6baf2af2d8ab25d991435f6502c75bf57fa1148d))
* **selfhosted:** desliga paywall no build self-hosted (billing, invoices, upgrade, trial) ([35e8eba](https://github.com/silastammerik/scenter/commit/35e8ebafa6a71f23e8d5c2653ac66d03c716df03))
* **selfhosted:** instalação self-hosted em containers (open source) ([350c115](https://github.com/silastammerik/scenter/commit/350c1154bbd02ec0636258ee2b56014fab8674f1))
* **server:** detectar e mostrar IP público (v4 + v6) no header ([#22](https://github.com/silastammerik/scenter/issues/22)) ([d874f1d](https://github.com/silastammerik/scenter/commit/d874f1d299ffe4e3fd224f5d60fe1e4aa21b86a1))
* **tickets:** sistema de chamados de suporte na Ajuda + admin ([2f31630](https://github.com/silastammerik/scenter/commit/2f3163065a28d116eb1be8cf7dd31d2f03a92513))


### Bug Fixes

* **agent:** bloquear injeção via ?base= no install.sh e remover tail_log ([d96702a](https://github.com/silastammerik/scenter/commit/d96702ad73b9558c003035d3ecbb948704c305ba))
* **auth:** 1º boot cria workspace + subscription pro admin inicial ([9c7944b](https://github.com/silastammerik/scenter/commit/9c7944b9f68013d62e536b4bd4646770372f6ca4))
* **billing:** AbacatePay redireciona ao sCenter após pagamento (completionUrl) ([fcb7cf2](https://github.com/silastammerik/scenter/commit/fcb7cf244832b6f7a86b27a84b3ecceaee068d72))
* **billing:** default de moeda = BRL quando país desconhecido (+ /whereami) ([0d00d4f](https://github.com/silastammerik/scenter/commit/0d00d4ffc83ca9aa8c4f9749d1fc1685b38c2fe6))
* **billing:** parsear payload v2 aninhado no webhook (data.checkout/subscription) ([2bd3fe6](https://github.com/silastammerik/scenter/commit/2bd3fe64cc10988f439004eb89edf460eacc9e9a))
* **billing:** self-heal iterativo de refs stale no checkout + delete de webhook via query ([2b8f968](https://github.com/silastammerik/scenter/commit/2b8f96828fdc9addf8e9bc1e860cfceff0b494f4))
* **billing:** Stripe UI — publishable acima do secret + botão registrar webhook sempre clicável ([3cc022b](https://github.com/silastammerik/scenter/commit/3cc022b26aafc62b45517faa6c15665aa99312c7))
* **billing:** webhook AbacatePay lê externalId/workspaceId de data.checkout ([26bff4c](https://github.com/silastammerik/scenter/commit/26bff4ccfe775550be0fb33e4c890c3228cc0f3f))
* **i18n:** servidor não é só cPanel/WHM no estado vazio ([#18](https://github.com/silastammerik/scenter/issues/18)) ([e8e3607](https://github.com/silastammerik/scenter/commit/e8e3607b46160f64ff06b7f42092a9bb8ed34c36))
* **landing:** resolver comando de instalação e CTAs pelo domínio atual ([c5a0694](https://github.com/silastammerik/scenter/commit/c5a0694008ae1d15d4a41568995d6d43b10f4b3d))
* **landing:** self-hosted remove 'Pricing' do footer ([5f9cd30](https://github.com/silastammerik/scenter/commit/5f9cd30cf503550e2418d35928f3a055f1edfa67))
* **plans:** esconder/gatear o botão Ping no plano Free ([#20](https://github.com/silastammerik/scenter/issues/20)) ([e623520](https://github.com/silastammerik/scenter/commit/e623520e3f380dbd14fd93f727f63df0abcb5c12))
* **security:** aplicar correções obrigatórias do audit de segurança ([c702e3f](https://github.com/silastammerik/scenter/commit/c702e3fe89f0a7ce174790706a064b1ebafaa861))
* **servers:** aceitar security_refresh no force audit ([#27](https://github.com/silastammerik/scenter/issues/27)) ([7f4e275](https://github.com/silastammerik/scenter/commit/7f4e2759da80e529e01facdfdf938a0aa63e7114))
* **ui:** esconder a barrinha de rolagem da navegação de abas ([#21](https://github.com/silastammerik/scenter/issues/21)) ([0545451](https://github.com/silastammerik/scenter/commit/0545451c87d7a583fa1296825fdf465c49c41ebd))
* **ui:** footer não colava na base (min-h-0 no main) ([#23](https://github.com/silastammerik/scenter/issues/23)) ([1085f4b](https://github.com/silastammerik/scenter/commit/1085f4bbf1d11f4e303580dcc1c66e4bf1dd6aeb))

## [1.2.0](https://github.com/silastammerik/scenter/compare/v1.1.0...v1.2.0) (2026-06-09)


### Features

* **contas:** ordenação por coluna na listagem de contas cPanel — disco, banda, inodes, status… ([7b054eb](https://github.com/silastammerik/scenter/commit/7b054eb3fd2d9d7ba8874b553be26a0a32f6e826))
* **servidor:** sessões ativas (who) na Visão geral — usuário, origem, terminal e horário de login ([7b054eb](https://github.com/silastammerik/scenter/commit/7b054eb3fd2d9d7ba8874b553be26a0a32f6e826))
* **changelog:** área de Changelog in-app — item na sidebar, versão clicável no rodapé e badge de "novo" ([f45041b](https://github.com/silastammerik/scenter/commit/f45041b484be3c59205c7c96cbc47945194725d7))


### Bug Fixes

* **ui:** pausar o auto-refresh enquanto há um modal aberto (não fecha o pop-up no meio do uso) ([7a4be4a](https://github.com/silastammerik/scenter/commit/7a4be4ad98918447695ad064422a586ad6f49e28))
* **changelog:** data da versão formatada no idioma selecionado ([3a6cbc5](https://github.com/silastammerik/scenter/commit/3a6cbc53f497df3b98ef9c9479175bdb23453151))

## [1.1.0](https://github.com/silastammerik/scenter/compare/v1.0.0...v1.1.0) (2026-06-09)


### Features

* **auth:** auto-logout por inatividade configurável por usuário ([e36c1c6](https://github.com/silastammerik/scenter/commit/e36c1c6412b0800e227ae865dcdb9077b1e88271))
* **cve:** modo de auto-apply imediato + timing por servidor ([a646aa9](https://github.com/silastammerik/scenter/commit/a646aa96db92353ef84e73c91dfa46dc4a360c7c))
* **landing:** bandeira 🇧🇷 no 'Feito no Brasil' e no rodapé 'Hospedado no Brasil' ([db79a4c](https://github.com/silastammerik/scenter/commit/db79a4c9b7b3debf3569e3b570910820e9559b89))


### Bug Fixes

* **alerts:** destrava a reconciliação de alertas (advisory lock int4) ([7448f35](https://github.com/silastammerik/scenter/commit/7448f356b639d14f3754810a8b042f49d22b968b))
* **cve:** hardening do auto-apply — scan obsoleto, no-op, reboot-aware, cache do agente ([246781d](https://github.com/silastammerik/scenter/commit/246781d33871bb35d3f7e07e61da1f52f2f24acd))
