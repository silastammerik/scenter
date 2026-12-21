# Changelog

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
