-- CreateTable
CREATE TABLE "Server" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "label" TEXT NOT NULL,
    "hostname" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 2087,
    "username" TEXT NOT NULL DEFAULT 'root',
    "apiToken" TEXT NOT NULL,
    "insecureTLS" BOOLEAN NOT NULL DEFAULT false,
    "group" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "lastCheckedAt" DATETIME,
    "lastError" TEXT
);

-- CreateTable
CREATE TABLE "Snapshot" (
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
    "rawJson" TEXT,
    CONSTRAINT "Snapshot_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "Server" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Server_hostname_port_key" ON "Server"("hostname", "port");

-- CreateIndex
CREATE INDEX "Snapshot_serverId_collectedAt_idx" ON "Snapshot"("serverId", "collectedAt");
