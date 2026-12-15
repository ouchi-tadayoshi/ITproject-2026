(function () {
  const createForm = document.getElementById('create-room-form');
  const createErrorEl = document.getElementById('create-error');
  const createSuccessEl = document.getElementById('create-success');
  const listErrorEl = document.getElementById('list-error');
  const roomListContainer = document.getElementById('room-list-container');
  const roomCountEl = document.getElementById('room-count');
  const refreshBtn = document.getElementById('refresh-rooms-btn');

  const joinModal = document.getElementById('join-modal');
  const joinModalTitle = document.getElementById('join-modal-title');
  const joinForm = document.getElementById('join-room-form');
  const joinRoomIdInput = document.getElementById('join-room-id');
  const joinPasswordInput = document.getElementById('join-password');
  const joinDisplayNameInput = document.getElementById('join-display-name');
  const joinErrorEl = document.getElementById('join-error');
  const joinCancelBtn = document.getElementById('join-cancel-btn');
  const joinSubmitBtn = document.getElementById('join-submit-btn');

  function showMessage(el, text) {
    el.textContent = text;
    el.style.display = 'block';
  }

  function hideMessage(el) {
    el.textContent = '';
    el.style.display = 'none';
  }

  function formatTime(isoString) {
    const d = new Date(isoString);
    return d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function openJoinModal(room) {
    hideMessage(joinErrorEl);
    joinForm.reset();
    joinRoomIdInput.value = String(room.id);
    joinModalTitle.textContent = `「${room.name}」へ入室`;
    joinModal.style.display = 'flex';
    joinPasswordInput.focus();
  }

  function closeJoinModal() {
    joinModal.style.display = 'none';
    hideMessage(joinErrorEl);
  }

  function renderRoomList(rooms) {
    roomCountEl.textContent = String(rooms.length);
    roomListContainer.innerHTML = '';

    if (rooms.length === 0) {
      const emptyMsg = document.createElement('p');
      emptyMsg.textContent = '現在開催中のルームはありません。';
      roomListContainer.appendChild(emptyMsg);
      return;
    }

    rooms.forEach((room) => {
      const item = document.createElement('div');
      item.className = 'room-item';

      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = room.name;

      const meta = document.createElement('div');
      meta.style.fontSize = '0.9em';
      meta.style.color = '#555';
      meta.textContent = `終了予定: ${formatTime(room.expiresAt)} （維持 ${room.durationMinutes}分） / 参加: ${room.activeSeatCount} / ${room.maxSeats}席`;

      info.appendChild(title);
      info.appendChild(meta);

      const actionArea = document.createElement('div');
      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.textContent = room.activeSeatCount >= room.maxSeats ? '満席 (入室確認)' : '入室する';
      joinBtn.addEventListener('click', () => openJoinModal(room));
      actionArea.appendChild(joinBtn);

      item.appendChild(info);
      item.appendChild(actionArea);
      roomListContainer.appendChild(item);
    });
  }

  async function loadRooms() {
    hideMessage(listErrorEl);
    try {
      const rooms = await window.V2ApiClient.fetchRooms();
      renderRoomList(rooms);
    } catch (err) {
      showMessage(listErrorEl, err.message);
    }
  }

  createForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideMessage(createErrorEl);
    hideMessage(createSuccessEl);

    const name = document.getElementById('room-name').value;
    const password = document.getElementById('room-password').value;
    const durationMinutes = document.getElementById('room-duration').value;

    try {
      const created = await window.V2ApiClient.createRoom({
        name,
        password,
        durationMinutes,
      });
      createForm.reset();
      document.getElementById('room-duration').value = '30';
      showMessage(createSuccessEl, `ルーム「${created.name}」を作成しました。一覧から入室できます。`);
      await loadRooms();
    } catch (err) {
      showMessage(createErrorEl, err.message);
    }
  });

  joinCancelBtn.addEventListener('click', closeJoinModal);

  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideMessage(joinErrorEl);
    joinSubmitBtn.disabled = true;

    const targetRoomId = Number(joinRoomIdInput.value);
    const password = joinPasswordInput.value;
    const displayName = joinDisplayNameInput.value;

    try {
      // 1タブ1ルーム制限：別ルームの席がsessionStorageに残っていれば先に明示退出して解放する
      const prevSession = window.V2ApiClient.getSeatSession();
      if (prevSession && Number(prevSession.roomId) !== targetRoomId && prevSession.seatToken) {
        try {
          await window.V2ApiClient.leaveRoom(Number(prevSession.roomId), prevSession.seatToken);
        } catch {
          // 既に終了済みの場合は無視して続行
        }
        window.V2ApiClient.clearSeatSession();
      }

      const existingSeatToken =
        prevSession && Number(prevSession.roomId) === targetRoomId ? prevSession.seatToken : undefined;

      const session = await window.V2ApiClient.joinRoom({
        roomId: targetRoomId,
        password,
        displayName,
        existingSeatToken,
      });

      window.V2ApiClient.saveSeatSession(session);
      window.location.href = `/chat/v2/rooms/${targetRoomId}`;
    } catch (err) {
      showMessage(joinErrorEl, err.message);
      await loadRooms();
    } finally {
      joinSubmitBtn.disabled = false;
    }
  });

  refreshBtn.addEventListener('click', () => {
    loadRooms();
  });

  // 初回読込と10秒ごとの自動同期（モーダル表示中を除く）
  loadRooms();
  setInterval(() => {
    if (joinModal.style.display !== 'flex') {
      loadRooms();
    }
  }, 10000);
})();