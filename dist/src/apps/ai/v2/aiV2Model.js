"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createConversation = createConversation;
exports.findAllConversations = findAllConversations;
exports.findConversationById = findConversationById;
exports.findRecentTurnsForDisplay = findRecentTurnsForDisplay;
exports.findRecentTurnsForContext = findRecentTurnsForContext;
exports.createTurnAndTouchConversation = createTurnAndTouchConversation;
const db_1 = require("../../../../db");
/**
 * 新規会話の作成
 */
async function createConversation(title = '新しい会話') {
    const safeTitle = title.trim().slice(0, 100) || '新しい会話';
    const result = await db_1.pool.query(`INSERT INTO ai_v2_conversations (title)
     VALUES ($1)
     RETURNING id, title, created_at, updated_at`, [safeTitle]);
    return result.rows[0];
}
/**
 * 全会話一覧の取得（最新更新順）
 */
async function findAllConversations() {
    const result = await db_1.pool.query(`SELECT id, title, created_at, updated_at
     FROM ai_v2_conversations
     ORDER BY updated_at DESC, id DESC`);
    return result.rows;
}
/**
 * 会話IDによる1件取得（存在確認用）
 */
async function findConversationById(id) {
    const result = await db_1.pool.query(`SELECT id, title, created_at, updated_at
     FROM ai_v2_conversations
     WHERE id = $1`, [id]);
    return result.rows[0] ?? null;
}
/**
 * 画面表示用の往復履歴取得（直近20往復を取得後、時系列昇順に並べ替え）
 */
async function findRecentTurnsForDisplay(conversationId, limit = 20) {
    const result = await db_1.pool.query(`SELECT id, conversation_id, user_message, model_message, created_at
     FROM ai_v2_turns
     WHERE conversation_id = $1
     ORDER BY id DESC
     LIMIT $2`, [conversationId, limit]);
    return result.rows.reverse();
}
/**
 * Geminiコンテキスト用の往復履歴取得（直近5往復を取得後、時系列昇順に並べ替え）
 */
async function findRecentTurnsForContext(conversationId, limit = 5) {
    const result = await db_1.pool.query(`SELECT id, conversation_id, user_message, model_message, created_at
     FROM ai_v2_turns
     WHERE conversation_id = $1
     ORDER BY id DESC
     LIMIT $2`, [conversationId, limit]);
    return result.rows.reverse();
}
/**
 * 1往復の保存と親会話の updated_at（および初期タイトル）更新
 */
async function createTurnAndTouchConversation(conversationId, userMessage, modelMessage) {
    const client = await db_1.pool.connect();
    try {
        await client.query('BEGIN');
        const turnResult = await client.query(`INSERT INTO ai_v2_turns (conversation_id, user_message, model_message)
       VALUES ($1, $2, $3)
       RETURNING id, conversation_id, user_message, model_message, created_at`, [conversationId, userMessage, modelMessage]);
        const autoTitle = userMessage.replace(/\s+/g, ' ').trim().slice(0, 30) || '新しい会話';
        const convResult = await client.query(`UPDATE ai_v2_conversations
       SET updated_at = CURRENT_TIMESTAMP,
           title = CASE WHEN title = '新しい会話' THEN $2 ELSE title END
       WHERE id = $1
       RETURNING id, title, created_at, updated_at`, [conversationId, autoTitle]);
        await client.query('COMMIT');
        return {
            turn: turnResult.rows[0],
            conversation: convResult.rows[0],
        };
    }
    catch (err) {
        await client.query('ROLLBACK');
        throw err;
    }
    finally {
        client.release();
    }
}
