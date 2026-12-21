ALTER TABLE manga_diagnostics RENAME TO import_diagnostics;
--> statement-breakpoint
ALTER TABLE import_diagnostics ADD COLUMN kind TEXT NOT NULL DEFAULT 'manga';
--> statement-breakpoint
ALTER TABLE import_diagnostics ADD COLUMN format TEXT;
--> statement-breakpoint
ALTER TABLE import_diagnostics ADD COLUMN writes INTEGER;
--> statement-breakpoint
ALTER TABLE import_diagnostics ADD COLUMN writeErrors INTEGER;
--> statement-breakpoint
ALTER TABLE import_diagnostics RENAME COLUMN archiveMs TO parseMs;
--> statement-breakpoint
DROP INDEX manga_diagnostics_updated;
--> statement-breakpoint
CREATE INDEX import_diagnostics_updated ON import_diagnostics(updated);
--> statement-breakpoint
CREATE INDEX import_diagnostics_kind_updated ON import_diagnostics(kind, updated);
