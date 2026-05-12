/*
  Warnings:

  - You are about to drop the column `appsJson` on the `Snapshot` table. All the data in the column will be lost.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Snapshot" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serverId" INTEGER NOT NULL,
    "collectedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hostname" TEXT,
    "osRelease" TEXT,
    "kernel" TEXT,
    "loadAvg1" REAL,
    "loadAvg5" REAL,
    "loadAvg15" REAL,
    "cpanelVersion" TEXT,
    "accountsTotal" INTEGER,
    "diskUsedMB" INTEGER,
    "bandwidthMB" INTEGER,
    "accountsJson" TEXT,
    "servicesJson" TEXT,
    "ipsJson" TEXT,
    "phpVersionsJson" TEXT,
    "cpanelFeaturesCount" INTEGER,
    "errorsJson" TEXT,
    "rawJson" TEXT,
    CONSTRAINT "Snapshot_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Snapshot" ("accountsJson", "accountsTotal", "bandwidthMB", "collectedAt", "cpanelVersion", "diskUsedMB", "errorsJson", "hostname", "id", "ipsJson", "kernel", "loadAvg1", "loadAvg15", "loadAvg5", "osRelease", "rawJson", "serverId", "servicesJson") SELECT "accountsJson", "accountsTotal", "bandwidthMB", "collectedAt", "cpanelVersion", "diskUsedMB", "errorsJson", "hostname", "id", "ipsJson", "kernel", "loadAvg1", "loadAvg15", "loadAvg5", "osRelease", "rawJson", "serverId", "servicesJson" FROM "Snapshot";
DROP TABLE "Snapshot";
ALTER TABLE "new_Snapshot" RENAME TO "Snapshot";
CREATE INDEX "Snapshot_serverId_collectedAt_idx" ON "Snapshot"("serverId", "collectedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
