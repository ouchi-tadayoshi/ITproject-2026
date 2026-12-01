import { pool } from '../../../../db';

export interface Conversation {
  id: number;
  title: string;
  created_at: Date;
  updated_at: Date;
}

export interface Turn {
  id: number;
  conversation_id: number;
  user_message: string;
  model_message: string;
  created_at: Date;
}

/**
 * 新規会話の作成
 */
export async function createConversation(title = '新しい会話'): Promise<Conversation> {
  const safeTitle = title.trim().slice(0, 100) || '新しい会話';
  const result = await pool.query<Conversation>(
    `INSERT INTO ai_v2_conversations (title)
     VALUES ($1)
     RETURNING id, title, created_at, updated_at`,
    [safeTitle]
  );
  return result.rows[0];
}

/**
 * 全会話一覧の取得（最新更新順）
 */
export async function findAllConversations(): Promise<Conversation[]> {
  const result = await pool.query<Conversation>(
    `SELECT id, title, created_at, updated_at
     FROM ai_v2_conversations
     ORDER BY updated_at DESC, id DESC`
  );
  return result.rows;
}

/**
 * 会話IDによる1件取得（存在確認用）
 */
export async function findConversationById(id: number): Promise<Conversation | null> {
  const result = await pool.query<Conversation>(
    `SELECT id, title, created_at, updated_at
     FROM ai_v2_conversations
     WHERE id = $1`,
    [id]
  );
  return result.rows[0] ?? null;
}

/**
 * 画面表示用の往復履歴取得（直近20往復を取得後、時系列昇順に並べ替え）
 */
export async function findRecentTurnsForDisplay(
  conversationId: number,
  limit = 20
): Promise<Turn[]> {
  const result = await pool.query<Turn>(
    `SELECT id, conversation_id, user_message, model_message, created_at
     FROM ai_v2_turns
     WHERE conversation_id = $1
     ORDER BY id DESC
     LIMIT $2`,
    [conversationId, limit]
  );
  return result.rows.reverse();
}

/**
 * Geminiコンテキスト用の往復履歴取得（直近5往復を取得後、時系列昇順に並べ替え）
 */
export async function findRecentTurnsForContext(
  conversationId: number,
  limit = 5
): Promise<Turn[]> {
  const result = await pool.query<Turn>(
    `SELECT id, conversation_id, user_message, model_message, created_at
     FROM ai_v2_turns
     WHERE conversation_id = $1
     ORDER BY id DESC
     LIMIT $2`,
    [conversationId, limit]
  );
  return result.rows.reverse();
}

/**
 * 1往復の保存と親会話の updated_at（および初期タイトル）更新
 */
export async function createTurnAndTouchConversation(
  conversationId: number,
  userMessage: string,
  modelMessage: string
): Promise<{ turn: Turn; conversation: Conversation }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const turnResult = await client.query<Turn>(
      `INSERT INTO ai_v2_turns (conversation_id, user_message, model_message)
       VALUES ($1, $2, $3)
       RETURNING id, conversation_id, user_message, model_message, created_at`,
      [conversationId, userMessage, modelMessage]
    );

    const autoTitle = userMessage.replace(/\s+/g, ' ').trim().slice(0, 30) || '新しい会話';

    const convResult = await client.query<Conversation>(
      `UPDATE ai_v2_conversations
       SET updated_at = CURRENT_TIMESTAMP,
           title = CASE WHEN title = '新しい会話' THEN $2 ELSE title END
       WHERE id = $1
       RETURNING id, title, created_at, updated_at`,
      [conversationId, autoTitle]
    );

    await client.query('COMMIT');
    return {
      turn: turnResult.rows[0],
      conversation: convResult.rows[0],
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}