import { Router, Request, Response } from 'express';
import { Server, Socket } from 'socket.io';
import { ChatV2RoomService } from './chatV2RoomService';
import { ChatV2SeatService } from './chatV2SeatService';
import { ChatV2MessageService } from './chatV2MessageService';

const chatV2Router = Router();
const roomService = new ChatV2RoomService();
const seatService = new ChatV2SeatService();
const messageService = new ChatV2MessageService();

let ioInstance: Server | null = null;
let expiryMonitorTimer: NodeJS.Timeout | null = null;

function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function broadcastRoomClosed(roomId: number, reason: 'EXPIRED' | 'FORCE_CLOSED'): void {
  if (!ioInstance) {
    return;
  }
  const message =
    reason === 'FORCE_CLOSED'
      ? 'このルームは管理者によって終了されました。'
      : '維持時間が終了したため、このルームは終了しました。';

  ioInstance.to(`v2:room:${roomId}`).emit('v2:room_closed', {
    roomId,
    reason,
    message,
  });
}

// V2 ルーム一覧・作成画面
chatV2Router.get('/', (_req: Request, res: Response): void => {
  res.render('chat_v2/index');
});

// V2 チャットルーム画面
chatV2Router.get('/rooms/:roomId', (req: Request, res: Response): void => {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId) || roomId <= 0) {
    res.redirect('/chat/v2/');
    return;
  }
  res.render('chat_v2/room', { roomId });
});

// V2 開催中ルーム一覧取得API
chatV2Router.get('/api/rooms', async (_req: Request, res: Response): Promise<void> => {
  try {
    const rooms = await roomService.getOpenRooms();
    res.json({ rooms });
  } catch {
    console.error('[chat_v2] ルーム一覧取得エラー');
    res.status(500).json({ error: 'ルーム一覧の取得に失敗しました。' });
  }
});

// V2 新規ルーム作成API（パスワードはログに出力しない）
chatV2Router.post('/api/rooms', async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, password, durationMinutes } = req.body ?? {};
    const room = await roomService.createRoom({ name, password, durationMinutes });
    res.status(201).json({ room });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN_ERROR';

    if (code === 'VALIDATION_ROOM_NAME') {
      res.status(400).json({ error: 'ルーム名は1〜30文字（空白のみ不可）で入力してください。' });
      return;
    }
    if (code === 'VALIDATION_PASSWORD') {
      res.status(400).json({ error: 'パスワードは空白なしの4〜32文字で入力してください。' });
      return;
    }
    if (code === 'VALIDATION_DURATION') {
      res.status(400).json({ error: '維持時間は1〜60の整数（分）で入力してください。' });
      return;
    }
    if (code === 'ROOM_LIMIT_EXCEEDED') {
      res.status(409).json({ error: '開催中ルームが上限（5部屋）に達しているため作成できません。' });
      return;
    }
    if (code === 'DUPLICATE_ROOM_NAME') {
      res.status(409).json({ error: '同じ名前の開催中ルームが既に存在します。' });
      return;
    }

    console.error('[chat_v2] ルーム作成エラー');
    res.status(500).json({ error: 'ルームの作成に失敗しました。' });
  }
});

// V2 ルーム入室API
chatV2Router.post('/api/rooms/:roomId/join', async (req: Request, res: Response): Promise<void> => {
  try {
    const roomId = Number(req.params.roomId);
    const { password, displayName, existingSeatToken } = req.body ?? {};
    const clientIp = extractClientIp(req);

    const session = await seatService.joinRoom({
      roomId,
      password,
      displayName,
      existingSeatToken,
      clientIp,
    });

    res.json({ session });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN_ERROR';

    if (code === 'INVALID_ROOM_ID' || code === 'ROOM_NOT_FOUND') {
      res.status(404).json({ code, error: '指定されたルームが見つかりません。' });
      return;
    }
    if (code === 'ROOM_CLOSED') {
      res.status(410).json({ code, error: 'このルームは既に終了しています。' });
      return;
    }
    if (code === 'PASSWORD_REQUIRED' || code === 'INVALID_PASSWORD') {
      res.status(401).json({ code, error: 'パスワードが未入力、または一致しません。' });
      return;
    }
    if (code === 'AUTH_LOCKED') {
      res.status(429).json({ code, error: 'パスワードを連続して間違えたため、1分間ロックされています。' });
      return;
    }
    if (code === 'ROOM_FULL') {
      res.status(409).json({ code, error: '満席（5名）のため入室できません。' });
      return;
    }
    if (code === 'VALIDATION_DISPLAY_NAME') {
      res.status(400).json({ code, error: '表示名は15文字以内で入力してください。' });
      return;
    }

    console.error('[chat_v2] ルーム入室エラー');
    res.status(500).json({ code: 'SERVER_ERROR', error: '入室処理中にエラーが発生しました。' });
  }
});

// V2 ルーム明示退出API
chatV2Router.post('/api/rooms/:roomId/leave', async (req: Request, res: Response): Promise<void> => {
  try {
    const roomId = Number(req.params.roomId);
    const { seatToken } = req.body ?? {};
    const released = await seatService.leaveRoom(roomId, seatToken);
    res.json({ released });
  } catch {
    console.error('[chat_v2] ルーム退出エラー');
    res.status(500).json({ error: '退出処理中にエラーが発生しました。' });
  }
});

// V2 講師・検証用ルーム強制終了API
chatV2Router.post('/api/admin/rooms/:roomId/close', async (req: Request, res: Response): Promise<void> => {
  try {
    const roomId = Number(req.params.roomId);
    const closed = await roomService.forceCloseRoom(roomId);
    if (!closed) {
      res.status(404).json({ error: '対象の開催中ルームが見つかりません。' });
      return;
    }

    broadcastRoomClosed(roomId, 'FORCE_CLOSED');
    res.json({ status: 'closed', roomId });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'UNKNOWN_ERROR';
    if (code === 'INVALID_ROOM_ID') {
      res.status(400).json({ error: '不正なルームIDです。' });
      return;
    }
    console.error('[chat_v2] ルーム強制終了エラー');
    res.status(500).json({ error: 'ルームの終了処理に失敗しました。' });
  }
});

/**
 * V2用 Socket.IO イベント登録（V1とは v2: プレフィックスで分離）
 */
export function registerChatV2Socket(io: Server): void {
  ioInstance = io;

  // 常駐Nodeプロセス向けの期限切れ監視（unrefでプロセス終了を妨げない）
  if (!expiryMonitorTimer && !process.env.VERCEL) {
    expiryMonitorTimer = setInterval(async () => {
      try {
        const expiredIds = await roomService.closeExpiredRoomsAndGetIds();
        for (const expiredId of expiredIds) {
          broadcastRoomClosed(expiredId, 'EXPIRED');
        }
      } catch {
        // 次回監視サイクルで再試行
      }
    }, 5000);
    expiryMonitorTimer.unref();
  }

  io.on('connection', (socket: Socket) => {
    // 1. チャンネル参加と最新20件履歴取得
    socket.on('v2:join_channel', async (payload: { roomId?: unknown; seatToken?: unknown }) => {
      try {
        const roomId = Number(payload?.roomId);
        const seatToken = payload?.seatToken;

        const expiredIds = await roomService.closeExpiredRoomsAndGetIds();
        for (const expiredId of expiredIds) {
          broadcastRoomClosed(expiredId, 'EXPIRED');
        }

        const { messages } = await messageService.getRecentMessages(roomId, seatToken);

        for (const joinedRoom of socket.rooms) {
          if (joinedRoom.startsWith('v2:room:') && joinedRoom !== `v2:room:${roomId}`) {
            socket.leave(joinedRoom);
          }
        }
        await socket.join(`v2:room:${roomId}`);

        socket.emit('v2:history', {
          roomId,
          messages,
        });
      } catch (error) {
        const code = error instanceof Error ? error.message : 'JOIN_FAILED';
        if (code === 'UNAUTHORIZED_SEAT') {
          socket.emit('v2:room_closed', {
            roomId: Number(payload?.roomId),
            reason: 'EXPIRED',
            message: 'このルームは終了したか、入室資格が無効になっています。',
          });
          return;
        }
        socket.emit('v2:error', {
          code,
          message: '履歴の取得に失敗しました。',
        });
      }
    });

    // 2. メッセージ投稿（DB保存完了後にのみ同一ルームへ配信）
    socket.on(
      'v2:post_message',
      async (payload: { roomId?: unknown; seatToken?: unknown; body?: unknown }) => {
        try {
          const roomId = Number(payload?.roomId);

          const expiredIds = await roomService.closeExpiredRoomsAndGetIds();
          for (const expiredId of expiredIds) {
            broadcastRoomClosed(expiredId, 'EXPIRED');
          }

          const savedMessage = await messageService.postMessage({
            roomId,
            seatToken: payload?.seatToken,
            body: payload?.body,
          });

          io.to(`v2:room:${roomId}`).emit('v2:new_message', savedMessage);
        } catch (error) {
          const code = error instanceof Error ? error.message : 'POST_FAILED';
          if (code === 'UNAUTHORIZED_SEAT') {
            socket.emit('v2:room_closed', {
              roomId: Number(payload?.roomId),
              reason: 'EXPIRED',
              message: 'このルームは終了しているため、メッセージを送信できません。',
            });
            return;
          }
          const message =
            code === 'VALIDATION_MESSAGE_BODY'
              ? 'メッセージは1〜500文字（空白のみ不可）で入力してください。'
              : 'メッセージの保存に失敗しました。通信状況を確認して再送信してください。';
          socket.emit('v2:error', { code, message });
        }
      }
    );

    // 3. チャンネル離脱（ルーム移動・明示退出時）
    socket.on('v2:leave_channel', (payload: { roomId?: unknown }) => {
      const roomId = Number(payload?.roomId);
      if (Number.isInteger(roomId) && roomId > 0) {
        socket.leave(`v2:room:${roomId}`);
      }
    });
  });
}

export default chatV2Router;