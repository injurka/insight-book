ALTER TABLE token_usage ADD COLUMN provider TEXT NOT NULL DEFAULT 'unknown';
--> statement-breakpoint
CREATE UNIQUE INDEX token_usage_userId_date_action_model_provider_unique ON token_usage(userId,date,action,model,provider);
--> statement-breakpoint
DROP INDEX token_usage_userId_date_action_model_unique;
--> statement-breakpoint
ALTER TABLE token_usage ADD COLUMN calls INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX token_usage_date_idx ON token_usage(date);
--> statement-breakpoint
CREATE TABLE ai_metrics (
  date TEXT NOT NULL, provider TEXT NOT NULL, kind TEXT NOT NULL, model TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0, hits INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0,
  last_ok TEXT, last_error TEXT,
  PRIMARY KEY(date, provider, kind, model)
);
--> statement-breakpoint
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL, actor TEXT NOT NULL,
  entity TEXT NOT NULL, target TEXT NOT NULL, action TEXT NOT NULL, changes TEXT NOT NULL, reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
--> statement-breakpoint
CREATE INDEX admin_audit_target_idx ON admin_audit(entity,target,id);
