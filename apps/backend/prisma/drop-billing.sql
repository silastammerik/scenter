-- Remove as tabelas e colunas do antigo módulo de cobrança, que saiu do
-- projeto. Idempotente: num banco novo não faz nada. Roda antes do
-- `prisma db push`, que se recusa a apagar tabelas com linhas (o catálogo
-- de planos era semeado no boot, então toda instalação antiga tem linhas).
DROP TABLE IF EXISTS "Invoice" CASCADE;
DROP TABLE IF EXISTS "ServerAddon" CASCADE;
DROP TABLE IF EXISTS "WorkspaceSubscription" CASCADE;
DROP TABLE IF EXISTS "PlanPrice" CASCADE;
DROP TABLE IF EXISTS "Addon" CASCADE;
DROP TABLE IF EXISTS "Plan" CASCADE;
DROP TABLE IF EXISTS "BillingSettings" CASCADE;
DROP TABLE IF EXISTS "BillingGatewayCall" CASCADE;
DROP TABLE IF EXISTS "BillingWebhookEvent" CASCADE;
ALTER TABLE IF EXISTS "Workspace" DROP COLUMN IF EXISTS "plan";
ALTER TABLE IF EXISTS "Workspace" DROP COLUMN IF EXISTS "serverLimit";
