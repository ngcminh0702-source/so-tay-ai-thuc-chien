CREATE TABLE IF NOT EXISTS queue_items (
  id TEXT PRIMARY KEY,
  telegram_message_id INTEGER NOT NULL,
  chat_id TEXT NOT NULL,
  media_group_id TEXT,
  text_content TEXT NOT NULL DEFAULT '',
  urls_json TEXT NOT NULL DEFAULT '[]',
  photo_file_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  note TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT
);

CREATE INDEX IF NOT EXISTS queue_items_status_created_at
  ON queue_items (status, created_at);
CREATE INDEX IF NOT EXISTS queue_items_media_group_id
  ON queue_items (media_group_id);
