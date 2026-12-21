CREATE TABLE manga_diagnostics (
  id TEXT PRIMARY KEY NOT NULL,
  storage TEXT NOT NULL,
  stage TEXT NOT NULL,
  error TEXT,
  errorStage TEXT,
  started INTEGER,
  updated INTEGER NOT NULL,
  size INTEGER,
  received INTEGER,
  attempt INTEGER,
  saved INTEGER,
  total INTEGER,
  uploaded INTEGER,
  queuedAt INTEGER,
  workerStarted INTEGER,
  archiveMs INTEGER,
  coverMs INTEGER,
  pagesMs INTEGER,
  writeMaxMs INTEGER,
  slowPage INTEGER,
  writeMeanMs INTEGER,
  decodeMaxMs INTEGER,
  dbMs INTEGER,
  bookId INTEGER
);
--> statement-breakpoint
CREATE INDEX manga_diagnostics_updated ON manga_diagnostics(updated);
