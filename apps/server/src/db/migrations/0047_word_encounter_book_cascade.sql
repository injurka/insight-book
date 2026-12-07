CREATE TABLE `__new_word_encounters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`userId` integer NOT NULL,
	`wordId` integer NOT NULL,
	`bookId` integer,
	`sentence` text NOT NULL,
	`createdAt` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`wordId`) REFERENCES `user_dictionary`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`bookId`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_word_encounters` (`id`, `userId`, `wordId`, `bookId`, `sentence`, `createdAt`)
SELECT e.`id`, e.`userId`, e.`wordId`, e.`bookId`, e.`sentence`, e.`createdAt`
FROM `word_encounters` e
INNER JOIN `users` u ON u.`id` = e.`userId`
INNER JOIN `user_dictionary` w ON w.`id` = e.`wordId`
LEFT JOIN `books` b ON b.`id` = e.`bookId`
WHERE e.`bookId` IS NULL OR b.`id` IS NOT NULL;
--> statement-breakpoint
DROP TABLE `word_encounters`;
--> statement-breakpoint
ALTER TABLE `__new_word_encounters` RENAME TO `word_encounters`;
--> statement-breakpoint
CREATE UNIQUE INDEX `word_encounters_wordId_bookId_sentence_unique` ON `word_encounters` (`wordId`, `bookId`, `sentence`);
--> statement-breakpoint
CREATE UNIQUE INDEX `word_encounters_without_book_unique` ON `word_encounters` (`wordId`, `sentence`) WHERE `bookId` IS NULL;
--> statement-breakpoint
CREATE INDEX `word_encounters_book_user_idx` ON `word_encounters` (`bookId`, `userId`);
