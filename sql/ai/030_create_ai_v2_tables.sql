-- sql/ai/030_create_ai_v2_tables.sql
-- AI質問アプリ V2 専用テーブル定義（PostgreSQL想定）

CREATE TABLE IF NOT EXISTS ai_v2_conversations (
  id SERIAL PRIMARY KEY,
  title VARCHAR(100) NOT NULL DEFAULT '新しい会話',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ai_v2_turns (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES ai_v2_conversations(id) ON DELETE CASCADE,
  user_message TEXT NOT NULL,
  model_message TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_ai_v2_turns_conversation_id_id
  ON ai_v2_turns (conversation_id, id);