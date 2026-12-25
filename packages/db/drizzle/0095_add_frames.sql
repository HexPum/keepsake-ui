CREATE TABLE `dismissedNotices` (
	`userId` text NOT NULL,
	`bookmarkId` text NOT NULL,
	`kind` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`bookmarkId`, `kind`),
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `dismissedNotices_userId_idx` ON `dismissedNotices` (`userId`);--> statement-breakpoint
CREATE TABLE `physicalObjects` (
	`bookmarkId` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`detected` integer,
	`override` integer,
	`imageShowsObject` integer,
	`profile` text,
	`representativeImageAssetId` text,
	`detectedShopUrl` text,
	`shopUrl` text,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`representativeImageAssetId`) REFERENCES `assets`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `physicalObjects_userId_idx` ON `physicalObjects` (`userId`);--> statement-breakpoint
CREATE INDEX `physicalObjects_representativeImageAssetId_idx` ON `physicalObjects` (`representativeImageAssetId`);