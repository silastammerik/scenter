/**
 * Build self-hosted (open source) — flag baked em build-time via
 * `VITE_SELF_HOSTED` (ARG do Dockerfile; o docker-compose.selfhosted.yml
 * passa `VITE_SELF_HOSTED=true`).
 *
 * Neste build não existe paywall: o backend roda com `SELF_HOSTED=true`
 * (entitlements = tudo liberado) e a UI esconde as telas comerciais —
 * Faturamento, Faturas, pricing da landing e as telas admin de
 * planos/billing/financeiro. No build SaaS (default) a flag é `false`
 * e nada muda.
 */
export const IS_SELF_HOSTED = import.meta.env.VITE_SELF_HOSTED === 'true';
