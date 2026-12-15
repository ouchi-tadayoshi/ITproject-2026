(function (global) {
  const STORAGE_KEY = 'chat_v2_seat_session';

  const V2ApiClient = {
    getSeatSession() {
      try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },

    saveSeatSession(session) {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    },

    clearSeatSession() {
      sessionStorage.removeItem(STORAGE_KEY);
    },

    async fetchRooms() {
      const res = await fetch('/chat/v2/api/rooms', {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '一覧の取得に失敗しました。');
      }
      return data.rooms || [];
    },

    async createRoom({ name, password, durationMinutes }) {
      const res = await fetch('/chat/v2/api/rooms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ name, password, durationMinutes }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ルームの作成に失敗しました。');
      }
      return data.room;
    },

    async joinRoom({ roomId, password, displayName, existingSeatToken }) {
      const res = await fetch(`/chat/v2/api/rooms/${roomId}/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ password, displayName, existingSeatToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data.error || '入室に失敗しました。');
        err.code = data.code;
        throw err;
      }
      return data.session;
    },

    async leaveRoom(roomId, seatToken) {
      const res = await fetch(`/chat/v2/api/rooms/${roomId}/leave`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        body: JSON.stringify({ seatToken }),
      });
      if (!res.ok) {
        throw new Error('退出処理に失敗しました。');
      }
      return res.json();
    },
  };

  global.V2ApiClient = V2ApiClient;
})(window);