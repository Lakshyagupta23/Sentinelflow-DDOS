-- Additive schema sync migration for self-hosted auth, audit logs, webhooks, teams, and playbook automations.
ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `passwordHash` text;
CREATE UNIQUE INDEX IF NOT EXISTS `users_email_unique` ON `users` (`email`);

CREATE TABLE IF NOT EXISTS `audit_logs_extended` (
  `id` int AUTO_INCREMENT NOT NULL,
  `logId` varchar(64) NOT NULL,
  `userId` int,
  `organizationId` int,
  `action` varchar(128) NOT NULL,
  `resourceType` varchar(64),
  `resourceId` varchar(128),
  `details` json,
  `ipAddress` varchar(45),
  `userAgent` text,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `audit_logs_extended_id` PRIMARY KEY(`id`),
  CONSTRAINT `audit_logs_extended_logId_unique` UNIQUE(`logId`)
);

CREATE TABLE IF NOT EXISTS `webhooks` (
  `id` int AUTO_INCREMENT NOT NULL,
  `organizationId` int NOT NULL,
  `name` varchar(255) NOT NULL,
  `url` text NOT NULL,
  `secret` varchar(255) NOT NULL,
  `events` json NOT NULL,
  `active` boolean NOT NULL DEFAULT true,
  `createdBy` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `webhooks_id` PRIMARY KEY(`id`)
);

CREATE TABLE IF NOT EXISTS `webhook_deliveries` (
  `id` int AUTO_INCREMENT NOT NULL,
  `webhookId` int NOT NULL,
  `eventType` varchar(64) NOT NULL,
  `payload` json NOT NULL,
  `statusCode` int,
  `responseBody` text,
  `attempts` int NOT NULL DEFAULT 1,
  `delivered` boolean NOT NULL DEFAULT false,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `webhook_deliveries_id` PRIMARY KEY(`id`)
);

CREATE TABLE IF NOT EXISTS `teams` (
  `id` int AUTO_INCREMENT NOT NULL,
  `organizationId` int NOT NULL,
  `name` varchar(255) NOT NULL,
  `description` text,
  `createdBy` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `teams_id` PRIMARY KEY(`id`)
);

CREATE TABLE IF NOT EXISTS `team_members` (
  `id` int AUTO_INCREMENT NOT NULL,
  `teamId` int NOT NULL,
  `userId` int NOT NULL,
  `role` varchar(64) NOT NULL DEFAULT 'member',
  `joinedAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `team_members_id` PRIMARY KEY(`id`)
);

CREATE TABLE IF NOT EXISTS `playbook_automations` (
  `id` int AUTO_INCREMENT NOT NULL,
  `organizationId` int NOT NULL,
  `name` varchar(255) NOT NULL,
  `description` text,
  `triggerType` varchar(64) NOT NULL,
  `triggerCondition` json,
  `actions` json NOT NULL,
  `enabled` boolean NOT NULL DEFAULT true,
  `createdBy` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `playbook_automations_id` PRIMARY KEY(`id`)
);
