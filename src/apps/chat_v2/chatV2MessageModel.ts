import { pool } from '../../../db';

export interface ChatV2MessageRow {
  id: string;
  room_id: number;
  seat_id: string;
  sender_name: string;
  body: string;
  created_at: Date;
}

export class ChatV2MessageModel {
  /**
   * メッセージをDBへ保存し、確定したレコードを返す
   */
  async insertMessage(params: {
    roomId: number;
    seatId: string;
    senderName: string;
    body: string;
  }): Promise<ChatV2MessageRow> {
    const res = await pool.query<ChatV2MessageRow>(
      `INSERT INTO chat_v2_messages (room_id, seat_id, sender_name, body, created_at)
       VALUES ($1, $2, $3, $4, NOW())
       RETURNING id::text, room_id, seat_id, sender_name, body, created_at`,
      [params.roomId, params.seatId, params.senderName, params.body]
    );
    return res.rows[0];
  }

  /**
   * 指定ルームの最新20件を取得する（DBからは新しい順で20件取得）
   */
  async findLatest20ByRoomId(roomId: number): Promise<ChatV2MessageRow[]> {
    const res = await pool.query<ChatV2MessageRow>(
      `SELECT id::text, room_id, seat_id, sender_name, body, created_at
       FROM chat_v2_messages
       WHERE room_id = $1
       ORDER BY id DESC
       LIMIT 20`,
      [roomId]
    );
    return res.rows;
  }
}