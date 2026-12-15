(function () {
  const roomId = Number(document.body.getAttribute('data-room-id'));
  const roomTitleEl = document.getElementById('room-title');
  const roomMetaEl = document.getElementById('room-meta');
  const displayNameEl = document.getElementById('my-display-name');
  const connectionStatusEl = document.getElementById('connection-status');
  const closedBannerEl = document.getElementById('room-closed-banner');
  const closedDetailEl = document.getElementById('room-closed-detail');
  const roomErrorEl = document.getElementById('room-error');
  const messageListEl = document.getElementById('message-list');
  const postForm = document.getElementById('post-message-form');
  const messageInput = document.getElementById('message-input');
  const sendBtn = document.getElementById('send-message-btn');
  const leaveBtn = document.getElementById('leave-room-btn');

  // 1. sessionStorage に有効な入室情報があるか確認（未入室直リンクを遮断）
  const session = window.V2ApiClient.getSeatSession();
  if (!session || Number(session.roomId) !== roomId || !session.seatToken) {
    window.location.replace('/chat/v2/');
    return;
  }

  roomTitleEl.textContent = session.roomName || `ルーム #${roomId}`;
  displayNameEl.textContent = session.displayName || '参加者';

  let isRoomClosed = false;
  let pendingTextBackup = '';
  let countdownTimer = null;

  function showError(text) {
    roomErrorEl.textContent = text;
    roomErrorEl.style.display = 'block';
  }

  function hideError() {
    roomErrorEl.textContent = '';
    roomErrorEl.style.display = 'none';
  }

  function formatTime(isoString) {
    const d = new Date(isoString);
    return d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function handleRoomClosedUI(detailMessage) {
    if (isRoomClosed) {
      return;
    }
    isRoomClosed = true;
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }

    messageInput.disabled = true;
    messageInput.placeholder = 'このルームは終了したため投稿できません';
    sendBtn.disabled = true;

    closedDetailEl.textContent = detailMessage || 'このルームは終了しました。新しいメッセージの投稿はできません。';
    closedBannerEl.style.display = 'flex';

    connectionStatusEl.textContent = 'ルーム終了';
    connectionStatusEl.style.color = '#664d03';
    window.V2ApiClient.clearSeatSession();
  }

  // 残り時間のカウントダウン表示と終了時刻到達時のロック
  if (session.expiresAt) {
    const expiresMs = new Date(session.expiresAt).getTime();
    const expStr = formatTime(session.expiresAt);

    const updateRemaining = () => {
      const diffSec = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      const min = Math.floor(diffSec / 60);
      const sec = diffSec % 60;
      roomMetaEl.textContent = `終了予定: ${expStr}（残り ${min}分${String(sec).padStart(2, '0')}秒）`;

      if (diffSec <= 0 && !isRoomClosed) {
        handleRoomClosedUI('維持時間が終了したため、このルームは終了しました。');
      }
    };

    updateRemaining();
    countdownTimer = setInterval(updateRemaining, 1000);
  }

  function createMessageElement(msg) {
    const item = document.createElement('div');
    item.className = 'msg-item';

    const header = document.createElement('div');
    header.className = 'msg-header';

    const sender = document.createElement('strong');
    sender.textContent = msg.senderName;

    const time = document.createElement('span');
    time.textContent = formatTime(msg.createdAt);

    header.appendChild(sender);
    header.appendChild(time);

    const body = document.createElement('div');
    body.className = 'msg-body';
    body.textContent = msg.body;

    item.appendChild(header);
    item.appendChild(body);
    return item;
  }

  function renderHistory(messages) {
    messageListEl.innerHTML = '';
    if (messages.length === 0) {
      const empty = document.createElement('p');
      empty.style.color = '#666';
      empty.textContent = 'まだメッセージはありません。最初のメッセージを送信しましょう。';
      messageListEl.appendChild(empty);
      return;
    }
    messages.forEach((msg) => {
      messageListEl.appendChild(createMessageElement(msg));
    });
    messageListEl.scrollTop = messageListEl.scrollHeight;
  }

  function appendMessage(msg) {
    const placeholder = messageListEl.querySelector('p');
    if (placeholder) {
      messageListEl.innerHTML = '';
    }
    messageListEl.appendChild(createMessageElement(msg));
    messageListEl.scrollTop = messageListEl.scrollHeight;
  }

  // 2. Socket.IO クライアント初期化
  const socketClient = window.createV2SocketClient({
    roomId,
    seatToken: session.seatToken,
    onStatusChange(status) {
      if (isRoomClosed) {
        return;
      }
      if (status === 'connected') {
        connectionStatusEl.textContent = 'オンライン（接続済み）';
        connectionStatusEl.style.color = '#0f5132';
        messageInput.disabled = false;
        sendBtn.disabled = false;
      } else {
        connectionStatusEl.textContent = '切断中（再接続待機）';
        connectionStatusEl.style.color = '#b00020';
        messageInput.disabled = true;
        sendBtn.disabled = true;
      }
    },
    onHistory(messages) {
      hideError();
      renderHistory(messages);
    },
    onNewMessage(msg) {
      hideError();
      if (pendingTextBackup && msg.body === pendingTextBackup) {
        pendingTextBackup = '';
      }
      appendMessage(msg);
    },
    onRoomClosed(payload) {
      handleRoomClosedUI(payload && payload.message);
    },
    onError(errPayload) {
      if (isRoomClosed) {
        return;
      }
      showError(errPayload.message || 'エラーが発生しました。');
      if (pendingTextBackup && !messageInput.value) {
        messageInput.value = pendingTextBackup;
      }
      if (errPayload.code === 'UNAUTHORIZED_SEAT') {
        handleRoomClosedUI(errPayload.message);
      }
    },
  });

  // 3. メッセージ投稿送信（フォーム送信 & Ctrl+Enter）
  function submitCurrentMessage() {
    if (isRoomClosed) {
      return;
    }
    hideError();
    const text = messageInput.value;
    if (!text.trim()) {
      return;
    }
    pendingTextBackup = text.trim();
    socketClient.postMessage(text);
    messageInput.value = '';
    messageInput.focus();
  }

  postForm.addEventListener('submit', (e) => {
    e.preventDefault();
    submitCurrentMessage();
  });

  messageInput.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitCurrentMessage();
    }
  });

  // 4. 明示退出ボタン
  leaveBtn.addEventListener('click', async () => {
    leaveBtn.disabled = true;
    if (countdownTimer) {
      clearInterval(countdownTimer);
    }
    socketClient.leaveAndDisconnect();
    messageListEl.innerHTML = '';
    if (!isRoomClosed) {
      try {
        await window.V2ApiClient.leaveRoom(roomId, session.seatToken);
      } catch {
        // ignore
      }
    }
    window.V2ApiClient.clearSeatSession();
    window.location.href = '/chat/v2/';
  });
})();