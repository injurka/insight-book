CREATE TABLE highlight_creations (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  highlight_id INTEGER REFERENCES highlights(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, key)
);
--> statement-breakpoint
CREATE INDEX highlight_creations_highlight_idx ON highlight_creations (highlight_id);
--> statement-breakpoint
INSERT INTO highlight_creations (user_id, key, highlight_id)
SELECT receipt.user_id, receipt.key, h.id
FROM idempotency_keys AS receipt
LEFT JOIN highlights AS h
  ON h.userId = receipt.user_id
 AND h.id = CASE WHEN json_valid(receipt.response_json) THEN json_extract(receipt.response_json, '$.id') END
WHERE receipt.method = 'POST' AND receipt.path = '/api/highlights';
