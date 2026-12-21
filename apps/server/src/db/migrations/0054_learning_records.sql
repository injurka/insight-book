CREATE TABLE learning_records (
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plugin TEXT NOT NULL,
  targetLanguage TEXT NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (userId, plugin, targetLanguage)
);
