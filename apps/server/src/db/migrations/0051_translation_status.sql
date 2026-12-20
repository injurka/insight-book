ALTER TABLE llm_cache ADD COLUMN hasTranslation INTEGER;
--> statement-breakpoint
CREATE TRIGGER llm_cache_translation_changed
AFTER UPDATE OF analysis ON llm_cache
WHEN OLD.hasTranslation IS NOT NULL
BEGIN
  UPDATE llm_cache SET hasTranslation = NULL WHERE sentenceHash = NEW.sentenceHash;
END;
