import { ChatV2MessageModel, ChatV2MessageRow } from './chatV2MessageModel';
import { ChatV2SeatService } from './chatV2SeatService';

export interface ChatV2MessageDto {
  id: string;
  roomId: number;
  senderName: string;
  body: string;
  createdAt: string;
}

export class ChatV2MessageService {
  private messageModel = new ChatV2MessageModel();
  private seatService = new ChatV2SeatService();

  private toDto(row: ChatV2MessageRow): ChatV2MessageDto {
    return {
      id: String(row.id),
      roomId: row.room_id,
      senderName: row.sender_name,
      body: row.body,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  /**
   * 入室資格を検証した上で、対象ルームの最新20件を古い順（昇順）で返す
   */
  async getRecentMessages(roomId: number, seatToken?: unknown): Promise<{
    seat: { seatId: string; roomId: number; roomName: string; displayName: string; expiresAt: string };
    messages: ChatV2MessageDto[];
  }> {
    const seat = await this.seatService.validateSeat(roomId, seatToken);
    if (!seat) {
      throw new Error('UNAUTHORIZED_SEAT');
    }

    const latestDesc = await this.messageModel.findLatest20ByRoomId(roomId);
    const oldestFirst = [...latestDesc].reverse().map((row) => this.toDto(row));

    return {
      seat: {
        seatId: seat.seatId,
        roomId: seat.roomId,
        roomName: seat.roomName,
        displayName: seat.displayName,
        expiresAt: seat.expiresAt,
      },
      messages: oldestFirst,
    };
  }

  /**
   * 入室資格と本文を検証し、DB保存完了後のメッセージDTOを返す（保存失敗時は例外を投げる）
   */
  async postMessage(params: {
    roomId: number;
    seatToken?: unknown;
    body?: unknown;
  }): Promise<ChatV2MessageDto> {
    const seat = await this.seatService.validateSeat(params.roomId, params.seatToken);
    if (!seat) {
      throw new Error('UNAUTHORIZED_SEAT');
    }

    if (typeof params.body !== 'string') {
      throw new Error('VALIDATION_MESSAGE_BODY');
    }
    const trimmedBody = params.body.trim();
    if (trimmedBody.length < 1 || trimmedBody.length > 500) {
      throw new Error('VALIDATION_MESSAGE_BODY');
    }

    const saved = await this.messageModel.insertMessage({
      roomId: seat.roomId,
      seatId: seat.seatId,
      senderName: seat.displayName,
      body: trimmedBody,
    });

    return this.toDto(saved);
  }
}