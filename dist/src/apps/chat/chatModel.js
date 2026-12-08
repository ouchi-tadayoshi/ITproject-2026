"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createChatMessage = createChatMessage;
exports.getRecentChatMessages = getRecentChatMessages;
exports.tryJoinChatRoom = tryJoinChatRoom;
exports.heartbeatChatMember = heartbeatChatMember;
exports.leaveChatRoom = leaveChatRoom;
const db_1 = require("../../../db");
const MEMBER_TIMEOUT_SECONDS = 12; // 12秒以上応答がない切断済みセッションを掃除
/**
 * チャットメッセージを1件保存する
 */
async function createChatMessage(roomId, senderName, content) {
    const sql = `
    INSERT INTO chat_messages (room_id, sender_name, content)
    VALUES ($1, $2, $3)
    RETURNING id, room_id, sender_name, content, created_at
  `;
    const result = await db_1.pool.query(sql, [roomId, senderName, content]);
    return result.rows[0];
}
/**
 * 指定ルームの最新20件のメッセージを古い順（表示順）で取得する
 */
async function getRecentChatMessages(roomId = 'default', limit = 20) {
    const sql = `
    SELECT id, room_id, sender_name, content, created_at
    FROM (
      SELECT id, room_id, sender_name, content, created_at
      FROM chat_messages
      WHERE room_id = $1
      ORDER BY id DESC
      LIMIT $2
    ) AS recent
    ORDER BY id ASC
  `;
    const result = await db_1.pool.query(sql, [roomId, limit]);
    return result.rows;
}
/**
 * 複数インスタンス共通の定員チェック＆入室登録
 * 同じ clientId（同一タブのリロード）の古いレコードは先に削除して重複カウントを防ぐ
 */
async function tryJoinChatRoom(roomId, socketId, clientId, maxMembers = 5) {
    const client = await db_1.pool.connect();
    try {
        await client.query('BEGIN');
        // ルーム単位のアドバイザリロック
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [roomId]);
        // タイムアウトした古いレコード、および同じタブ（clientId）の前回接続レコードを削除
        await client.query(`DELETE FROM chat_room_members
       WHERE room_id = $1
         AND (
           last_seen_at < NOW() - ($2 * INTERVAL '1 second')
           OR socket_id LIKE $3
         )`, [roomId, MEMBER_TIMEOUT_SECONDS, `${clientId}:%`]);
        const countRes = await client.query('SELECT COUNT(*) AS count FROM chat_room_members WHERE room_id = $1', [roomId]);
        const currentCount = Number(countRes.rows[0].count);
        if (currentCount >= maxMembers) {
            await client.query('COMMIT');
            return { joined: false, count: currentCount };
        }
        const memberKey = `${clientId}:${socketId}`;
        await client.query(`INSERT INTO chat_room_members (socket_id, room_id, last_seen_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (socket_id) DO UPDATE SET last_seen_at = NOW()`, [memberKey, roomId]);
        await client.query('COMMIT');
        return { joined: true, count: currentCount + 1 };
    }
    catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
    finally {
        client.release();
    }
}
/**
 * 在室中メンバーの生存時刻を更新し、現在の有効人数を返す
 */
async function heartbeatChatMember(roomId, socketId, clientId) {
    const memberKey = `${clientId}:${socketId}`;
    await db_1.pool.query('UPDATE chat_room_members SET last_seen_at = NOW() WHERE socket_id = $1 AND room_id = $2', [memberKey, roomId]);
    const countRes = await db_1.pool.query(`SELECT COUNT(*) AS count FROM chat_room_members
     WHERE room_id = $1 AND last_seen_at >= NOW() - ($2 * INTERVAL '1 second')`, [roomId, MEMBER_TIMEOUT_SECONDS]);
    return Number(countRes.rows[0].count);
}
/**
 * 切断時にメンバーを削除し、最新の有効人数を返す
 */
async function leaveChatRoom(roomId, socketId, clientId) {
    const memberKey = `${clientId}:${socketId}`;
    await db_1.pool.query('DELETE FROM chat_room_members WHERE socket_id = $1 AND room_id = $2', [memberKey, roomId]);
    const countRes = await db_1.pool.query(`SELECT COUNT(*) AS count FROM chat_room_members
     WHERE room_id = $1 AND last_seen_at >= NOW() - ($2 * INTERVAL '1 second')`, [roomId, MEMBER_TIMEOUT_SECONDS]);
    return Number(countRes.rows[0].count);
}
