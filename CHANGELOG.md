# Changelog

## [1.3.0](https://github.com/silastammerik/scenter/compare/v1.2.0...v1.3.0) (2026-12-21)


### Features

* **admin:** cancelar assinatura paga — imediato ou no fim do período ([f493146](https://github.com/silastammerik/scenter/commit/f4931461ccd3be16bccb55b1346aad612f858cb3))
* **admin:** dashboard de visão geral do sistema ([#24](https://github.com/silastammerik/scenter/issues/24)) ([904bd28](https://github.com/silastammerik/scenter/commit/904bd2810173673678a028b1707b82cc3bdda8ff))
* **admin:** gráficos no overview + clientes por nº de servidores ([#26](https://github.com/silastammerik/scenter/issues/26)) ([c67aa86](https://github.com/silastammerik/scenter/commit/c67aa86e2b2d3bcae3617ac6ae405e3b975b114a))
* **agent:** opção --uninstall com remoção completa ([694d213](https://github.com/silastammerik/scenter/commit/694d213482c79b32f74e51d05cb9b17be51d6465))
* **billing:** gateway Stripe (USD) coexistindo com AbacatePay (BRL) ([fe406b3](https://github.com/silastammerik/scenter/commit/fe406b3d009d31515141e203d7b131f2f731a275))
* **billing:** moeda automática por país (CF-IPCountry) + override + lock ([750cca3](https://github.com/silastammerik/scenter/commit/750cca37a6bf0565b68bb65441cac749c23ce931))
* **billing:** número humano de 8 dígitos por fatura ([7228593](https://github.com/silastammerik/scenter/commit/72285931f7c7fbc80f299a2d2f55c7b4024fa273))
* **billing:** roteamento de checkout ciente de gateways ativos (fallback) ([ea6fdf4](https://github.com/silastammerik/scenter/commit/ea6fdf4eb8154b48ac25aa8dd4ecceeb5a92f083))
* **billing:** tabela de planos com cards 3-col + matriz de comparação ([4213438](https://github.com/silastammerik/scenter/commit/4213438b92b84c1d2187ae93357d615d45a7c456))
* **cve:** integrar cve.now como 3ª fonte de CVEs ([34ea623](https://github.com/silastammerik/scenter/commit/34ea623139c0df36b7d6f19d5df0a9e1d13d65be))
* **plans:** Free vê updates mas não aplica pelo sCenter ([#19](https://github.com/silastammerik/scenter/issues/19)) ([cb97d2a](https://github.com/silastammerik/scenter/commit/cb97d2a2732af093f8efb92d385d910b9f94c363))
* **plans:** teaser de segurança no Free + addon DirectAdmin ([864ae8c](https://github.com/silastammerik/scenter/commit/864ae8c3c8f760980328232eafb61deea7da27ad))
* **roadmap:** board público votável com tradução e descrição por IA ([6d8f2c9](https://github.com/silastammerik/scenter/commit/6d8f2c961d868dbcfa199fc1529f808a195ea82b))
* **security:** notificar auto-apply de CVE (popup nativo + destaque no feed) ([48ad0b0](https://github.com/silastammerik/scenter/commit/48ad0b0e873e6bf72a8b38cd20d4db494d0c02f7))
* **selfhosted:** desliga paywall no build self-hosted (billing, invoices, upgrade, trial) ([cf54694](https://github.com/silastammerik/scenter/commit/cf54694df375e1ed50c6f92fa8de99c001b526b0))
* **selfhosted:** instalação self-hosted em containers (open source) ([67678bb](https://github.com/silastammerik/scenter/commit/67678bb6b6dd03d1cb3d6cb5f1427ce8752ed3e9))
* **server:** detectar e mostrar IP público (v4 + v6) no header ([#22](https://github.com/silastammerik/scenter/issues/22)) ([07aa6e9](https://github.com/silastammerik/scenter/commit/07aa6e9701831b2a9c9c732f5ac3a22e1ae8aee5))
* **tickets:** sistema de chamados de suporte na Ajuda + admin ([976e89a](https://github.com/silastammerik/scenter/commit/976e89a42908e76b14a9b5dd38bcf936e74440e1))


### Bug Fixes

* **agent:** bloquear injeção via ?base= no install.sh e remover tail_log ([a7c64c9](https://github.com/silastammerik/scenter/commit/a7c64c9ee4c6405398298cac74aa4c8778d108a1))
* **auth:** 1º boot cria workspace + subscription pro admin inicial ([3605d1a](https://github.com/silastammerik/scenter/commit/3605d1ac8a1459bd62cf302ee8b8e9cb3d0bb09e))
* **billing:** AbacatePay redireciona ao sCenter após pagamento (completionUrl) ([b547ed0](https://github.com/silastammerik/scenter/commit/b547ed033062dc801f8788d67ea7fbf2b86f5856))
* **billing:** default de moeda = BRL quando país desconhecido (+ /whereami) ([95b2328](https://github.com/silastammerik/scenter/commit/95b2328d0209a7b706776bb5e6db21fabc359661))
* **billing:** parsear payload v2 aninhado no webhook (data.checkout/subscription) ([e36f80c](https://github.com/silastammerik/scenter/commit/e36f80c34ae117961ca19d5551c379c8151a8ea2))
* **billing:** self-heal iterativo de refs stale no checkout + delete de webhook via query ([9adff6a](https://github.com/silastammerik/scenter/commit/9adff6ad6afac6c3f9530eabc4410b8eff8ae84e))
* **billing:** Stripe UI — publishable acima do secret + botão registrar webhook sempre clicável ([895136f](https://github.com/silastammerik/scenter/commit/895136f1e554424e2413356ef0ff3de79127d934))
* **billing:** webhook AbacatePay lê externalId/workspaceId de data.checkout ([8abbcab](https://github.com/silastammerik/scenter/commit/8abbcabd1d1cef74ff3d7e964c82bad0ccf076f9))
* **i18n:** servidor não é só cPanel/WHM no estado vazio ([#18](https://github.com/silastammerik/scenter/issues/18)) ([df6dec5](https://github.com/silastammerik/scenter/commit/df6dec56373a690ce12933018c67953b9843bd07))
* **landing:** resolver comando de instalação e CTAs pelo domínio atual ([94044dc](https://github.com/silastammerik/scenter/commit/94044dc08f8d4c040057f34652342e1b9d4e6e2d))
* **landing:** self-hosted remove 'Pricing' do footer ([7619cba](https://github.com/silastammerik/scenter/commit/7619cba5b79385cb0f43a6cfa11242bf2e4b5413))
* **plans:** esconder/gatear o botão Ping no plano Free ([#20](https://github.com/silastammerik/scenter/issues/20)) ([2fa8f0d](https://github.com/silastammerik/scenter/commit/2fa8f0ddcfb5a7a1b60e428d3aedb7fd37dad6a1))
* **security:** aplicar correções obrigatórias do audit de segurança ([b40b9d4](https://github.com/silastammerik/scenter/commit/b40b9d4c8cafb0772abae10b656f68c09ed97ab8))
* **servers:** aceitar security_refresh no force audit ([#27](https://github.com/silastammerik/scenter/issues/27)) ([576dafb](https://github.com/silastammerik/scenter/commit/576dafb6da8dc5d8a7293fbe72275f8b6e976184))
* **ui:** esconder a barrinha de rolagem da navegação de abas ([#21](https://github.com/silastammerik/scenter/issues/21)) ([a2bc5bd](https://github.com/silastammerik/scenter/commit/a2bc5bda4857f489baae3abccc61b270e0c8248c))
* **ui:** footer não colava na base (min-h-0 no main) ([#23](https://github.com/silastammerik/scenter/issues/23)) ([0796162](https://github.com/silastammerik/scenter/commit/0796162ee718e762e90ec49343c39a06ce55f6a7))

## [1.2.0](https://github.com/silastammerik/scenter/compare/v1.1.0...v1.2.0) (2026-06-09)


### Features

* **contas:** ordenação por coluna na listagem de contas cPanel — disco, banda, inodes, status… ([cd12ed5](https://github.com/silastammerik/scenter/commit/cd12ed500126e47207d3b92bbe1f392137a2a520))
* **servidor:** sessões ativas (who) na Visão geral — usuário, origem, terminal e horário de login ([cd12ed5](https://github.com/silastammerik/scenter/commit/cd12ed500126e47207d3b92bbe1f392137a2a520))
* **changelog:** área de Changelog in-app — item na sidebar, versão clicável no rodapé e badge de "novo" ([02e9ebf](https://github.com/silastammerik/scenter/commit/02e9ebf9ebed500ad16fa6175a8b41a6ae9b6df8))


### Bug Fixes

* **ui:** pausar o auto-refresh enquanto há um modal aberto (não fecha o pop-up no meio do uso) ([a825fcf](https://github.com/silastammerik/scenter/commit/a825fcf563e3fab0ea0d82670aa5b71a6b57c344))
* **changelog:** data da versão formatada no idioma selecionado ([f0508c4](https://github.com/silastammerik/scenter/commit/f0508c4c18d9827139710149771d197243febfb8))

## [1.1.0](https://github.com/silastammerik/scenter/compare/v1.0.0...v1.1.0) (2026-06-09)


### Features

* **auth:** auto-logout por inatividade configurável por usuário ([447af87](https://github.com/silastammerik/scenter/commit/447af87dc6c63f966589218c4a5511d913907348))
* **cve:** modo de auto-apply imediato + timing por servidor ([ad26c52](https://github.com/silastammerik/scenter/commit/ad26c52bfeb3c31dab4e1eee0ea68d271522165f))
* **landing:** bandeira 🇧🇷 no 'Feito no Brasil' e no rodapé 'Hospedado no Brasil' ([606c172](https://github.com/silastammerik/scenter/commit/606c1722468a49cac0d221789a838e98b16cb78e))


### Bug Fixes

* **alerts:** destrava a reconciliação de alertas (advisory lock int4) ([f5e28a1](https://github.com/silastammerik/scenter/commit/f5e28a1623d600311fdbabf0bbac163b1efca211))
* **cve:** hardening do auto-apply — scan obsoleto, no-op, reboot-aware, cache do agente ([2e596ea](https://github.com/silastammerik/scenter/commit/2e596ea7f66fa43bde9defc987e14bc2b9e2a4d8))
