import crypto from 'crypto';
import { PoolClient } from 'pg';
import { pool } from '../../../db';

export interface SeatSessionInfo {
  seatId: string;
  roomId: number;
  roomName: string;
  seatToken: string;
  displayName: string;
  expiresAt: string;
}

export interface RoomAuthTarget {
  id: number;
  name: string;
  password_hash: string;
  status: 'OPEN' | 'CLOSED';
  expires_at: Date;
}

export class ChatV2SeatModel {
  /**
   * 試行制限の状態を確認する（ロック中なら解除予定時刻を返す）
   */
  async getLockStatus(attemptKey: string): Promise<{ isLocked: boolean; lockedUntil: Date | null }> {
    const res = await pool.query<{ locked_until: Date | null }>(
      `SELECT locked_until FROM chat_v2_auth_attempts WHERE attempt_key = $1`,
      [attemptKey]
    );
    if (res.rowCount === 0 || !res.rows[0].locked_until) {
      return { isLocked: false, lockedUntil: null };
    }
    const lockedUntil = new Date(res.rows[0].locked_until);
    if (lockedUntil.getTime() > Date.now()) {
      return { isLocked: true, lockedUntil };
    }
    return { isLocked: false, lockedUntil: null };
  }

  /**
   * パスワード失敗回数を記録し、5回連続失敗で1分間ロックする
   */
  async recordAuthFailure(attemptKey: string, client?: PoolClient): Promise<{ locked: boolean }> {
    const runner = client ?? pool;
    const res = await runner.query<{ fail_count: number }>(
      `INSERT INTO chat_v2_auth_attempts (attempt_key, fail_count, locked_until, updated_at)
       VALUES ($1, 1, NULL, NOW())
       ON CONFLICT (attempt_key) DO UPDATE SET
         fail_count = CASE
           WHEN chat_v2_auth_attempts.locked_until IS NOT NULL AND chat_v2_auth_attempts.locked_until <= NOW() THEN 1
           ELSE chat_v2_auth_attempts.fail_count + 1
         END,
         locked_until = CASE
           WHEN (
             CASE
               WHEN chat_v2_auth_attempts.locked_until IS NOT NULL AND chat_v2_auth_attempts.locked_until <= NOW() THEN 1
               ELSE chat_v2_auth_attempts.fail_count + 1
             END
           ) >= 5 THEN NOW() + INTERVAL '1 minute'
           ELSE NULL
         END,
         updated_at = NOW()
       RETURNING fail_count`,
      [attemptKey]
    );
    return { locked: res.rows[0].fail_count >= 5 };
  }

  /**
   * 認証成功時に失敗カウントをリセットする
   */
  async resetAuthFailure(attemptKey: string, client?: PoolClient): Promise<void> {
    const runner = client ?? pool;
    await runner.query(`DELETE FROM chat_v2_auth_attempts WHERE attempt_key = $1`, [attemptKey]);
  }

  /**
   * 行ロック(FOR UPDATE)下でパスワード検証コールバックと5席上限チェックを行い、席を確保する
   */
  async joinWithSeatLimit(params: {
    roomId: number;
    displayName?: string;
    existingSeatToken?: string;
    verifyPasswordFn: (passwordHash: string) => boolean;
    onAuthFailedFn: (client: PoolClient) => Promise<{ locked: boolean }>;
    onAuthSucceededFn: (client: PoolClient) => Promise<void>;
  }): Promise<SeatSessionInfo> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 対象ルーム行をロックして同一ルームへの同時入室を直列化
      const roomRes = await client.query<RoomAuthTarget>(
        `SELECT id, name, password_hash, status, expires_at
         FROM chat_v2_rooms
         WHERE id = $1
         FOR UPDATE`,
        [params.roomId]
      );

      if (roomRes.rowCount === 0) {
        throw new Error('ROOM_NOT_FOUND');
      }

      const room = roomRes.rows[0];
      const isExpired = new Date(room.expires_at).getTime() <= Date.now();

      if (room.status !== 'OPEN' || isExpired) {
        if (room.status === 'OPEN' && isExpired) {
          await client.query(
            `UPDATE chat_v2_rooms SET status = 'CLOSED', closed_at = NOW() WHERE id = $1`,
            [room.id]
          );
          await client.query(
            `UPDATE chat_v2_seats SET status = 'RELEASED', released_at = NOW() WHERE room_id = $1 AND status = 'ACTIVE'`,
            [room.id]
          );
        }
        throw new Error('ROOM_CLOSED');
      }

      // パスワード照合（満席チェックより先に実行し、PW誤りと満席を明確に分離）
      const isPasswordValid = params.verifyPasswordFn(room.password_hash);
      if (!isPasswordValid) {
        const failResult = await params.onAuthFailedFn(client);
        await client.query('COMMIT');
        throw new Error(failResult.locked ? 'AUTH_LOCKED' : 'INVALID_PASSWORD');
      }

      await params.onAuthSucceededFn(client);

      // 既に同ルームの有効な席トークンを持っている場合は二重カウントせず再利用
      if (params.existingSeatToken) {
        const existingSeatRes = await client.query<{
          id: string;
          seat_token: string;
          display_name: string;
        }>(
          `SELECT id, seat_token, display_name
           FROM chat_v2_seats
           WHERE room_id = $1 AND seat_token = $2 AND status = 'ACTIVE'`,
          [room.id, params.existingSeatToken]
        );

        if ((existingSeatRes.rowCount ?? 0) > 0) {
          const seat = existingSeatRes.rows[0];
          await client.query('COMMIT');
          return {
            seatId: seat.id,
            roomId: room.id,
            roomName: room.name,
            seatToken: seat.seat_token,
            displayName: seat.display_name,
            expiresAt: new Date(room.expires_at).toISOString(),
          };
        }
      }

      // 有効席数を確認（上限5席）
      const countRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM chat_v2_seats
         WHERE room_id = $1 AND status = 'ACTIVE'`,
        [room.id]
      );
      const currentCount = countRes.rows[0].count;
      if (currentCount >= 5) {
        throw new Error('ROOM_FULL');
      }

      // 新規席の発行
      const seatId = crypto.randomUUID();
      const seatToken = crypto.randomBytes(24).toString('hex');
      const finalDisplayName =
        params.displayName && params.displayName.trim().length > 0
          ? params.displayName.trim().slice(0, 15)
          : `座席${currentCount + 1}`;

      await client.query(
        `INSERT INTO chat_v2_seats (id, room_id, seat_token, display_name, status, joined_at)
         VALUES ($1, $2, $3, $4, 'ACTIVE', NOW())`,
        [seatId, room.id, seatToken, finalDisplayName]
      );

      await client.query('COMMIT');
      return {
        seatId,
        roomId: room.id,
        roomName: room.name,
        seatToken,
        displayName: finalDisplayName,
        expiresAt: new Date(room.expires_at).toISOString(),
      };
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // 既にROLLBACK済みの場合は無視
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * 明示退出：該当タブの席を解放する
   */
  async releaseSeat(roomId: number, seatToken: string): Promise<boolean> {
    const res = await pool.query(
      `UPDATE chat_v2_seats
       SET status = 'RELEASED', released_at = NOW()
       WHERE room_id = $1 AND seat_token = $2 AND status = 'ACTIVE'`,
      [roomId, seatToken]
    );
    return (res.rowCount ?? 0) > 0;
  }

  /**
   * 工程C・D用：有効な入室資格（席と開催中ルーム）を検証する
   */
  async verifyActiveSeat(roomId: number, seatToken: string): Promise<SeatSessionInfo | null> {
    const res = await pool.query<{
      seat_id: string;
      room_id: number;
      room_name: string;
      seat_token: string;
      display_name: string;
      expires_at: Date;
    }>(
      `SELECT
         s.id AS seat_id,
         r.id AS room_id,
         r.name AS room_name,
         s.seat_token,
         s.display_name,
         r.expires_at
       FROM chat_v2_seats s
       INNER JOIN chat_v2_rooms r ON s.room_id = r.id
       WHERE s.room_id = $1
         AND s.seat_token = $2
         AND s.status = 'ACTIVE'
         AND r.status = 'OPEN'
         AND r.expires_at > NOW()`,
      [roomId, seatToken]
    );

    if (res.rowCount === 0) {
      return null;
    }

    const row = res.rows[0];
    return {
      seatId: row.seat_id,
      roomId: row.room_id,
      roomName: row.room_name,
      seatToken: row.seat_token,
      displayName: row.display_name,
      expiresAt: new Date(row.expires_at).toISOString(),
    };
  }
}