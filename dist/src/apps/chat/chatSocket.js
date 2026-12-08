"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerChatSocket = registerChatSocket;
const db_1 = require("../../../db");
const chatModel_1 = require("./chatModel");
const DEFAULT_ROOM_ID = 'default';
const MAX_ROOM_MEMBERS = 5;
const MAX_NAME_LENGTH = 20;
const MAX_CONTENT_LENGTH = 500;
const HEARTBEAT_INTERVAL_MS = 3_000;
const SYNC_CHANNEL = 'chat_sync_channel';
const deliveredMessageIds = new Set();
function emitMessageOnce(io, roomId, message) {
    if (deliveredMessageIds.has(message.id)) {
        return;
    }
    deliveredMessageIds.add(message.id);
    if (deliveredMessageIds.size > 500) {
        const oldest = deliveredMessageIds.values().next().value;
        if (oldest !== undefined) {
            deliveredMessageIds.delete(oldest);
        }
    }
    io.to(roomId).emit('chat:message', message);
}
async function publishSyncEvent(payload) {
    try {
        const json = JSON.stringify(payload);
        await db_1.pool.query('SELECT pg_notify($1, $2)', [SYNC_CHANNEL, json]);
    }
    catch (err) {
        console.error('[Socket.IO] pg_notify エラー（継続します）:', err);
    }
}
async function startPostgresSyncListener(io) {
    try {
        const listenClient = await db_1.pool.connect();
        await listenClient.query(`LISTEN ${SYNC_CHANNEL}`);
        listenClient.on('notification', (msg) => {
            if (msg.channel !== SYNC_CHANNEL || !msg.payload)
                return;
            try {
                const event = JSON.parse(msg.payload);
                if (event.type === 'message' && event.message) {
                    emitMessageOnce(io, event.roomId, event.message);
                }
                else if (event.type === 'room_info') {
                    io.to(event.roomId).emit('chat:room_info', {
                        roomId: event.roomId,
                        count: event.count ?? 0,
                        max: event.max ?? MAX_ROOM_MEMBERS,
                    });
                }
            }
            catch (err) {
                console.error('[Socket.IO] 同期ペイロード解析エラー:', err);
            }
        });
        listenClient.on('error', (err) => {
            console.error('[Socket.IO] PostgreSQL LISTEN クライアントエラー:', err);
        });
    }
    catch (error) {
        console.error('[Socket.IO] PostgreSQL LISTEN 初期化失敗:', error);
    }
}
function registerChatSocket(io) {
    void startPostgresSyncListener(io);
    io.on('connection', async (socket) => {
        const rawClientId = socket.handshake.auth?.clientId;
        const clientId = typeof rawClientId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(rawClientId)
            ? rawClientId
            : socket.id;
        console.log(`[Socket.IO] 接続しました: id=${socket.id}, clientId=${clientId}`);
        // 1. DB 共有定員チェック（同一タブのリロードは上書き）
        let joinResult;
        try {
            joinResult = await (0, chatModel_1.tryJoinChatRoom)(DEFAULT_ROOM_ID, socket.id, clientId, MAX_ROOM_MEMBERS);
        }
        catch (error) {
            console.error('[Socket.IO] 入室定員チェックエラー:', error);
            socket.emit('chat:error', { message: 'サーバーエラーにより入室できませんでした。' });
            socket.disconnect(true);
            return;
        }
        if (!joinResult.joined) {
            socket.emit('chat:full', {
                message: `現在満員（${MAX_ROOM_MEMBERS}人）のため入室できません。誰かが退出したあと再読み込みしてください。`,
                count: joinResult.count,
                max: MAX_ROOM_MEMBERS,
            });
            socket.disconnect(true);
            return;
        }
        // 2. ルームへ参加
        let isJoined = true;
        let lastKnownMessageId = 0;
        await socket.join(DEFAULT_ROOM_ID);
        // 3. 入室した本人に最新人数と最新20件の履歴を即座に送信
        socket.emit('chat:room_info', {
            roomId: DEFAULT_ROOM_ID,
            count: joinResult.count,
            max: MAX_ROOM_MEMBERS,
        });
        try {
            const history = await (0, chatModel_1.getRecentChatMessages)(DEFAULT_ROOM_ID, 20);
            history.forEach((m) => {
                deliveredMessageIds.add(m.id);
                if (m.id > lastKnownMessageId)
                    lastKnownMessageId = m.id;
            });
            socket.emit('chat:history', history);
        }
        catch (error) {
            console.error('[Socket.IO] 履歴取得エラー:', error);
            socket.emit('chat:error', { message: '履歴の読み込みに失敗しました。' });
        }
        // 4. 全参加者へ最新人数を通知
        io.to(DEFAULT_ROOM_ID).emit('chat:room_info', {
            roomId: DEFAULT_ROOM_ID,
            count: joinResult.count,
            max: MAX_ROOM_MEMBERS,
        });
        await publishSyncEvent({
            type: 'room_info',
            roomId: DEFAULT_ROOM_ID,
            count: joinResult.count,
            max: MAX_ROOM_MEMBERS,
        });
        // 5. 定期ハートビート
        const heartbeatTimer = setInterval(async () => {
            if (!isJoined)
                return;
            try {
                const count = await (0, chatModel_1.heartbeatChatMember)(DEFAULT_ROOM_ID, socket.id, clientId);
                socket.emit('chat:room_info', {
                    roomId: DEFAULT_ROOM_ID,
                    count,
                    max: MAX_ROOM_MEMBERS,
                });
                const latest = await (0, chatModel_1.getRecentChatMessages)(DEFAULT_ROOM_ID, 5);
                for (const msg of latest) {
                    if (msg.id > lastKnownMessageId) {
                        lastKnownMessageId = msg.id;
                        emitMessageOnce(io, DEFAULT_ROOM_ID, msg);
                    }
                }
            }
            catch (err) {
                console.error('[Socket.IO] ハートビート同期エラー:', err);
            }
        }, HEARTBEAT_INTERVAL_MS);
        // 6. メッセージ送信
        socket.on('chat:send', async (payload) => {
            try {
                if (!isJoined) {
                    socket.emit('chat:error', { message: 'ルームに入室していないため送信できません。' });
                    return;
                }
                const rawName = typeof payload?.senderName === 'string' ? payload.senderName.trim() : '';
                const rawContent = typeof payload?.content === 'string' ? payload.content.trim() : '';
                if (!rawName) {
                    socket.emit('chat:error', { message: '表示名を入力してください。' });
                    return;
                }
                if (rawName.length > MAX_NAME_LENGTH) {
                    socket.emit('chat:error', {
                        message: `表示名は${MAX_NAME_LENGTH}文字以内で入力してください。`,
                    });
                    return;
                }
                if (!rawContent) {
                    socket.emit('chat:error', { message: 'メッセージを入力してください。' });
                    return;
                }
                if (rawContent.length > MAX_CONTENT_LENGTH) {
                    socket.emit('chat:error', {
                        message: `メッセージは${MAX_CONTENT_LENGTH}文字以内で入力してください。`,
                    });
                    return;
                }
                const savedMessage = await (0, chatModel_1.createChatMessage)(DEFAULT_ROOM_ID, rawName, rawContent);
                if (savedMessage.id > lastKnownMessageId) {
                    lastKnownMessageId = savedMessage.id;
                }
                emitMessageOnce(io, DEFAULT_ROOM_ID, savedMessage);
                await publishSyncEvent({
                    type: 'message',
                    roomId: DEFAULT_ROOM_ID,
                    message: savedMessage,
                });
            }
            catch (error) {
                console.error('[Socket.IO] メッセージ送信処理エラー:', error);
                socket.emit('chat:error', { message: 'メッセージの送信に失敗しました。' });
            }
        });
        // 7. 切断時の席解放
        socket.on('disconnect', async (reason) => {
            isJoined = false;
            clearInterval(heartbeatTimer);
            try {
                const remainingCount = await (0, chatModel_1.leaveChatRoom)(DEFAULT_ROOM_ID, socket.id, clientId);
                console.log(`[Socket.IO] 切断しました: id=${socket.id}, reason=${reason} (${remainingCount}/${MAX_ROOM_MEMBERS})`);
                io.to(DEFAULT_ROOM_ID).emit('chat:room_info', {
                    roomId: DEFAULT_ROOM_ID,
                    count: remainingCount,
                    max: MAX_ROOM_MEMBERS,
                });
                await publishSyncEvent({
                    type: 'room_info',
                    roomId: DEFAULT_ROOM_ID,
                    count: remainingCount,
                    max: MAX_ROOM_MEMBERS,
                });
            }
            catch (error) {
                console.error('[Socket.IO] 切断時の席解放エラー:', error);
            }
        });
    });
}
