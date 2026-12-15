import crypto from 'crypto';
import { ChatV2RoomModel } from './chatV2RoomModel';

export interface RoomPublicDto {
  id: number;
  name: string;
  durationMinutes: number;
  status: 'OPEN' | 'CLOSED';
  createdAt: string;
  expiresAt: string;
  activeSeatCount: number;
  maxSeats: number;
}

export class ChatV2RoomService {
  private roomModel = new ChatV2RoomModel();

  /**
   * ソルト付きscryptハッシュを生成する
   */
  private hashPassword(plainPassword: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derivedKey = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
    return `${salt}:${derivedKey}`;
  }

  /**
   * 開催中のルーム一覧を取得してDTOに整形する（ハッシュは含めない）
   */
  async getOpenRooms(): Promise<RoomPublicDto[]> {
    const rows = await this.roomModel.findOpenRooms();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      durationMinutes: row.duration_minutes,
      status: row.status,
      createdAt: new Date(row.created_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
      activeSeatCount: row.active_seat_count ?? 0,
      maxSeats: 5,
    }));
  }

  /**
   * 入力バリデーション後にルームを作成する
   */
  async createRoom(input: {
    name?: unknown;
    password?: unknown;
    durationMinutes?: unknown;
  }): Promise<RoomPublicDto> {
    // 1. ルーム名チェック（トリム後1〜30文字）
    if (typeof input.name !== 'string') {
      throw new Error('VALIDATION_ROOM_NAME');
    }
    const trimmedName = input.name.trim();
    if (trimmedName.length < 1 || trimmedName.length > 30) {
      throw new Error('VALIDATION_ROOM_NAME');
    }

    // 2. パスワードチェック（4〜32文字、空白不可）
    if (typeof input.password !== 'string') {
      throw new Error('VALIDATION_PASSWORD');
    }
    if (
      input.password.trim().length === 0 ||
      /\s/.test(input.password) ||
      input.password.length < 4 ||
      input.password.length > 32
    ) {
      throw new Error('VALIDATION_PASSWORD');
    }

    // 3. 維持時間チェック（1〜60の整数のみ、小数は拒否）
    const rawDuration = input.durationMinutes;
    const duration =
      typeof rawDuration === 'number'
        ? rawDuration
        : typeof rawDuration === 'string' && rawDuration.trim() !== ''
          ? Number(rawDuration)
          : NaN;

    if (!Number.isInteger(duration) || duration < 1 || duration > 60) {
      throw new Error('VALIDATION_DURATION');
    }

    // 4. パスワードハッシュ化とDB登録
    const passwordHash = this.hashPassword(input.password);
    const created = await this.roomModel.createRoomWithLimit(
      trimmedName,
      passwordHash,
      duration
    );

    return {
      id: created.id,
      name: created.name,
      durationMinutes: created.duration_minutes,
      status: created.status,
      createdAt: new Date(created.created_at).toISOString(),
      expiresAt: new Date(created.expires_at).toISOString(),
      activeSeatCount: 0,
      maxSeats: 5,
    };
  }

  /**
   * 講師・検証用：指定ルームを強制終了する
   */
  async forceCloseRoom(roomId: number): Promise<boolean> {
    if (!Number.isInteger(roomId) || roomId <= 0) {
      throw new Error('INVALID_ROOM_ID');
    }
    return this.roomModel.closeRoomById(roomId);
  }

  /**
   * 期限切れルームを一括終了し、終了したルームIDの配列を返す
   */
  async closeExpiredRoomsAndGetIds(): Promise<number[]> {
    return this.roomModel.closeExpiredRooms();
  }
}