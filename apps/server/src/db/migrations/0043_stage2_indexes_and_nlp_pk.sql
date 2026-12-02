CREATE TABLE `__new_nlp_cache` (
	`bookId` integer NOT NULL,
	`pageNum` integer NOT NULL,
	`data` blob NOT NULL,
	PRIMARY KEY(`bookId`, `pageNum`),
	FOREIGN KEY (`bookId`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_nlp_cache` (`bookId`, `pageNum`, `data`)
SELECT n.`bookId`, n.`pageNum`, n.`data`
FROM `nlp_cache` n
INNER JOIN (
	SELECT `bookId`, `pageNum`, MAX(rowid) AS max_rowid
	FROM `nlp_cache`
	WHERE `bookId` IN (SELECT `id` FROM `books`)
	GROUP BY `bookId`, `pageNum`
) latest
	ON n.rowid = latest.max_rowid;
--> statement-breakpoint
DROP TABLE `nlp_cache`;
--> statement-breakpoint
ALTER TABLE `__new_nlp_cache` RENAME TO `nlp_cache`;
--> statement-breakpoint
DELETE FROM `user_quiz_progress`
WHERE `id` NOT IN (
	SELECT `id` FROM (
		SELECT
			`id`,
			ROW_NUMBER() OVER (
				PARTITION BY `userId`, `language`, `levelValue`
				ORDER BY `bestScore` DESC, `stars` DESC, `unlocked` DESC, `id` DESC
			) AS rn
		FROM `user_quiz_progress`
	)
	WHERE rn = 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `user_quiz_progress_user_lang_level_unique` ON `user_quiz_progress` (`userId`,`language`,`levelValue`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `email_confirmations_email_created_idx` ON `email_confirmations` (`email`,`createdAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `llm_logs_user_created_idx` ON `llm_logs` (`userId`,`createdAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `llm_logs_created_idx` ON `llm_logs` (`createdAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `books_user_id_idx` ON `books` (`userId`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `books_public_created_idx` ON `books` (`isPublic`,`createdAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reading_progress_user_updated_idx` ON `reading_progress` (`userId`,`updatedAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `book_llm_cache_sentence_hash_idx` ON `book_llm_cache` (`sentenceHash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dict_decks_user_target_lang_idx` ON `dict_decks` (`userId`,`targetLanguage`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `user_dictionary_user_due_idx` ON `user_dictionary` (`userId`,`due`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `user_dictionary_user_state_idx` ON `user_dictionary` (`userId`,`state`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `word_to_deck_deck_id_idx` ON `word_to_deck` (`deckId`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `highlights_user_book_idx` ON `highlights` (`userId`,`bookId`);
--> statement-breakpoint
DROP TABLE IF EXISTS `pregenerated_questions`;
