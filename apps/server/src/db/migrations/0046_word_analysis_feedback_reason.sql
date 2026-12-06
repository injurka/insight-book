ALTER TABLE `word_analysis_feedback` ADD COLUMN `reason` text
	CONSTRAINT `word_analysis_feedback_reason_check`
	CHECK (`reason` IS NULL OR (`vote` = 'down' AND `reason` IN ('meaning', 'pronunciation', 'explanation')));
