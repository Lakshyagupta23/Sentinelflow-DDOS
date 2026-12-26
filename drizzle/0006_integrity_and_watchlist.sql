-- Migration 0006: Data integrity constraints, query indexes, and threat watchlist support
-- Safe to run on TiDB Cloud / MySQL 8 (check existing duplicate rows before UNIQUE indexes).

ALTER TABLE `threat_intelligence`
  ADD COLUMN `watched` BOOLEAN NOT NULL DEFAULT FALSE;

-- Deduplicate threat_intelligence rows keeping the most recently updated row per sourceIp
DELETE t1 FROM `threat_intelligence` t1
INNER JOIN `threat_intelligence` t2
  ON t1.`sourceIp` = t2.`sourceIp`
 AND t1.`id` < t2.`id`;

CREATE UNIQUE INDEX `uq_threat_intel_source_ip` ON `threat_intelligence` (`sourceIp`);

-- Deduplicate organization_members keeping earliest membership
DELETE m1 FROM `organization_members` m1
INNER JOIN `organization_members` m2
  ON m1.`organizationId` = m2.`organizationId`
 AND m1.`userId` = m2.`userId`
 AND m1.`id` > m2.`id`;

CREATE UNIQUE INDEX `uq_org_members_org_user` ON `organization_members` (`organizationId`, `userId`);

-- Deduplicate team_members keeping earliest membership
DELETE tm1 FROM `team_members` tm1
INNER JOIN `team_members` tm2
  ON tm1.`teamId` = tm2.`teamId`
 AND tm1.`userId` = tm2.`userId`
 AND tm1.`id` > tm2.`id`;

CREATE UNIQUE INDEX `uq_team_members_team_user` ON `team_members` (`teamId`, `userId`);

-- Query performance indexes
CREATE INDEX `idx_attacks_start_time` ON `attacks` (`startTime`);
CREATE INDEX `idx_traffic_metrics_timestamp` ON `traffic_metrics` (`timestamp`);
CREATE INDEX `idx_alerts_is_read` ON `alerts` (`isRead`);
