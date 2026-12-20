CREATE TABLE token_reservations (
  id TEXT PRIMARY KEY NOT NULL,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  periodStart TEXT NOT NULL,
  amount INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX token_reservations_user_idx ON token_reservations(userId, periodStart, expiresAt);
