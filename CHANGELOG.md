# Changelog

## [1.3.0](https://github.com/silastammerik/scenter/compare/v1.2.0...v1.3.0) (2026-12-21)


### Features

* **admin:** cancelar assinatura paga — imediato ou no fim do período ([3635d69](https://github.com/silastammerik/scenter/commit/3635d6919ed363030e60ee6dc185b1b2c43557ac))
* **admin:** dashboard de visão geral do sistema ([#24](https://github.com/silastammerik/scenter/issues/24)) ([94b338d](https://github.com/silastammerik/scenter/commit/94b338d802137bf935c2cefbd0d48492d4e196e2))
* **admin:** gráficos no overview + clientes por nº de servidores ([#26](https://github.com/silastammerik/scenter/issues/26)) ([0eaec55](https://github.com/silastammerik/scenter/commit/0eaec5591e6f2b1402d5bbe6e0e3bf243290d657))
* **agent:** opção --uninstall com remoção completa ([b7cefbd](https://github.com/silastammerik/scenter/commit/b7cefbd5f15ea409a809971c855b7acbf52fb861))
* **billing:** gateway Stripe (USD) coexistindo com AbacatePay (BRL) ([4a54bfa](https://github.com/silastammerik/scenter/commit/4a54bfab9974d3672ad27867b4d252ff388cd605))
* **billing:** moeda automática por país (CF-IPCountry) + override + lock ([46166d8](https://github.com/silastammerik/scenter/commit/46166d820473e5637a59b38d3ab8a9b90abc7b52))
* **billing:** número humano de 8 dígitos por fatura ([84c9e3f](https://github.com/silastammerik/scenter/commit/84c9e3f73a03673b2474405fbea7b90b22012c00))
* **billing:** roteamento de checkout ciente de gateways ativos (fallback) ([bb34b5a](https://github.com/silastammerik/scenter/commit/bb34b5a1c52e0e7ad875cba633b3831d6bab2a06))
* **billing:** tabela de planos com cards 3-col + matriz de comparação ([dda625f](https://github.com/silastammerik/scenter/commit/dda625f401d4ca56487ed74a69f702201577742b))
* **cve:** integrar cve.now como 3ª fonte de CVEs ([f80b17d](https://github.com/silastammerik/scenter/commit/f80b17d24d0d4103d092f2856ed91cc0342c9498))
* **plans:** Free vê updates mas não aplica pelo sCenter ([#19](https://github.com/silastammerik/scenter/issues/19)) ([3836b4d](https://github.com/silastammerik/scenter/commit/3836b4d6fe1fb924e070efaa56d8b8ee36c878f2))
* **plans:** teaser de segurança no Free + addon DirectAdmin ([5c8efb3](https://github.com/silastammerik/scenter/commit/5c8efb3dbbcc5b3160d3589fd69d6f9c9eb882c8))
* **roadmap:** board público votável com tradução e descrição por IA ([9f2c4f0](https://github.com/silastammerik/scenter/commit/9f2c4f0395cfa94eec6524f654ef2cbf8d71f98a))
* **security:** notificar auto-apply de CVE (popup nativo + destaque no feed) ([16a9505](https://github.com/silastammerik/scenter/commit/16a95058fdd08a55286bec726ca129cfa24016fb))
* **selfhosted:** desliga paywall no build self-hosted (billing, invoices, upgrade, trial) ([e8ae3fd](https://github.com/silastammerik/scenter/commit/e8ae3fdf6e4ded96d17ae6a370c61cc7f538de12))
* **selfhosted:** instalação self-hosted em containers (open source) ([e847df1](https://github.com/silastammerik/scenter/commit/e847df10ca990603ec8ea8f112a8ef023aa83c3c))
* **server:** detectar e mostrar IP público (v4 + v6) no header ([#22](https://github.com/silastammerik/scenter/issues/22)) ([d9c8746](https://github.com/silastammerik/scenter/commit/d9c8746f013c16f3909a965c28446f154fb7c33e))
* **tickets:** sistema de chamados de suporte na Ajuda + admin ([80a59a1](https://github.com/silastammerik/scenter/commit/80a59a12ccc4966027ffdc576db570aef6806dbd))


### Bug Fixes

* **agent:** bloquear injeção via ?base= no install.sh e remover tail_log ([0e6955e](https://github.com/silastammerik/scenter/commit/0e6955e1ff636adef9aa5a12544f375030963fdc))
* **auth:** 1º boot cria workspace + subscription pro admin inicial ([56bdb98](https://github.com/silastammerik/scenter/commit/56bdb98082ac6bfd1a9d0159fe72990bd9ee744a))
* **billing:** AbacatePay redireciona ao sCenter após pagamento (completionUrl) ([4554c9a](https://github.com/silastammerik/scenter/commit/4554c9aa06922d380a3826133ac0f792b4ca7ee3))
* **billing:** default de moeda = BRL quando país desconhecido (+ /whereami) ([cf755f4](https://github.com/silastammerik/scenter/commit/cf755f4ced538a7c2372485f32a3028d7b257491))
* **billing:** parsear payload v2 aninhado no webhook (data.checkout/subscription) ([56a4282](https://github.com/silastammerik/scenter/commit/56a42820232507616275e2e8d0aa785c0e5d34db))
* **billing:** self-heal iterativo de refs stale no checkout + delete de webhook via query ([b2cd4de](https://github.com/silastammerik/scenter/commit/b2cd4dec3426a42e5fe9c2128dd58fd54ab53e72))
* **billing:** Stripe UI — publishable acima do secret + botão registrar webhook sempre clicável ([694948d](https://github.com/silastammerik/scenter/commit/694948d24572f7797dd7b3e538937c4c7c1b972b))
* **billing:** webhook AbacatePay lê externalId/workspaceId de data.checkout ([182bb0c](https://github.com/silastammerik/scenter/commit/182bb0cbec03d1d96f63c2f43eae5b1e463f4858))
* **i18n:** servidor não é só cPanel/WHM no estado vazio ([#18](https://github.com/silastammerik/scenter/issues/18)) ([66face4](https://github.com/silastammerik/scenter/commit/66face472cf1cb9ea589010c003b2139b7286cdb))
* **landing:** resolver comando de instalação e CTAs pelo domínio atual ([d157719](https://github.com/silastammerik/scenter/commit/d157719fcb033dfebdd5a210af0d4db478f1931e))
* **landing:** self-hosted remove 'Pricing' do footer ([c0b379a](https://github.com/silastammerik/scenter/commit/c0b379a48e5775f6b2883923c6012e4bb3b83548))
* **plans:** esconder/gatear o botão Ping no plano Free ([#20](https://github.com/silastammerik/scenter/issues/20)) ([34deccf](https://github.com/silastammerik/scenter/commit/34deccff99839e39507542ad17b6f2d7e72e6ab4))
* **security:** aplicar correções obrigatórias do audit de segurança ([fb327d4](https://github.com/silastammerik/scenter/commit/fb327d47268d8e807404cda4e63933e22a38e82c))
* **servers:** aceitar security_refresh no force audit ([#27](https://github.com/silastammerik/scenter/issues/27)) ([b46fdc7](https://github.com/silastammerik/scenter/commit/b46fdc7fb040f32722e55a74338cc29296857a01))
* **ui:** esconder a barrinha de rolagem da navegação de abas ([#21](https://github.com/silastammerik/scenter/issues/21)) ([67bdb99](https://github.com/silastammerik/scenter/commit/67bdb99e6f0cc0f23539be081b02602b49d8aaa4))
* **ui:** footer não colava na base (min-h-0 no main) ([#23](https://github.com/silastammerik/scenter/issues/23)) ([d6ffe1d](https://github.com/silastammerik/scenter/commit/d6ffe1d55165573eaf6beae9e0fa40015ce4ee34))

## [1.2.0](https://github.com/silastammerik/scenter/compare/v1.1.0...v1.2.0) (2026-06-09)


### Features

* **contas:** ordenação por coluna na listagem de contas cPanel — disco, banda, inodes, status… ([c4567ae](https://github.com/silastammerik/scenter/commit/c4567ae7af5a56b42bfc0b74e03e17e74949e74c))
* **servidor:** sessões ativas (who) na Visão geral — usuário, origem, terminal e horário de login ([c4567ae](https://github.com/silastammerik/scenter/commit/c4567ae7af5a56b42bfc0b74e03e17e74949e74c))
* **changelog:** área de Changelog in-app — item na sidebar, versão clicável no rodapé e badge de "novo" ([7248c9d](https://github.com/silastammerik/scenter/commit/7248c9d06c65d3d11bfefc5efd03b4f34d0737ca))


### Bug Fixes

* **ui:** pausar o auto-refresh enquanto há um modal aberto (não fecha o pop-up no meio do uso) ([7cfd4c9](https://github.com/silastammerik/scenter/commit/7cfd4c9e14622e36c6b102bf3317e5219a68e8c5))
* **changelog:** data da versão formatada no idioma selecionado ([237e0de](https://github.com/silastammerik/scenter/commit/237e0de55460592d580053cd26a851da44c0d4ad))

## [1.1.0](https://github.com/silastammerik/scenter/compare/v1.0.0...v1.1.0) (2026-06-09)


### Features

* **auth:** auto-logout por inatividade configurável por usuário ([1ee204e](https://github.com/silastammerik/scenter/commit/1ee204e28c629a96b13ef92d677d02600df18304))
* **cve:** modo de auto-apply imediato + timing por servidor ([f2c4f19](https://github.com/silastammerik/scenter/commit/f2c4f19c06ece1e817791e6aac25e31f920a6fc1))
* **landing:** bandeira 🇧🇷 no 'Feito no Brasil' e no rodapé 'Hospedado no Brasil' ([16f2de1](https://github.com/silastammerik/scenter/commit/16f2de1922746f4ceaddf7f605c69b42d651d81a))


### Bug Fixes

* **alerts:** destrava a reconciliação de alertas (advisory lock int4) ([f7baed4](https://github.com/silastammerik/scenter/commit/f7baed481d012c40a803642bbecda0ad01ae731e))
* **cve:** hardening do auto-apply — scan obsoleto, no-op, reboot-aware, cache do agente ([60335c2](https://github.com/silastammerik/scenter/commit/60335c217388f4439b4a46e7d3e11f5b48fbd127))
