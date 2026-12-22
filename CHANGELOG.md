# Changelog

## [1.3.0](https://github.com/silastammerik/scenter/compare/v1.2.0...v1.3.0) (2026-12-21)


### Features

* **admin:** cancelar assinatura paga — imediato ou no fim do período ([fc810c1](https://github.com/silastammerik/scenter/commit/fc810c18180524fea1cd4a5b8f3a73a17e3e601d))
* **admin:** dashboard de visão geral do sistema ([#24](https://github.com/silastammerik/scenter/issues/24)) ([3d7b30a](https://github.com/silastammerik/scenter/commit/3d7b30a03b1702c8c056ff005b8da929fb180722))
* **admin:** gráficos no overview + clientes por nº de servidores ([#26](https://github.com/silastammerik/scenter/issues/26)) ([530b379](https://github.com/silastammerik/scenter/commit/530b3796c22e1bf8795654ebf758c8e30bcb6bbf))
* **agent:** opção --uninstall com remoção completa ([971dbc7](https://github.com/silastammerik/scenter/commit/971dbc72bd42d7d069281ef4dcbbe21f9826b07e))
* **billing:** gateway Stripe (USD) coexistindo com AbacatePay (BRL) ([4d7d963](https://github.com/silastammerik/scenter/commit/4d7d963f1f93027c6f8e02215bbc9326db19ca1b))
* **billing:** moeda automática por país (CF-IPCountry) + override + lock ([58c3d18](https://github.com/silastammerik/scenter/commit/58c3d1808967d2d4e4217e3ccd06e1ab76ad17ca))
* **billing:** número humano de 8 dígitos por fatura ([0268bcb](https://github.com/silastammerik/scenter/commit/0268bcb3e6e475da10874ae3ed23beac18ae5c2c))
* **billing:** roteamento de checkout ciente de gateways ativos (fallback) ([71404e3](https://github.com/silastammerik/scenter/commit/71404e308ea292a9da823ae5c0027540bf0db5d9))
* **billing:** tabela de planos com cards 3-col + matriz de comparação ([38a462d](https://github.com/silastammerik/scenter/commit/38a462db4c5b5456078607ea7b9ff683a98998c9))
* **cve:** integrar cve.now como 3ª fonte de CVEs ([83f608d](https://github.com/silastammerik/scenter/commit/83f608de49d7cd57874780f2fd052ed941d566e0))
* **plans:** Free vê updates mas não aplica pelo sCenter ([#19](https://github.com/silastammerik/scenter/issues/19)) ([6add692](https://github.com/silastammerik/scenter/commit/6add692ae93b5d12c6bd8255cb088b43a016b8e2))
* **plans:** teaser de segurança no Free + addon DirectAdmin ([80598c1](https://github.com/silastammerik/scenter/commit/80598c13190607b8452f4d9f2c9174c2c8a756c5))
* **roadmap:** board público votável com tradução e descrição por IA ([812288d](https://github.com/silastammerik/scenter/commit/812288da39d9c903806070f67da8619464e31eca))
* **security:** notificar auto-apply de CVE (popup nativo + destaque no feed) ([e07d014](https://github.com/silastammerik/scenter/commit/e07d0142c239f428dc3f1536a01e6edfa1658fb1))
* **selfhosted:** desliga paywall no build self-hosted (billing, invoices, upgrade, trial) ([b611aa3](https://github.com/silastammerik/scenter/commit/b611aa33ba9020be307534e239e8bdcc7a805683))
* **selfhosted:** instalação self-hosted em containers (open source) ([94c172e](https://github.com/silastammerik/scenter/commit/94c172e18621d3bcfd76e276d8a2c7cc7dcb8203))
* **server:** detectar e mostrar IP público (v4 + v6) no header ([#22](https://github.com/silastammerik/scenter/issues/22)) ([de1628e](https://github.com/silastammerik/scenter/commit/de1628e6b79ddf9f51ccb14cd71b35bbfcc35340))
* **tickets:** sistema de chamados de suporte na Ajuda + admin ([d37e8c7](https://github.com/silastammerik/scenter/commit/d37e8c78af9c818057ea012882062dfd6e42d98e))


### Bug Fixes

* **agent:** bloquear injeção via ?base= no install.sh e remover tail_log ([2ea2245](https://github.com/silastammerik/scenter/commit/2ea2245e3cdabd4fb1442bd906f3d0f9a8578839))
* **auth:** 1º boot cria workspace + subscription pro admin inicial ([1b18bfd](https://github.com/silastammerik/scenter/commit/1b18bfdb99c1f238e70a50349ae9c5e0188a12f4))
* **billing:** AbacatePay redireciona ao sCenter após pagamento (completionUrl) ([000b3bb](https://github.com/silastammerik/scenter/commit/000b3bb26cdc2d15df9c8863d77354cdb3769b7b))
* **billing:** default de moeda = BRL quando país desconhecido (+ /whereami) ([123f2f8](https://github.com/silastammerik/scenter/commit/123f2f8a3b8cb412743621cc37cd5202564db00b))
* **billing:** parsear payload v2 aninhado no webhook (data.checkout/subscription) ([5ccb346](https://github.com/silastammerik/scenter/commit/5ccb346778157c38037d525ec2797623e2c85d32))
* **billing:** self-heal iterativo de refs stale no checkout + delete de webhook via query ([a5b69fc](https://github.com/silastammerik/scenter/commit/a5b69fc57a98be6ed4e7655b1dc9606391463e3f))
* **billing:** Stripe UI — publishable acima do secret + botão registrar webhook sempre clicável ([57c06da](https://github.com/silastammerik/scenter/commit/57c06da119d83fee216dd1d27c6a58b99c39ac09))
* **billing:** webhook AbacatePay lê externalId/workspaceId de data.checkout ([c18b493](https://github.com/silastammerik/scenter/commit/c18b493762c80ad3c0a4753a0eaacdc8a3364dd9))
* **i18n:** servidor não é só cPanel/WHM no estado vazio ([#18](https://github.com/silastammerik/scenter/issues/18)) ([b432945](https://github.com/silastammerik/scenter/commit/b43294593c16abe7631bad56b65e73446296a430))
* **landing:** resolver comando de instalação e CTAs pelo domínio atual ([88c3280](https://github.com/silastammerik/scenter/commit/88c328024602f810fd1ae476979311f3a301bade))
* **landing:** self-hosted remove 'Pricing' do footer ([e0a2a17](https://github.com/silastammerik/scenter/commit/e0a2a170c6c44abe2433850943c951a4b7a2aca4))
* **plans:** esconder/gatear o botão Ping no plano Free ([#20](https://github.com/silastammerik/scenter/issues/20)) ([c372704](https://github.com/silastammerik/scenter/commit/c372704a0c490b262eef0d0df6d993769f7c4f0b))
* **security:** aplicar correções obrigatórias do audit de segurança ([2b27fbd](https://github.com/silastammerik/scenter/commit/2b27fbdb7bd85153a45b64927a8fdbc517665742))
* **servers:** aceitar security_refresh no force audit ([#27](https://github.com/silastammerik/scenter/issues/27)) ([4bd764b](https://github.com/silastammerik/scenter/commit/4bd764b7fa88404dbbccaa2aecb2d62438cee37a))
* **ui:** esconder a barrinha de rolagem da navegação de abas ([#21](https://github.com/silastammerik/scenter/issues/21)) ([cba1395](https://github.com/silastammerik/scenter/commit/cba1395c98020937cf6bf78c5334ec425f4f515d))
* **ui:** footer não colava na base (min-h-0 no main) ([#23](https://github.com/silastammerik/scenter/issues/23)) ([b7fdd20](https://github.com/silastammerik/scenter/commit/b7fdd20b6949ba0603fb50309386dafb0f82b256))

## [1.2.0](https://github.com/silastammerik/scenter/compare/v1.1.0...v1.2.0) (2026-06-09)


### Features

* **contas:** ordenação por coluna na listagem de contas cPanel — disco, banda, inodes, status… ([cfe34bc](https://github.com/silastammerik/scenter/commit/cfe34bc76d6eb472d567b38758f6b804862f44a1))
* **servidor:** sessões ativas (who) na Visão geral — usuário, origem, terminal e horário de login ([cfe34bc](https://github.com/silastammerik/scenter/commit/cfe34bc76d6eb472d567b38758f6b804862f44a1))
* **changelog:** área de Changelog in-app — item na sidebar, versão clicável no rodapé e badge de "novo" ([cdecc75](https://github.com/silastammerik/scenter/commit/cdecc75e4021e7df6985ce97141ab0533f223d55))


### Bug Fixes

* **ui:** pausar o auto-refresh enquanto há um modal aberto (não fecha o pop-up no meio do uso) ([12d2b66](https://github.com/silastammerik/scenter/commit/12d2b66ebc24e7c67d47e4aa0f3b5d74f7ec683c))
* **changelog:** data da versão formatada no idioma selecionado ([be8e516](https://github.com/silastammerik/scenter/commit/be8e516632ee21335fd5917f746be7c16fcce04c))

## [1.1.0](https://github.com/silastammerik/scenter/compare/v1.0.0...v1.1.0) (2026-06-09)


### Features

* **auth:** auto-logout por inatividade configurável por usuário ([85ae3fc](https://github.com/silastammerik/scenter/commit/85ae3fc884a46c68a0914145db43e2b7f863e71c))
* **cve:** modo de auto-apply imediato + timing por servidor ([68a9ac7](https://github.com/silastammerik/scenter/commit/68a9ac7c0b214910b27ffadfe89e084df8711e30))
* **landing:** bandeira 🇧🇷 no 'Feito no Brasil' e no rodapé 'Hospedado no Brasil' ([d3484b1](https://github.com/silastammerik/scenter/commit/d3484b1a2c7775e6320c17f940695f5a8ec7a22a))


### Bug Fixes

* **alerts:** destrava a reconciliação de alertas (advisory lock int4) ([69c2b14](https://github.com/silastammerik/scenter/commit/69c2b1480bef4f33334b586c2d2ab99457777eb8))
* **cve:** hardening do auto-apply — scan obsoleto, no-op, reboot-aware, cache do agente ([2c98532](https://github.com/silastammerik/scenter/commit/2c98532b4712ca6a2d2649c1f9a934004e04295a))
