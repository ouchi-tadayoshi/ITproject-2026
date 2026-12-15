import crypto from 'crypto';
import { ChatV2SeatModel, SeatSessionInfo } from './chatV2SeatModel';

export class ChatV2SeatService {
  private seatModel = new ChatV2SeatModel();

  /**
   * scryptハッシュをタイミングセーフに比較する
   */
  private verifyPasswordHash(plainPassword: string, storedHash: string): boolean {
    const parts = storedHash.split(':');
    if (parts.length !== 2) {
      return false;
    }
    const [salt, keyHex] = parts;
    const storedKeyBuffer = Buffer.from(keyHex, 'hex');
    const derivedKeyBuffer = crypto.scryptSync(plainPassword, salt, 64);

    if (storedKeyBuffer.length !== derivedKeyBuffer.length) {
      return false;
    }
    return crypto.timingSafeEqual(storedKeyBuffer, derivedKeyBuffer);
  }

  /**
   * ルーム入室処理（パスワード照合・試行制限・5席上限管理）
   */
  async joinRoom(input: {
    roomId: number;
    password?: unknown;
    displayName?: unknown;
    existingSeatToken?: unknown;
    clientIp: string;
  }): Promise<SeatSessionInfo> {
    if (!Number.isInteger(input.roomId) || input.roomId <= 0) {
      throw new Error('INVALID_ROOM_ID');
    }
    if (typeof input.password !== 'string' || input.password.trim().length === 0) {
      throw new Error('PASSWORD_REQUIRED');
    }

    const displayName =
      typeof input.displayName === 'string' ? input.displayName.trim() : undefined;
    if (displayName && displayName.length > 15) {
      throw new Error('VALIDATION_DISPLAY_NAME');
    }

    const existingSeatToken =
      typeof input.existingSeatToken === 'string' && input.existingSeatToken.length > 0
        ? input.existingSeatToken
        : undefined;

    const attemptKey = `${input.roomId}:${input.clientIp || 'unknown'}`;
    const lockStatus = await this.seatModel.getLockStatus(attemptKey);
    if (lockStatus.isLocked) {
      throw new Error('AUTH_LOCKED');
    }

    return this.seatModel.joinWithSeatLimit({
      roomId: input.roomId,
      displayName,
      existingSeatToken,
      verifyPasswordFn: (hash) => this.verifyPasswordHash(input.password as string, hash),
      onAuthFailedFn: () => this.seatModel.recordAuthFailure(attemptKey),
      onAuthSucceededFn: () => this.seatModel.resetAuthFailure(attemptKey),
    });
  }

  /**
   * 明示退出処理
   */
  async leaveRoom(roomId: number, seatToken?: unknown): Promise<boolean> {
    if (!Number.isInteger(roomId) || roomId <= 0) {
      throw new Error('INVALID_ROOM_ID');
    }
    if (typeof seatToken !== 'string' || seatToken.trim().length === 0) {
      return false;
    }
    return this.seatModel.releaseSeat(roomId, seatToken.trim());
  }

  /**
   * 有効な入室資格の検証
   */
  async validateSeat(roomId: number, seatToken?: unknown): Promise<SeatSessionInfo | null> {
    if (!Number.isInteger(roomId) || roomId <= 0) {
      return null;
    }
    if (typeof seatToken !== 'string' || seatToken.trim().length === 0) {
      return null;
    }
    return this.seatModel.verifyActiveSeat(roomId, seatToken.trim());
  }
}