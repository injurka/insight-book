CREATE TABLE `word_analysis_feedback_versions` (
	`cache_key` text NOT NULL,
	`revision` text NOT NULL,
	`word` text NOT NULL,
	`language` text NOT NULL,
	`target_language` text NOT NULL,
	`analysis` blob NOT NULL,
	PRIMARY KEY(`cache_key`, `revision`)
);
--> statement-breakpoint
CREATE TABLE `word_analysis_feedback` (
	`cache_key` text NOT NULL,
	`revision` text NOT NULL,
	`user_id` integer NOT NULL,
	`vote` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`cache_key`, `revision`, `user_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade,
	CONSTRAINT `word_analysis_feedback_version_fk` FOREIGN KEY (`cache_key`, `revision`)
		REFERENCES `word_analysis_feedback_versions`(`cache_key`, `revision`) ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `word_analysis_feedback_user_idx` ON `word_analysis_feedback` (`user_id`);
