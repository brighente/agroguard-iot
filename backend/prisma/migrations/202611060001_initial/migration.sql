CREATE TABLE "Reading" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "deviceId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "bootId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "measuredAt" DATETIME NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "temperature" REAL,
    "humidity" REAL,
    "sensorValid" BOOLEAN NOT NULL,
    "fanOn" BOOLEAN NOT NULL,
    "level" TEXT NOT NULL,
    "elevatedSeconds" INTEGER NOT NULL,
    "configVersion" INTEGER NOT NULL
);
CREATE UNIQUE INDEX "Reading_deviceId_bootId_sequence_key" ON "Reading"("deviceId", "bootId", "sequence");
CREATE INDEX "Reading_deviceId_measuredAt_idx" ON "Reading"("deviceId", "measuredAt");
CREATE TABLE "Alert" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "deviceId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" DATETIME
);
CREATE INDEX "Alert_deviceId_startedAt_idx" ON "Alert"("deviceId", "startedAt");
CREATE TABLE "DeviceConfiguration" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "deviceId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "payload" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" DATETIME
);
CREATE UNIQUE INDEX "DeviceConfiguration_deviceId_version_key" ON "DeviceConfiguration"("deviceId", "version");
CREATE TABLE "Session" (
    "tokenHash" TEXT NOT NULL PRIMARY KEY,
    "expiresAt" DATETIME NOT NULL
);
