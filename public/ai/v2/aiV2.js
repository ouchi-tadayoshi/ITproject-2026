(() => {
  const API_BASE = '/api/ai/v2/conversations';

  const convListEl = document.getElementById('conv-list');
  const newConvBtn = document.getElementById('new-conv-btn');
  const convTitleEl = document.getElementById('conv-title');
  const turnsBoxEl = document.getElementById('turns-box');
  const turnFormEl = document.getElementById('turn-form');
  const questionInputEl = document.getElementById('question-input');
  const sendBtnEl = document.getElementById('send-btn');
  const statusTextEl = document.getElementById('status-text');
  const errorBoxEl = document.getElementById('error-box');

  let conversations = [];
  let activeConversationId = null;
  let isSending = false;

  function showError(message) {
    errorBoxEl.textContent = message;
    errorBoxEl.style.display = 'block';
  }

  function clearError() {
    errorBoxEl.textContent = '';
    errorBoxEl.style.display = 'none';
  }

  function setBusy(busy, statusMsg = '') {
    isSending = busy;
    sendBtnEl.disabled = busy;
    newConvBtn.disabled = busy;
    questionInputEl.disabled = busy;
    statusTextEl.textContent = statusMsg;
  }

  function getQueryConversationId() {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('conversationId');
    if (!raw || !/^\d+$/.test(raw)) return null;
    const num = Number(raw);
    return Number.isSafeInteger(num) && num >= 1 ? num : null;
  }

  function setQueryConversationId(id) {
    const url = new URL(window.location.href);
    if (id) {
      url.searchParams.set('conversationId', String(id));
    } else {
      url.searchParams.delete('conversationId');
    }
    window.history.replaceState({}, '', url.toString());
  }

  async function requestJson(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || `通信エラーが発生しました（HTTP ${res.status}）`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return json.data;
  }

  function renderConversations() {
    convListEl.innerHTML = '';
    for (const conv of conversations) {
      const li = document.createElement('li');
      li.className = 'conv-item' + (conv.id === activeConversationId ? ' active' : '');
      li.textContent = conv.title || `会話 #${conv.id}`;
      li.addEventListener('click', () => {
        if (isSending || conv.id === activeConversationId) return;
        selectConversation(conv.id);
      });
      convListEl.appendChild(li);
    }

    const current = conversations.find((c) => c.id === activeConversationId);
    convTitleEl.textContent = current ? current.title : 'AI対話 V2';
  }

  function appendTurnElement(turn) {
    const userDiv = document.createElement('div');
    userDiv.className = 'msg-user';
    userDiv.textContent = `あなた: ${turn.user_message}`;

    const aiDiv = document.createElement('div');
    aiDiv.className = 'msg-ai';
    aiDiv.textContent = `AI: ${turn.assistant_message}`;

    turnsBoxEl.appendChild(userDiv);
    turnsBoxEl.appendChild(aiDiv);
  }

  function renderTurns(turns) {
    turnsBoxEl.innerHTML = '';
    if (!turns || turns.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = 'まだやり取りはありません。質問を入力してください。';
      turnsBoxEl.appendChild(empty);
      return;
    }
    for (const turn of turns) {
      appendTurnElement(turn);
    }
    turnsBoxEl.scrollTop = turnsBoxEl.scrollHeight;
  }

  async function loadConversations() {
    const list = await requestJson(API_BASE);
    conversations = Array.isArray(list) ? list : [];
    return conversations;
  }

  async function selectConversation(id) {
    clearError();
    activeConversationId = id;
    setQueryConversationId(id);
    renderConversations();
    setBusy(true, '履歴を読み込み中...');
    try {
      const turns = await requestJson(`${API_BASE}/${id}/turns`);
      renderTurns(turns);
    } catch (err) {
      showError(err.message || '履歴の読み込みに失敗しました');
    } finally {
      setBusy(false, '');
    }
  }

  async function createNewConversation() {
    clearError();
    setBusy(true, '新しい会話を作成中...');
    try {
      const created = await requestJson(API_BASE, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      conversations.unshift(created);
      activeConversationId = created.id;
      setQueryConversationId(created.id);
      renderConversations();
      renderTurns([]);
      questionInputEl.focus();
    } catch (err) {
      showError(err.message || '会話の作成に失敗しました');
    } finally {
      setBusy(false, '');
    }
  }

  turnFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSending) return;
    clearError();

    const message = questionInputEl.value.trim();
    if (!message) {
      showError('質問を入力してください');
      return;
    }
    if (message.length > 2000) {
      showError('質問は2,000文字以内で入力してください');
      return;
    }

    setBusy(true, 'AIが回答を生成中...');
    try {
      if (!activeConversationId) {
        const created = await requestJson(API_BASE, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        conversations.unshift(created);
        activeConversationId = created.id;
        setQueryConversationId(created.id);
        renderConversations();
      }

      const savedTurn = await requestJson(`${API_BASE}/${activeConversationId}/turns`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      });

      if (turnsBoxEl.querySelector('p')) {
        turnsBoxEl.innerHTML = '';
      }
      appendTurnElement(savedTurn);
      turnsBoxEl.scrollTop = turnsBoxEl.scrollHeight;
      questionInputEl.value = '';
    } catch (err) {
      showError(err.message || '送信に失敗しました');
    } finally {
      setBusy(false, '');
      questionInputEl.focus();
    }
  });

  newConvBtn.addEventListener('click', () => {
    if (!isSending) {
      createNewConversation();
    }
  });

  (async function init() {
    setBusy(true, '初期化中...');
    try {
      await loadConversations();
      const queryId = getQueryConversationId();
      const target =
        conversations.find((c) => c.id === queryId) || conversations[0] || null;

      if (target) {
        await selectConversation(target.id);
      } else {
        renderConversations();
        renderTurns([]);
      }
    } catch (err) {
      showError(err.message || '初期データの取得に失敗しました');
    } finally {
      setBusy(false, '');
    }
  })();
})();