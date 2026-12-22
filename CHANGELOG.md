# Changelog

## [1.3.0](https://github.com/silastammerik/scenter/compare/v1.2.0...v1.3.0) (2026-12-21)


### Features

* **admin:** cancelar assinatura paga — imediato ou no fim do período ([5e81ccb](https://github.com/silastammerik/scenter/commit/5e81ccb581d2799aa62cbb0563fe2cf7dd93a4d5))
* **admin:** dashboard de visão geral do sistema ([#24](https://github.com/silastammerik/scenter/issues/24)) ([164feb0](https://github.com/silastammerik/scenter/commit/164feb006223967932ea22fa48c185c2dd874f1a))
* **admin:** gráficos no overview + clientes por nº de servidores ([#26](https://github.com/silastammerik/scenter/issues/26)) ([e6c9ac8](https://github.com/silastammerik/scenter/commit/e6c9ac8ef5e80887a3cfe28786214bc1f4046074))
* **agent:** opção --uninstall com remoção completa ([acf49d5](https://github.com/silastammerik/scenter/commit/acf49d5c6990acb1d750b4d02b2bf091ed828ea7))
* **billing:** gateway Stripe (USD) coexistindo com AbacatePay (BRL) ([1ebe390](https://github.com/silastammerik/scenter/commit/1ebe3900ba7daa1037284e0ff298a9bea53549d2))
* **billing:** moeda automática por país (CF-IPCountry) + override + lock ([43ddad0](https://github.com/silastammerik/scenter/commit/43ddad00ffd5aa11770ffcaa7bea4676f0059e08))
* **billing:** número humano de 8 dígitos por fatura ([65ab3ec](https://github.com/silastammerik/scenter/commit/65ab3ec4626b143450576e6af5cf19e1a8359de3))
* **billing:** roteamento de checkout ciente de gateways ativos (fallback) ([63c5c90](https://github.com/silastammerik/scenter/commit/63c5c904bf7939ac2fc1f907899d37d9544905f3))
* **billing:** tabela de planos com cards 3-col + matriz de comparação ([d8f8fba](https://github.com/silastammerik/scenter/commit/d8f8fba4712fff28c54bcaaeb4e4c3bfaf2b8543))
* **cve:** integrar cve.now como 3ª fonte de CVEs ([8f4366b](https://github.com/silastammerik/scenter/commit/8f4366bae5a422efc07dd6e73a53f1eac6d1acc4))
* **plans:** Free vê updates mas não aplica pelo sCenter ([#19](https://github.com/silastammerik/scenter/issues/19)) ([f92b718](https://github.com/silastammerik/scenter/commit/f92b718c2459c579ae8d5cc6cc55863e8a702722))
* **plans:** teaser de segurança no Free + addon DirectAdmin ([72adc7f](https://github.com/silastammerik/scenter/commit/72adc7fe2e281c8f6e928d70f5abe51c25d1cf95))
* **roadmap:** board público votável com tradução e descrição por IA ([d7e09f1](https://github.com/silastammerik/scenter/commit/d7e09f1c78391282f201af54c3b986cee7d6760b))
* **security:** notificar auto-apply de CVE (popup nativo + destaque no feed) ([a7519dd](https://github.com/silastammerik/scenter/commit/a7519dd46cb696ae51513a0f23bc90e3af85f742))
* **selfhosted:** desliga paywall no build self-hosted (billing, invoices, upgrade, trial) ([455d192](https://github.com/silastammerik/scenter/commit/455d192220e9c50ddad87981ed90f056e914c53c))
* **selfhosted:** instalação self-hosted em containers (open source) ([19040a3](https://github.com/silastammerik/scenter/commit/19040a325e3a5773fef9701ae85f2d7289f37306))
* **server:** detectar e mostrar IP público (v4 + v6) no header ([#22](https://github.com/silastammerik/scenter/issues/22)) ([504ee27](https://github.com/silastammerik/scenter/commit/504ee27201b36e0522ba9942a3ac90f409534d33))
* **tickets:** sistema de chamados de suporte na Ajuda + admin ([eeb0267](https://github.com/silastammerik/scenter/commit/eeb0267944cf90a3125dff59e7cb8af5f63818cc))


### Bug Fixes

* **agent:** bloquear injeção via ?base= no install.sh e remover tail_log ([a195e60](https://github.com/silastammerik/scenter/commit/a195e6088be0fc329f9426884d3c08f4ef2c6486))
* **auth:** 1º boot cria workspace + subscription pro admin inicial ([bee9c5a](https://github.com/silastammerik/scenter/commit/bee9c5a4d4f898ce215aeda7afd08098a615810f))
* **billing:** AbacatePay redireciona ao sCenter após pagamento (completionUrl) ([face05f](https://github.com/silastammerik/scenter/commit/face05f6b98f165548a5bfbb7417f67cf012c317))
* **billing:** default de moeda = BRL quando país desconhecido (+ /whereami) ([dd3f74f](https://github.com/silastammerik/scenter/commit/dd3f74f5f8a436ae74ff3ef1a7b9970ae22ec5fb))
* **billing:** parsear payload v2 aninhado no webhook (data.checkout/subscription) ([d3ed1cb](https://github.com/silastammerik/scenter/commit/d3ed1cbfa9d5c7e9d62e88b7ed3d71b0754d593d))
* **billing:** self-heal iterativo de refs stale no checkout + delete de webhook via query ([dc7081a](https://github.com/silastammerik/scenter/commit/dc7081a6a366acd40b86b742905e2c434c22292d))
* **billing:** Stripe UI — publishable acima do secret + botão registrar webhook sempre clicável ([1f46b5e](https://github.com/silastammerik/scenter/commit/1f46b5eb4a321c9572a475fecf425558a35693ef))
* **billing:** webhook AbacatePay lê externalId/workspaceId de data.checkout ([85d3dcb](https://github.com/silastammerik/scenter/commit/85d3dcba2f1b6205f1e2dee7d6525c80ae019289))
* **i18n:** servidor não é só cPanel/WHM no estado vazio ([#18](https://github.com/silastammerik/scenter/issues/18)) ([eed7be8](https://github.com/silastammerik/scenter/commit/eed7be8ea3e6a39b3015319039fdcda472aade81))
* **landing:** resolver comando de instalação e CTAs pelo domínio atual ([ce810b9](https://github.com/silastammerik/scenter/commit/ce810b99df4b89c460d747d39685517862b32137))
* **landing:** self-hosted remove 'Pricing' do footer ([87aad98](https://github.com/silastammerik/scenter/commit/87aad98d2f552e930ce17e3404a8c3831d87c9b2))
* **plans:** esconder/gatear o botão Ping no plano Free ([#20](https://github.com/silastammerik/scenter/issues/20)) ([e7a573d](https://github.com/silastammerik/scenter/commit/e7a573d4ff507c63fedd92e73a2ff506db826711))
* **security:** aplicar correções obrigatórias do audit de segurança ([a80ce35](https://github.com/silastammerik/scenter/commit/a80ce35f3fac1ecccbcfcae25b0ccf0b233c33e0))
* **servers:** aceitar security_refresh no force audit ([#27](https://github.com/silastammerik/scenter/issues/27)) ([6a3293f](https://github.com/silastammerik/scenter/commit/6a3293f195f48809febbaf217f3e06e033f9992a))
* **ui:** esconder a barrinha de rolagem da navegação de abas ([#21](https://github.com/silastammerik/scenter/issues/21)) ([2f57577](https://github.com/silastammerik/scenter/commit/2f575770b92f7f57da7c342bf022907797521a07))
* **ui:** footer não colava na base (min-h-0 no main) ([#23](https://github.com/silastammerik/scenter/issues/23)) ([4c35529](https://github.com/silastammerik/scenter/commit/4c35529b4f4ca78fa03dd19189925ebc6d2e5441))

## [1.2.0](https://github.com/silastammerik/scenter/compare/v1.1.0...v1.2.0) (2026-06-09)


### Features

* **contas:** ordenação por coluna na listagem de contas cPanel — disco, banda, inodes, status… ([14c00a3](https://github.com/silastammerik/scenter/commit/14c00a392205bc6e323f4306712770180ce1c5af))
* **servidor:** sessões ativas (who) na Visão geral — usuário, origem, terminal e horário de login ([14c00a3](https://github.com/silastammerik/scenter/commit/14c00a392205bc6e323f4306712770180ce1c5af))
* **changelog:** área de Changelog in-app — item na sidebar, versão clicável no rodapé e badge de "novo" ([ce6cd99](https://github.com/silastammerik/scenter/commit/ce6cd993eb561006c73d201a76c346f52ca9650c))


### Bug Fixes

* **ui:** pausar o auto-refresh enquanto há um modal aberto (não fecha o pop-up no meio do uso) ([9382d06](https://github.com/silastammerik/scenter/commit/9382d0629b19cc63e97bddbdf7e14e6a5eafcd16))
* **changelog:** data da versão formatada no idioma selecionado ([cc4aa62](https://github.com/silastammerik/scenter/commit/cc4aa62466a0b9bc0eb8d4fd298f6e4cf9bd27c6))

## [1.1.0](https://github.com/silastammerik/scenter/compare/v1.0.0...v1.1.0) (2026-06-09)


### Features

* **auth:** auto-logout por inatividade configurável por usuário ([6f7e6ef](https://github.com/silastammerik/scenter/commit/6f7e6ef8f947f9aa5898173a2eb1d0901038b25c))
* **cve:** modo de auto-apply imediato + timing por servidor ([b529c00](https://github.com/silastammerik/scenter/commit/b529c001a6aacbf138e5136708f3e8ce7bebb5d5))
* **landing:** bandeira 🇧🇷 no 'Feito no Brasil' e no rodapé 'Hospedado no Brasil' ([0687934](https://github.com/silastammerik/scenter/commit/068793462ec6a780599b23c0c90e2812dd90fe2e))


### Bug Fixes

* **alerts:** destrava a reconciliação de alertas (advisory lock int4) ([6a1d0b4](https://github.com/silastammerik/scenter/commit/6a1d0b4c1d27a1152291103f5d748860f83b2b62))
* **cve:** hardening do auto-apply — scan obsoleto, no-op, reboot-aware, cache do agente ([c6881e2](https://github.com/silastammerik/scenter/commit/c6881e26d7c843685427c3131c9c90143a8063aa))
