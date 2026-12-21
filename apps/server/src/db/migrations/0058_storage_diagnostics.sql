ALTER TABLE dump_logs ADD COLUMN heartbeat INTEGER;
--> statement-breakpoint
CREATE TABLE s3_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created INTEGER NOT NULL,
  target TEXT NOT NULL,
  operation TEXT NOT NULL,
  jobId TEXT,
  page INTEGER,
  bytes INTEGER,
  durationMs INTEGER NOT NULL,
  status INTEGER,
  attempts INTEGER,
  retryDelayMs INTEGER,
  error TEXT
);
--> statement-breakpoint
CREATE INDEX s3_events_created ON s3_events(created);
