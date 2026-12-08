import { Server, Socket } from 'socket.io';
import { pool } from '../../../db';
import {
  ChatMessage,
  createChatMessage,
  getRecentChatMessages,
  heartbeatChatMember,
  leaveChatRoom,
  tryJoinChatRoom,
} from './chatModel';

const DEFAULT_ROOM_ID = 'default';
const MAX_ROOM_MEMBERS = 5;
const MAX_NAME_LENGTH = 20;
const MAX_CONTENT_LENGTH = 500;
const HEARTBEAT_INTERVAL_MS = 3_000; // 3秒ごとに人数同期＆生存更新
const SYNC_CHANNEL = 'chat_sync_channel';

interface SendMessagePayload {
  senderName?: unknown;
  content?: unknown;
}

interface SyncEventPayload {
  type: 'message' | 'room_info';
  roomId: string;
  message?: ChatMessage;
  count?: number;
  max?: number;
}

/**
 * PostgreSQL の NOTIFY を使って全サーバーインスタンスへイベントを通知する
 */
async function publishSyncEvent(payload: SyncEventPayload): Promise<void> {
  const json = JSON.stringify(payload);
  await pool.query('SELECT pg_notify($1, $2)', [SYNC_CHANNEL, json]);
}

/**
 * PostgreSQL の LISTEN 専用クライアントを起動し、他インスタンスからの通知をローカルの io へ流す
 */
async function startPostgresSyncListener(io: Server): Promise<void> {
  try {
    const listenClient = await pool.connect();
    await listenClient.query(`LISTEN ${SYNC_CHANNEL}`);

    listenClient.on('notification', (msg) => {
      if (msg.channel !== SYNC_CHANNEL || !msg.payload) return;
      try {
        const event = JSON.parse(msg.payload) as SyncEventPayload;
        if (event.type === 'message' && event.message) {
          io.to(event.roomId).emit('chat:message', event.message);
        } else if (event.type === 'room_info') {
          io.to(event.roomId).emit('chat:room_info', {
            roomId: event.roomId,
            count: event.count ?? 0,
            max: event.max ?? MAX_ROOM_MEMBERS,
          });
        }
      } catch (err) {
        console.error('[Socket.IO] 同期ペイロード解析エラー:', err);
      }
    });

    listenClient.on('error', (err) => {
      console.error('[Socket.IO] PostgreSQL LISTEN クライアントエラー:', err);
    });

    console.log('[Socket.IO] PostgreSQL 複数インスタンス同期を開始しました');
  } catch (error) {
    console.error('[Socket.IO] PostgreSQL LISTEN 初期化失敗:', error);
  }
}

export function registerChatSocket(io: Server): void {
  void startPostgresSyncListener(io);

  io.on('connection', async (socket: Socket) => {
    console.log(`[Socket.IO] 接続しました: id=${socket.id}`);

    // 1. DB 共有定員チェック（5人上限）
    let joinResult: { joined: boolean; count: number };
    try {
      joinResult = await tryJoinChatRoom(DEFAULT_ROOM_ID, socket.id, MAX_ROOM_MEMBERS);
    } catch (error) {
      console.error('[Socket.IO] 入室定員チェックエラー:', error);
      socket.emit('chat:error', { message: 'サーバーエラーにより入室できませんでした。' });
      socket.disconnect(true);
      return;
    }

    if (!joinResult.joined) {
      console.log(
        `[Socket.IO] 満員のため入室拒否: id=${socket.id} (${joinResult.count}/${MAX_ROOM_MEMBERS})`
      );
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
    await socket.join(DEFAULT_ROOM_ID);
    console.log(
      `[Socket.IO] 入室完了: id=${socket.id} (${joinResult.count}/${MAX_ROOM_MEMBERS})`
    );

    // 3. 入室した本人に最新人数と最新20件の履歴を即座に送信
    socket.emit('chat:room_info', {
      roomId: DEFAULT_ROOM_ID,
      count: joinResult.count,
      max: MAX_ROOM_MEMBERS,
    });

    try {
      const history = await getRecentChatMessages(DEFAULT_ROOM_ID, 20);
      socket.emit('chat:history', history);
    } catch (error) {
      console.error('[Socket.IO] 履歴取得エラー:', error);
      socket.emit('chat:error', { message: '履歴の読み込みに失敗しました。' });
    }

    // 4. 同じインスタンスおよび他インスタンスの参加者へ最新人数を通知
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

    // 5. 定期ハートビート（在室維持＆人数同期）
    const heartbeatTimer = setInterval(async () => {
      if (!isJoined) return;
      try {
        const count = await heartbeatChatMember(DEFAULT_ROOM_ID, socket.id);
        socket.emit('chat:room_info', {
          roomId: DEFAULT_ROOM_ID,
          count,
          max: MAX_ROOM_MEMBERS,
        });
      } catch (err) {
        console.error('[Socket.IO] ハートビート更新エラー:', err);
      }
    }, HEARTBEAT_INTERVAL_MS);

    // 6. メッセージ送信
    socket.on('chat:send', async (payload: SendMessagePayload) => {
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

        const savedMessage = await createChatMessage(DEFAULT_ROOM_ID, rawName, rawContent);

        await publishSyncEvent({
          type: 'message',
          roomId: DEFAULT_ROOM_ID,
          message: savedMessage,
        });
      } catch (error) {
        console.error('[Socket.IO] メッセージ送信処理エラー:', error);
        socket.emit('chat:error', { message: 'メッセージの送信に失敗しました。' });
      }
    });

    // 7. 切断時の席解放
    socket.on('disconnect', async (reason) => {
      isJoined = false;
      clearInterval(heartbeatTimer);
      try {
        const remainingCount = await leaveChatRoom(DEFAULT_ROOM_ID, socket.id);
        console.log(
          `[Socket.IO] 切断しました: id=${socket.id}, reason=${reason} (${remainingCount}/${MAX_ROOM_MEMBERS})`
        );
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
      } catch (error) {
        console.error('[Socket.IO] 切断時の席解放エラー:', error);
      }
    });
  });
}