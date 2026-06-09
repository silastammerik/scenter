# Changelog

## [1.1.0](https://github.com/silastammerik/scenter/compare/v1.0.0...v1.1.0) (2026-06-09)


### Features

* **auth:** auto-logout por inatividade configurável por usuário ([508932e](https://github.com/silastammerik/scenter/commit/508932eb2388a965a93fcaa835dc937f32ab2888))
* **auth:** tempo de auto-logout por inatividade configurável por usuário ([447af87](https://github.com/silastammerik/scenter/commit/447af87dc6c63f966589218c4a5511d913907348))
* **cve:** auto-apply imediato + timing por servidor ([8d244db](https://github.com/silastammerik/scenter/commit/8d244dbe4ad72feea6a74a47295901bd17c36aa3))
* **cve:** modo de auto-apply imediato + timing por servidor ([ad26c52](https://github.com/silastammerik/scenter/commit/ad26c52bfeb3c31dab4e1eee0ea68d271522165f))
* **landing:** bandeira 🇧🇷 no 'Feito no Brasil' e no rodapé 'Hospedado no Brasil' ([606c172](https://github.com/silastammerik/scenter/commit/606c1722468a49cac0d221789a838e98b16cb78e))


### Bug Fixes

* **alerts:** cast advisory lock params to int4 to unblock reconciliation ([771bcd6](https://github.com/silastammerik/scenter/commit/771bcd60ef337cd54775854d7c4d71bf524a6b6f))
* **alerts:** destrava reconciliação (advisory lock int4) ([f5e28a1](https://github.com/silastammerik/scenter/commit/f5e28a1623d600311fdbabf0bbac163b1efca211))
* **cve:** hardening do auto-apply (scan obsoleto, no-op, reboot, cache do agente) ([4a170d9](https://github.com/silastammerik/scenter/commit/4a170d9318b88708956ddf92b030b388b2603c76))
* **cve:** hardening do pipeline de auto-apply (scan obsoleto, no-op, reboot, cache do agente) ([2e596ea](https://github.com/silastammerik/scenter/commit/2e596ea7f66fa43bde9defc987e14bc2b9e2a4d8))
