(function (global) {
  function createV2SocketClient({
    roomId,
    seatToken,
    onHistory,
    onNewMessage,
    onRoomClosed,
    onError,
    onStatusChange,
  }) {
    const socket = io({
      transports: ['websocket', 'polling'],
    });

    let activeRoomId = Number(roomId);
    let closedHandled = false;

    socket.on('connect', () => {
      if (closedHandled) {
        return;
      }
      if (onStatusChange) {
        onStatusChange('connected');
      }
      socket.emit('v2:join_channel', {
        roomId: activeRoomId,
        seatToken,
      });
    });

    socket.on('disconnect', () => {
      if (closedHandled) {
        return;
      }
      if (onStatusChange) {
        onStatusChange('disconnected');
      }
    });

    socket.on('v2:history', (payload) => {
      if (!payload || Number(payload.roomId) !== activeRoomId) {
        return;
      }
      if (onHistory) {
        onHistory(payload.messages || []);
      }
    });

    socket.on('v2:new_message', (message) => {
      if (!message || Number(message.roomId) !== activeRoomId) {
        return;
      }
      if (onNewMessage) {
        onNewMessage(message);
      }
    });

    socket.on('v2:room_closed', (payload) => {
      if (payload && payload.roomId && Number(payload.roomId) !== activeRoomId) {
        return;
      }
      closedHandled = true;
      if (onRoomClosed) {
        onRoomClosed(payload || { message: 'このルームは終了しました。' });
      }
      socket.disconnect();
    });

    socket.on('v2:error', (errPayload) => {
      if (onError) {
        onError(errPayload || { code: 'UNKNOWN', message: '通信エラーが発生しました。' });
      }
    });

    return {
      postMessage(body) {
        if (closedHandled) {
          return;
        }
        socket.emit('v2:post_message', {
          roomId: activeRoomId,
          seatToken,
          body,
        });
      },
      leaveAndDisconnect() {
        socket.emit('v2:leave_channel', { roomId: activeRoomId });
        activeRoomId = -1;
        socket.disconnect();
      },
    };
  }

  global.createV2SocketClient = createV2SocketClient;
})(window);