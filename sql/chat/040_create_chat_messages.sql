CREATE TABLE IF NOT EXISTS chat_room_members (
  socket_id VARCHAR(100) PRIMARY KEY,
  room_id VARCHAR(100) NOT NULL DEFAULT 'default',
  last_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_room_members_room_id
  ON chat_room_members (room_id, last_seen_at);