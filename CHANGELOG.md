# Changelog

## [2.0.1](https://github.com/silastammerik/scenter/compare/v2.0.0...v2.0.1) (2026-12-29)


### Features

* **cadastro:** SIGNUP_ENABLED=false fecha a criação de contas, inclusive pelo Google. Quem já tem conta continua entrando ([547d6ac](https://github.com/silastammerik/scenter/commit/547d6ac08b8e895789d9b0beea9a2ea461080b5a))
* **landing:** SHOWCASE_SITE=true deixa a página inicial só como apresentação do projeto, sem entrar nem criar conta ([547d6ac](https://github.com/silastammerik/scenter/commit/547d6ac08b8e895789d9b0beea9a2ea461080b5a))


### Bug Fixes

* **crm:** convite por e-mail vem desligado por padrão. Quem já salvou as configurações do sistema na 2.0.0 deve conferir a opção no admin ([bdc2dee](https://github.com/silastammerik/scenter/commit/bdc2dee082cfafe3c9fdc304793a582bfca6fed8))
* **crm:** links do convite por e-mail apontam sempre para a própria instalação ([bdc2dee](https://github.com/silastammerik/scenter/commit/bdc2dee082cfafe3c9fdc304793a582bfca6fed8))
* **landing:** links para o GitHub, o guia de instalação e o suporte, no lugar dos que não levavam a lugar nenhum ([3ff04a6](https://github.com/silastammerik/scenter/commit/3ff04a6dcccf91178513d4eb18ef5eaee107f859))
* **landing:** rodapé e metadados sem nome de empresa ([547d6ac](https://github.com/silastammerik/scenter/commit/547d6ac08b8e895789d9b0beea9a2ea461080b5a))

## [2.0.0](https://github.com/silastammerik/scenter/compare/v1.3.0...v2.0.0) (2026-12-22)


### Breaking Changes

* **cobrança:** módulo de cobrança removido, tudo liberado e sem planos nem limites. A atualização apaga as tabelas de planos, assinaturas e faturas: faça backup antes se quiser guardá-las ([d689e6c](https://github.com/silastammerik/scenter/commit/d689e6c27434a1cef4a63ab13aa34d8816c3967b))
* **configuração:** SELF_HOSTED e VITE_SELF_HOSTED deixam de existir; VITE_API_URL e VITE_APP_URL não têm mais valor padrão ([6d00cd6](https://github.com/silastammerik/scenter/commit/6d00cd67c4f57c602a242fbf45c423051eebfe07))

### Features

* **agent:** agent para Windows em PowerShell, com instalador e desinstalador ([09081cd](https://github.com/silastammerik/scenter/commit/09081cdb1d3c4985e1feea765078e464b7801845))
* **cve:** vulnerabilidades do Windows pelo catálogo da Microsoft (MSRC) ([9ae1598](https://github.com/silastammerik/scenter/commit/9ae15986c1e5002b154582e8758f90409cd8b7f5))
* **servidor:** telas do servidor adaptadas para Windows ([2ff7668](https://github.com/silastammerik/scenter/commit/2ff76681e0a1b5034fe35c74ae54febf2dd379fa))
* **cve:** OSV.dev como fonte de vulnerabilidades, a partir dos pacotes instalados ([44c19b0](https://github.com/silastammerik/scenter/commit/44c19b0289575bfb010253da8163c36032efafa2))
* **cve:** GitHub Advisory no catálogo e intervalo próprio por fonte ([918c55e](https://github.com/silastammerik/scenter/commit/918c55e8a9537c59c269cd9b3fbec6a1f61b2d6b))
* **admin:** tela para ligar, desligar e acompanhar as fontes de vulnerabilidade ([a7ad1df](https://github.com/silastammerik/scenter/commit/a7ad1dfe05aea1b9f0cb6865ff9b6aa420fc8b97))
* **ai:** chaves de IA por workspace, guardadas com criptografia (exige SECRETS_ENCRYPTION_KEY) ([8e18248](https://github.com/silastammerik/scenter/commit/8e182484c7eec5021715e9bd24a593ffc83e2f19))
* **ai:** provedor xAI (Grok) ([5b41269](https://github.com/silastammerik/scenter/commit/5b41269edd7f8d98ea6c7f2b0c15d582f35e5741))
* **email:** envio por servidor SMTP próprio, mail.baby ou Amazon SES ([1627f27](https://github.com/silastammerik/scenter/commit/1627f2778ce97accce677811af580a2b2a9b0f41))
* **i18n:** projeto completo em português, inglês e espanhol ([af7217b](https://github.com/silastammerik/scenter/commit/af7217b2c6c450643535f58c09c5b9ef2d4d9b6b))
* **i18n:** novo idioma só com a criação de uma pasta de traduções ([ddc9524](https://github.com/silastammerik/scenter/commit/ddc95247f69d72527287b8f07f992570b653a1a3))
* **crm:** convite por e-mail para workspaces sem nenhum agent conectado ([e219327](https://github.com/silastammerik/scenter/commit/e2193271cc8ce888641f0a19674c1a5d846db08c))


### Bug Fixes

* **security:** dependências vulneráveis atualizadas e imagem do backend mais enxuta ([ea16d57](https://github.com/silastammerik/scenter/commit/ea16d579f9492a37d6e80a97a1e34d244c53b730))
* **alertas:** alertas e atividades no idioma de quem lê ([eac90ff](https://github.com/silastammerik/scenter/commit/eac90ff2f265a8db93b270ed762f0f3c5d76dd27))
* **ui:** painel não trava mais ao navegar em instalações sem HTTP/2 ([eac90ff](https://github.com/silastammerik/scenter/commit/eac90ff2f265a8db93b270ed762f0f3c5d76dd27))
* **probes:** ping funciona na imagem Docker ([eac90ff](https://github.com/silastammerik/scenter/commit/eac90ff2f265a8db93b270ed762f0f3c5d76dd27))
* **ui:** próxima execução mostra o tempo que falta, em vez de sempre "agora" ([eac90ff](https://github.com/silastammerik/scenter/commit/eac90ff2f265a8db93b270ed762f0f3c5d76dd27))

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
