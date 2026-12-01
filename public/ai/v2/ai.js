(() => {
  const STORAGE_KEY = 'ai_v2_active_conversation_id';

  const newConvBtn = document.getElementById('new-conversation-btn');
  const convListEl = document.getElementById('conversation-list');
  const titleEl = document.getElementById('current-conversation-title');
  const turnsContainerEl = document.getElementById('turns-container');
  const errorBannerEl = document.getElementById('error-banner');
  const formEl = document.getElementById('question-form');
  const inputEl = document.getElementById('question-input');
  const submitBtn = document.getElementById('submit-btn');

  let conversations = [];
  let activeConversationId = null;
  let isSubmitting = false;

  function showError(message) {
    errorBannerEl.textContent = message;
    errorBannerEl.style.display = 'block';
  }

  function clearError() {
    errorBannerEl.textContent = '';
    errorBannerEl.style.display = 'none';
  }

  function setSubmitting(submitting) {
    isSubmitting = submitting;
    submitBtn.disabled = submitting;
    submitBtn.textContent = submitting ? '送信中...' : '送信';
    newConvBtn.disabled = submitting;
  }

  function saveSelectedConversationId(id) {
    activeConversationId = id;
    if (id !== null) {
      localStorage.setItem(STORAGE_KEY, String(id));
      const url = new URL(window.location.href);
      url.searchParams.set('conversationId', String(id));
      window.history.replaceState({}, '', url);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }

  function getSavedConversationId() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = Number(params.get('conversationId'));
    if (Number.isInteger(fromQuery) && fromQuery > 0) {
      return fromQuery;
    }
    const fromStorage = Number(localStorage.getItem(STORAGE_KEY));
    if (Number.isInteger(fromStorage) && fromStorage > 0) {
      return fromStorage;
    }
    return null;
  }

  function renderConversationList() {
    convListEl.innerHTML = '';
    for (const conv of conversations) {
      const li = document.createElement('li');
      li.className = 'conversation-item' + (conv.id === activeConversationId ? ' active' : '');
      li.textContent = conv.title;
      li.title = conv.title;
      li.addEventListener('click', () => {
        if (!isSubmitting && conv.id !== activeConversationId) {
          selectConversation(conv.id);
        }
      });
      convListEl.appendChild(li);
    }
  }

  function appendTurnElement(turn) {
    const group = document.createElement('div');
    group.className = 'turn-group';

    const userBubble = document.createElement('div');
    userBubble.className = 'msg user';
    userBubble.textContent = turn.userMessage;

    const modelBubble = document.createElement('div');
    modelBubble.className = 'msg model';
    modelBubble.textContent = turn.modelMessage;

    group.appendChild(userBubble);
    group.appendChild(modelBubble);
    turnsContainerEl.appendChild(group);
  }

  function renderTurns(turns) {
    turnsContainerEl.innerHTML = '';
    if (!turns || turns.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'この会話にはまだメッセージがありません。下のフォームから質問してください。';
      turnsContainerEl.appendChild(empty);
      return;
    }
    for (const turn of turns) {
      appendTurnElement(turn);
    }
    turnsContainerEl.scrollTop = turnsContainerEl.scrollHeight;
  }

  async function fetchJson(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = data?.error?.message || `通信エラーが発生しました（HTTP ${res.status}）`;
      throw new Error(message);
    }
    return data;
  }

  async function loadConversations() {
    const data = await fetchJson('/api/ai/v2/conversations');
    conversations = data.conversations || [];
    renderConversationList();
  }

  async function selectConversation(id) {
    clearError();
    saveSelectedConversationId(id);
    renderConversationList();

    try {
      const data = await fetchJson(`/api/ai/v2/conversations/${id}/turns`);
      titleEl.textContent = data.conversation.title;
      renderTurns(data.turns);
    } catch (err) {
      showError(err.message);
      await loadConversations().catch(() => {});
    }
  }

  async function handleCreateConversation() {
    if (isSubmitting) return;
    clearError();
    try {
      const data = await fetchJson('/api/ai/v2/conversations', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const created = data.conversation;
      conversations.unshift(created);
      await selectConversation(created.id);
      inputEl.focus();
    } catch (err) {
      showError(err.message);
    }
  }

  async function handleSubmitQuestion(event) {
    event.preventDefault();
    if (isSubmitting) return;
    clearError();

    const question = inputEl.value.trim();
    if (!question) {
      showError('質問文を入力してください。');
      return;
    }

    setSubmitting(true);
    try {
      // 会話が未選択の場合は自動作成してから送信
      if (!activeConversationId) {
        const createdData = await fetchJson('/api/ai/v2/conversations', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        conversations.unshift(createdData.conversation);
        saveSelectedConversationId(createdData.conversation.id);
      }

      const data = await fetchJson(`/api/ai/v2/conversations/${activeConversationId}/turns`, {
        method: 'POST',
        body: JSON.stringify({ question }),
      });

      // 入力欄クリア
      inputEl.value = '';

      // 空状態表示があれば消去してから新しい往復を追加
      const emptyEl = turnsContainerEl.querySelector('.empty-state');
      if (emptyEl) {
        emptyEl.remove();
      }
      appendTurnElement(data.turn);
      turnsContainerEl.scrollTop = turnsContainerEl.scrollHeight;

      // 一覧タイトルと更新順を最新化
      titleEl.textContent = data.conversation.title;
      await loadConversations();
    } catch (err) {
      // エラー時は入力文を保持したままエラー通知
      showError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function init() {
    newConvBtn.addEventListener('click', handleCreateConversation);
    formEl.addEventListener('submit', handleSubmitQuestion);

    try {
      await loadConversations();
      if (conversations.length === 0) {
        titleEl.textContent = '新しい会話を開始できます';
        return;
      }
      const savedId = getSavedConversationId();
      const target = conversations.find((c) => c.id === savedId) || conversations[0];
      await selectConversation(target.id);
    } catch (err) {
      showError(err.message);
    }
  }

  init();
})();