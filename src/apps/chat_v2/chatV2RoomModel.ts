import { pool } from '../../../db';

export interface ChatV2RoomRow {
  id: number;
  name: string;
  password_hash: string;
  duration_minutes: number;
  status: 'OPEN' | 'CLOSED';
  created_at: Date;
  expires_at: Date;
  closed_at: Date | null;
  active_seat_count?: number;
}

const CREATE_ROOM_LOCK_KEY = 20260201;

export class ChatV2RoomModel {
  /**
   * 期限切れの開催中ルームを論理終了し、紐づく席を解放する（終了したルームID一覧を返す）
   */
  async closeExpiredRooms(): Promise<number[]> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const expiredResult = await client.query<{ id: number }>(
        `UPDATE chat_v2_rooms
         SET status = 'CLOSED', closed_at = NOW()
         WHERE status = 'OPEN' AND expires_at <= NOW()
         RETURNING id`
      );

      const expiredIds = expiredResult.rows.map((r) => r.id);
      if (expiredIds.length > 0) {
        await client.query(
          `UPDATE chat_v2_seats
           SET status = 'RELEASED', released_at = NOW()
           WHERE room_id = ANY($1::int[]) AND status = 'ACTIVE'`,
          [expiredIds]
        );
      }

      await client.query('COMMIT');
      return expiredIds;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * 開催中ルーム一覧を取得する（空席計算用の着席数付き）
   */
  async findOpenRooms(): Promise<ChatV2RoomRow[]> {
    await this.closeExpiredRooms();

    const result = await pool.query<ChatV2RoomRow>(
      `SELECT
         r.id,
         r.name,
         r.duration_minutes,
         r.status,
         r.created_at,
         r.expires_at,
         r.closed_at,
         COUNT(s.id)::int AS active_seat_count
       FROM chat_v2_rooms r
       LEFT JOIN chat_v2_seats s
         ON r.id = s.room_id AND s.status = 'ACTIVE'
       WHERE r.status = 'OPEN' AND r.expires_at > NOW()
       GROUP BY r.id
       ORDER BY r.created_at ASC`
    );

    return result.rows;
  }

  /**
   * アドバイザリロック下で5部屋上限・同名チェックを行い、ルームを作成する
   */
  async createRoomWithLimit(
    name: string,
    passwordHash: string,
    durationMinutes: number
  ): Promise<ChatV2RoomRow> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // 同時作成リクエストを直列化
      await client.query('SELECT pg_advisory_xact_lock($1)', [CREATE_ROOM_LOCK_KEY]);

      // 期限切れルームの終了と席解放
      const expiredResult = await client.query<{ id: number }>(
        `UPDATE chat_v2_rooms
         SET status = 'CLOSED', closed_at = NOW()
         WHERE status = 'OPEN' AND expires_at <= NOW()
         RETURNING id`
      );
      const expiredIds = expiredResult.rows.map((r) => r.id);
      if (expiredIds.length > 0) {
        await client.query(
          `UPDATE chat_v2_seats
           SET status = 'RELEASED', released_at = NOW()
           WHERE room_id = ANY($1::int[]) AND status = 'ACTIVE'`,
          [expiredIds]
        );
      }

      // 開催中ルーム数を確認（参加者0名でも1部屋とカウント）
      const countResult = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM chat_v2_rooms
         WHERE status = 'OPEN' AND expires_at > NOW()`
      );
      if (countResult.rows[0].count >= 5) {
        throw new Error('ROOM_LIMIT_EXCEEDED');
      }

      // 開催中ルーム間の同名重複チェック
      const dupResult = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM chat_v2_rooms
         WHERE status = 'OPEN' AND expires_at > NOW() AND name = $1`,
        [name]
      );
      if (dupResult.rows[0].count > 0) {
        throw new Error('DUPLICATE_ROOM_NAME');
      }

      // ルーム登録（DB時刻基準で終了時刻を確定）
      const insertResult = await client.query<ChatV2RoomRow>(
        `INSERT INTO chat_v2_rooms (name, password_hash, duration_minutes, status, created_at, expires_at)
         VALUES ($1, $2, $3::int, 'OPEN', NOW(), NOW() + ($3::int * INTERVAL '1 minute'))
         RETURNING id, name, duration_minutes, status, created_at, expires_at, closed_at`,
        [name, passwordHash, durationMinutes]
      );

      await client.query('COMMIT');
      return insertResult.rows[0];
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * 指定ルームを強制終了し、紐づく全席を解放する
   */
  async closeRoomById(roomId: number): Promise<boolean> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const updateRoom = await client.query<{ id: number }>(
        `UPDATE chat_v2_rooms
         SET status = 'CLOSED', closed_at = NOW()
         WHERE id = $1 AND status = 'OPEN'
         RETURNING id`,
        [roomId]
      );

      if (updateRoom.rowCount === 0) {
        await client.query('ROLLBACK');
        return false;
      }

      await client.query(
        `UPDATE chat_v2_seats
         SET status = 'RELEASED', released_at = NOW()
         WHERE room_id = $1 AND status = 'ACTIVE'`,
        [roomId]
      );

      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}