# リアルタイムチャット機能 実装ガイド (`docs/chat/04_implementation.md`)

本ドキュメントは、既存の Express / TypeScript / EJS / Neon（PostgreSQL）アプリケーションに対し、リアルタイムチャット機能（`/chat`）を段階的に組み込むための実装手順書である[cite: 4, 5]。
作業は **A → E の5段階** に分け、各ステップで動作確認を行いながら安全に実装を進める。

---

## 0. 作業開始前の前提確認（既存プロジェクト情報の調べ方）

実際のプロジェクト情報（`package.json`、ファイルツリー、起動ファイル、`src/apps/todo/`、DB接続・エラー処理モジュール）の具体値が未展開の場合、**作業Aに入る前に以下のコマンドで既存構成を必ず確認し、該当箇所へ読み替えること**[cite: 4, 5]。

```bash
# 1. ルートディレクトリ直下で package.json のスクリプト・依存パッケージを確認
cat package.json

# 2. src/ と views/ と sql/ のファイルツリーを確認
find src views public sql -maxdepth 3 2>/dev/null

# 3. 起動ファイル（local.ts / index.ts 等）と TODO 実装・DB接続・エラー処理を確認
ls -la
cat local.ts 2>/dev/null || cat src/local.ts 2>/dev/null
cat index.ts 2>/dev/null || cat src/index.ts 2>/dev/null
ls -la src/apps/todo/
```

* **DB接続環境変数（`DATABASE_URL` / `DATABASE_URL_POOLED`）の確認方法**:
  * 既存の DB 接続モジュール（例: `src/db.ts` や `src/lib/db.ts`、`src/apps/todo/todoModel.ts` の import 元）を確認し、どちらの環境変数で `Pool` を生成しているかを確認する。
  * **原則**: 新規に `new Pool(...)` を作らず、**既存の TODO モデルがインポートしている DB クライアント／プール関数をそのまま再利用する**[cite: 4, 5]。
* **二重待機（`EADDRINUSE`）の防止方針**:
  * 既存の起動ファイル（`local.ts` 等）に `app.listen(PORT, ...)` がある場合、そのまま残して別ポートや同ポートで `httpServer.listen(PORT, ...)` を追加すると `Error: listen EADDRINUSE` になる。
  * 既存の `app.listen(...)` を **`const httpServer = http.createServer(app)` + `httpServer.listen(PORT, ...)` に置き換える**形で統合する[cite: 5]。

---

## 工程 A：既存アプリの動作確認、ブランチ作成、socket.ioの追加、`/chat` と接続ログの確認

### 1. 目的
* 改修前の既存機能（TOP・TODO・AI質問）が正常に動作するベースラインを確認する[cite: 4]。
* 作業用ブランチを切り、`socket.io` を導入して最小構成の `/chat` 画面表示と WebSocket 接続・切断ログがサーバー側に出力される状態を作る[cite: 4, 5]。

### 2. 対応する REQ / DES
* `REQ-CHAT-001`, `REQ-CHAT-012`[cite: 4]
* `DES-CHAT-001`, `DES-CHAT-003`, `DES-CHAT-012`[cite: 5]

### 3. 変更・新規作成ファイル
* **新規作成**:
  * `src/apps/chat/chatRouter.ts`
  * `src/apps/chat/chatController.ts`
  * `src/apps/chat/chatService.ts`
  * `views/chat/index.ejs`
  * `public/chat/chat.js`
* **変更**:
  * `package.json` / `package-lock.json`（`socket.io` 追加）
  * `local.ts` / `index.ts`（既存起動ファイル・ルーターマウント箇所。実ファイルパスは工程0で確認したパスに合わせる）[cite: 4, 5]

### 4. 追加・変更する処理（最小実装例）

#### ① `views/chat/index.ejs`（最小骨格・XSS対策で `<%= ... %>` を徹底）
```html
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <title><%= title %></title>
</head>
<body>
  <h1>リアルタイムチャット</h1>
  <p id="connection-status">接続待機中...</p>
  <p><a href="/">TOPへ戻る</a></p>

  <!-- Socket.IO クライアント本体とチャット制御JS -->
  <script src="/socket.io/socket.io.js"></script>
  <script src="/chat/chat.js"></script>
</body>
</html>
```

#### ② `public/chat/chat.js`（シングルトン接続・接続状態表示）
```javascript
(() => {
  const statusEl = document.getElementById('connection-status');
  const socket = io();

  socket.on('connect', () => {
    if (statusEl) statusEl.textContent = `接続中 (ID: ${socket.id})`;
  });

  socket.on('disconnect', (reason) => {
    if (statusEl) statusEl.textContent = `切断されました (${reason})`;
  });
})();
```

#### ③ `src/apps/chat/chatController.ts` & `src/apps/chat/chatRouter.ts`
```typescript
// src/apps/chat/chatController.ts
import { Request, Response, NextFunction } from 'express';

export const renderChatPage = (_req: Request, res: Response, next: NextFunction): void => {
  try {
    res.render('chat/index', { title: 'リアルタイムチャット' });
  } catch (err) {
    next(err);
  }
};
```

```typescript
// src/apps/chat/chatRouter.ts
import { Router } from 'express';
import { renderChatPage } from './chatController';

export const chatPageRouter = Router();
chatPageRouter.get('/', renderChatPage);
```

#### ④ `src/apps/chat/chatService.ts`（Socket.IO 初期化と接続ログ）
```typescript
import { Server as HttpServer } from 'http';
import { Server } from 'socket.io';

export const initChatSocket = (httpServer: HttpServer): Server => {
  const io = new Server(httpServer);

  io.on('connection', (socket) => {
    console.log(`[chat] client connected: ${socket.id}`);

    socket.on('disconnect', (reason) => {
      console.log(`[chat] client disconnected: ${socket.id} (${reason})`);
    });
  });

  return io;
};
```

#### ⑤ 起動ファイル統合（`local.ts` / `index.ts`）
* **注意**: `app.use('/chat', chatPageRouter)` は**既存の 404 ハンドラーより手前**に登録する[cite: 5]。
* 既存の `app.listen(PORT, ...)` を削除し、以下のように `http.createServer(app)` へ一本化して二重待機を防ぐ[cite: 5]。
```typescript
import http from 'http';
import { app } from './index'; // 既存構成に合わせて調整
import { initChatSocket } from './src/apps/chat/chatService';

const PORT = Number(process.env.PORT) || 3000;
const httpServer = http.createServer(app);
initChatSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
```

### 5. コマンドと実行場所
実行場所：プロジェクトルートディレクトリ
```bash
# 1. 既存アプリの起動確認（package.json の dev スクリプト名に合わせる）
npm run dev
# （ブラウザで TOP / TODO / AI質問 を確認後、Ctrl+C で停止）

# 2. 作業ブランチ作成
git status
git checkout -b feature/realtime-chat

# 3. socket.io のインストール（TypeScript型定義は socket.io 本体に含まれる）
npm install socket.io

# 4. サーバー起動
npm run dev
```

### 6. 確認操作と期待結果
ブラウザで `http://localhost:3000/chat` を開く[cite: 4]。
* **期待結果1**: 画面に「リアルタイムチャット」と「接続中 (ID: xxxxx)」が表示される。
* **期待結果2**: サーバー側のターミナルに `[chat] client connected: xxxxx` が出力される。
* **期待結果3**: ブラウザのタブを閉じると、ターミナルに `[chat] client disconnected: xxxxx` が出力される。
* **期待結果4**: 既存の `/`（TOP）、`/todo` 等が引き続きエラーなく表示される[cite: 4]。

### 7. つまずいたときの切り分け
* **`Error: listen EADDRINUSE: address already in use :::3000` が出る**:
  * 既存ファイル側（`index.ts` 等）に `app.listen` が残っているか、裏で古い Node プロセスが生きている。`index.ts` 内の `app.listen` を検索し、`local.ts` の `httpServer.listen` のみで起動するよう修正する[cite: 5]。
* **ブラウザコンソールで `GET /socket.io/socket.io.js 404` になる**:
  * `initChatSocket(httpServer)` に渡している `httpServer` と、実際に `.listen()` しているサーバーインスタンスが別物になっている。同一の `httpServer` インスタンスを使うこと[cite: 5]。
* **`GET /chat` が 404 になる**:
  * `app.use('/chat', chatPageRouter)` の登録位置が、既存の 404 ハンドラーより後ろになっていないか確認する[cite: 5]。

---

## 工程 B：検証用NeonへのSQL適用、Modelでの投稿保存と最新20件取得

### 1. 目的
* 検証用 Neon DB に `chat_messages` テーブルとインデックスを作成する[cite: 4, 5]。
* `chatModel.ts` を実装し、パラメータ化 SQL によるメッセージ保存と「最新20件を古い順（昇順）に並べて取得する処理」を単体で検証する[cite: 4, 5]。

### 2. 対応する REQ / DES
* `REQ-CHAT-004`, `REQ-CHAT-005`, `REQ-CHAT-011`[cite: 4]
* `DES-CHAT-004`, `DES-CHAT-005`, `DES-CHAT-010`[cite: 5]

### 3. 変更・新規作成ファイル
* **新規作成**:
  * `sql/chat/040_create_chat_messages.sql`
  * `src/apps/chat/chatModel.ts`
* **変更**:
  * `src/apps/chat/chatController.ts`（初期表示時に最新20件を取得して EJS へ渡す）
  * `views/chat/index.ejs`（初期履歴20件を `<%= ... %>` で描画）[cite: 5]

### 4. 追加・変更する処理（最小実装例）

#### ① `sql/chat/040_create_chat_messages.sql`
```sql
CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  room_id VARCHAR(50) NOT NULL DEFAULT 'default',
  username VARCHAR(20) NOT NULL CHECK (char_length(trim(username)) >= 1),
  comment VARCHAR(200) NOT NULL CHECK (char_length(trim(comment)) >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_created_id
  ON chat_messages (room_id, created_at DESC, id DESC);
```

#### ② `src/apps/chat/chatModel.ts`（既存 DB 接続モジュールを再利用）
* **注意**: `pool` のインポート元は `src/apps/todo/todoModel.ts` と同じ既存モジュールを指定すること（`.env` の `DATABASE_URL` / `DATABASE_URL_POOLED` を既存コードと同じ方法で利用する）。
```typescript
// 例: 既存TODOモデルと同じDB接続モジュールをインポートする（パスは工程0で確認）
import { pool } from '../../db';

export interface ChatMessage {
  id: number;
  room_id: string;
  username: string;
  comment: string;
  created_at: string;
}

export const insertChatMessage = async (
  roomId: string,
  username: string,
  comment: string
): Promise<ChatMessage> => {
  const sql = `
    INSERT INTO chat_messages (room_id, username, comment)
    VALUES ($1, $2, $3)
    RETURNING id, room_id, username, comment, created_at
  `;
  const result = await pool.query<ChatMessage>(sql, [roomId, username, comment]);
  return result.rows[0];
};

export const findLatestChatMessages = async (
  roomId: string,
  limit = 20
): Promise<ChatMessage[]> => {
  const sql = `
    SELECT id, room_id, username, comment, created_at
    FROM (
      SELECT id, room_id, username, comment, created_at
      FROM chat_messages
      WHERE room_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT $2
    ) AS recent_messages
    ORDER BY created_at ASC, id ASC
  `;
  const result = await pool.query<ChatMessage>(sql, [roomId, limit]);
  return result.rows;
};
```

#### ③ `views/chat/index.ejs`（初期履歴リストの追加）
```html
<ul id="message-list">
  <% messages.forEach((msg) => { %>
    <li data-message-id="<%= msg.id %>">
      <strong><%= msg.username %></strong>: <%= msg.comment %>
    </li>
  <% }) %>
</ul>
```

### 5. コマンドと実行場所
実行場所：プロジェクトルートディレクトリ
```bash
# 1. .env が読み込まれる状態で検証用 Neon DB に SQL を適用する
# （psql が入っている場合、または既存のマイグレーションスクリプトを利用）
npx dotenv-cli -- psql "$DATABASE_URL" -f sql/chat/040_create_chat_messages.sql
# ※ psql がない場合は Neon Console の SQL Editor で 040_create_chat_messages.sql の内容を実行する

# 2. サーバーを起動して初期表示エラーがないか確認
npm run dev
```

### 6. 確認操作と期待結果
検証用 Neon DB にテスト用ダミーデータを25件投入（SQL Editor 等で連番データを作成）した状態で `http://localhost:3000/chat` を開く[cite: 4]。
* **期待結果1**: 画面上に25件のうち **最新の20件（6件目〜25件目）のみ** が表示される。
* **期待結果2**: 表示順序が上から下へ **古い順 → 新しい順（6件目が一番上、25件目が一番下）** になっている。
* **期待結果3**: テストデータに `<script>alert('xss')</script>` を含めた場合、アラートは実行されず文字列そのまま画面に表示される[cite: 4]。

### 7. つまずいたときの切り分け
* **`relation "chat_messages" does not exist` が出る**:
  * アプリが参照している `.env` の接続先 DB と、SQL を実行した Neon ブランチ／DB が異なっている。`.env` 内の `DATABASE_URL` / `DATABASE_URL_POOLED` のホスト名を確認し、同じ DB に対して DDL を実行する。
* **`sslmode` や接続エラーが出る**:
  * 新規に `pg.Pool` を作っていないか確認する。必ず既存 TODO アプリが使っている DB 接続インスタンスを再利用すること。

---

## 工程 C：投稿フォーム、サーバー検証、保存後の同一ルーム配信、2タブでの確認

### 1. 目的
* チャット画面にユーザー名・コメント入力フォームを実装し、クライアントおよびサーバー側で入力検証（型・前後空白トリム・文字数制限）を行う[cite: 4, 5]。
* 検証通過後に DB へ保存し、Socket.IO で同一ルームの全クライアントへリアルタイム配信する仕組みを完成させ、2つのブラウザタブ間で即時反映を確認する[cite: 4, 5]。

### 2. 対応する REQ / DES
* `REQ-CHAT-002`, `REQ-CHAT-003`, `REQ-CHAT-009`, `REQ-CHAT-011`[cite: 4]
* `DES-CHAT-002`, `DES-CHAT-003`, `DES-CHAT-008`, `DES-CHAT-010`[cite: 5]

### 3. 変更・新規作成ファイル
* **変更**:
  * `src/apps/chat/chatService.ts`（入力バリデータ、`chat:join` によるルーム参加、`chat:send` 受信・DB保存・`io.to(roomId).emit('chat:message', ...)`）
  * `views/chat/index.ejs`（投稿フォームとエラー表示領域の追加）
  * `public/chat/chat.js`（フォーム送信処理、`textContent` を用いた安全な DOM 追加、重複IDチェック）[cite: 5]

### 4. 追加・変更する処理（最小実装例）

#### ① `src/apps/chat/chatService.ts`（バリデーションと保存・配信）
```typescript
import { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { insertChatMessage } from './chatModel';

const DEFAULT_ROOM = 'default';
const MAX_USERNAME_LENGTH = 20;
const MAX_COMMENT_LENGTH = 200;

export const validateMessageInput = (
  username: unknown,
  comment: unknown
): { ok: true; username: string; comment: string } | { ok: false; message: string } => {
  if (typeof username !== 'string' || typeof comment !== 'string') {
    return { ok: false, message: '入力形式が不正です。' };
  }
  const trimmedUser = username.trim();
  const trimmedComment = comment.trim();

  if (trimmedUser.length === 0) {
    return { ok: false, message: 'ユーザー名を入力してください。' };
  }
  if (trimmedComment.length === 0) {
    return { ok: false, message: 'コメントを入力してください。' };
  }
  if ([...trimmedUser].length > MAX_USERNAME_LENGTH) {
    return { ok: false, message: `ユーザー名は${MAX_USERNAME_LENGTH}文字以内で入力してください。` };
  }
  if ([...trimmedComment].length > MAX_COMMENT_LENGTH) {
    return { ok: false, message: `コメントは${MAX_COMMENT_LENGTH}文字以内で入力してください。` };
  }
  return { ok: true, username: trimmedUser, comment: trimmedComment };
};

export const initChatSocket = (httpServer: HttpServer): Server => {
  const io = new Server(httpServer);

  io.on('connection', (socket) => {
    socket.on('chat:join', (_payload, ack) => {
      socket.join(DEFAULT_ROOM);
      socket.data.joinedRoom = DEFAULT_ROOM;
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('chat:send', async (payload, ack) => {
      try {
        if (socket.data.joinedRoom !== DEFAULT_ROOM) {
          if (typeof ack === 'function') ack({ ok: false, message: 'ルームに入室していません。' });
          return;
        }
        const validated = validateMessageInput(payload?.username, payload?.comment);
        if (!validated.ok) {
          if (typeof ack === 'function') ack({ ok: false, message: validated.message });
          return;
        }
        const saved = await insertChatMessage(DEFAULT_ROOM, validated.username, validated.comment);
        io.to(DEFAULT_ROOM).emit('chat:message', saved);
        if (typeof ack === 'function') ack({ ok: true, messageId: saved.id });
      } catch (err) {
        console.error('[chat] chat:send error:', err);
        if (typeof ack === 'function') {
          ack({ ok: false, message: 'メッセージの送信に失敗しました。時間をおいて再度お試しください。' });
        }
      }
    });
  });

  return io;
};
```

#### ② `public/chat/chat.js`（`textContent` による XSS 安全描画と送信制御）
```javascript
(() => {
  const form = document.getElementById('chat-form');
  const usernameInput = document.getElementById('username-input');
  const commentInput = document.getElementById('comment-input');
  const messageList = document.getElementById('message-list');
  const errorBox = document.getElementById('chat-error');
  const renderedIds = new Set(
    Array.from(messageList?.querySelectorAll('li[data-message-id]') || []).map((el) =>
      Number(el.dataset.messageId)
    )
  );

  const showError = (msg) => {
    if (errorBox) errorBox.textContent = msg || '';
  };

  const appendMessage = (msg) => {
    if (!messageList || renderedIds.has(Number(msg.id))) return;
    renderedIds.add(Number(msg.id));

    const li = document.createElement('li');
    li.dataset.messageId = String(msg.id);

    const strong = document.createElement('strong');
    strong.textContent = msg.username;

    const text = document.createTextNode(`: ${msg.comment}`);
    li.appendChild(strong);
    li.appendChild(text);
    messageList.appendChild(li);
  };

  const socket = io();

  socket.on('connect', () => {
    socket.emit('chat:join', { roomId: 'default' });
  });

  socket.on('chat:message', (msg) => {
    appendMessage(msg);
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    showError('');
    const username = usernameInput.value;
    const comment = commentInput.value;

    socket.emit('chat:send', { username, comment }, (res) => {
      if (!res?.ok) {
        showError(res?.message || '送信に失敗しました。');
        return;
      }
      commentInput.value = '';
    });
  });
})();
```

### 5. コマンドと実行場所
実行場所：プロジェクトルートディレクトリ
```bash
npm run dev
```

### 6. 確認操作と期待結果
1. ブラウザで `http://localhost:3000/chat` を **2つのタブ（タブA・タブB）** で開く。
2. タブAでユーザー名 `太郎`、コメント `こんにちは` を入力して送信する。
   * **期待結果1**: タブA・タブBの双方にリロードなしで即座に `太郎: こんにちは` が表示される。
   * **期待結果2**: タブAのコメント欄は空になり、ユーザー名欄は `太郎` のまま保持される。
   * **期待結果3**: Neon DB の `chat_messages` テーブルに1行追加されている。
3. タブAで空白のみ `"   "` や201文字以上のコメントを送信する。
   * **期待結果4**: 送信が拒否され画面にエラーメッセージが表示される（コメント欄は消えない）。
4. タブAでコメントに `<img src=x onerror=alert(1)>` を入力して送信する。
   * **期待結果5**: スクリプトが実行されず、文字列そのまま表示される[cite: 4]。

### 7. つまずいたときの切り分け
* **送信しても他タブに届かない**:
  * サーバー側で `chat:join` を受け取る前に `chat:send` が呼ばれていないか、または `socket.join(DEFAULT_ROOM)` のルーム名と `io.to(DEFAULT_ROOM).emit(...)` のルーム名が一致しているか確認する。
* **同じメッセージが2重に表示される**:
  * `connect` イベントのたびに `socket.on('chat:message', ...)` を登録していないか確認する（リスナー登録は `io()` 初期化直後に1回だけ書く）[cite: 5]。

---

## 工程 D：5人制限、切断時の席解放、再入室と履歴同期、画面への例外表示

### 1. 目的
* 1ルーム最大5名の定員制御と、6人目のアクセス時の画面・API・Socket 遮断を実装する[cite: 4, 5]。
* 切断時の即時席解放、再接続時の自動再入室＋最新20件の履歴同期（取得中の新着メッセージの ID マージ）、および DB/通信障害時のユーザーフレンドリーなエラー表示を完成させる[cite: 4, 5]。

### 2. 対応する REQ / DES
* `REQ-CHAT-005`, `REQ-CHAT-007`, `REQ-CHAT-008`, `REQ-CHAT-010`[cite: 4]
* `DES-CHAT-001`, `DES-CHAT-005`, `DES-CHAT-007`, `DES-CHAT-009`, `DES-CHAT-011`[cite: 5]

### 3. 変更・新規作成ファイル
* **新規作成**:
  * `sql/chat/041_create_chat_room_members.sql`（共有定員・席管理テーブル DDL）
* **変更**:
  * `src/apps/chat/chatModel.ts`（席の原子的確保・解放・有効人数カウント・期限切れ回収クエリ追加）
  * `src/apps/chat/chatController.ts`（`GET /chat` 満席判定分岐、および参加資格トークン検証付き `GET /api/chat/messages` 追加）
  * `src/apps/chat/chatRouter.ts`（`/api/chat/messages` ルート追加）
  * `src/apps/chat/chatService.ts`（`chat:join` 原子的席確保、`chat:heartbeat` TTL延長、`disconnect` 席解放）
  * `views/chat/index.ejs`（`isFull` が `true` の場合は履歴・フォームを出力せず満席案内＋再読み込みボタンのみ表示）
  * `public/chat/chat.js`（再接続時の再入室＋履歴API取得＆IDマージ統合、15秒ハートビート、切断・エラー表示）[cite: 5]

### 4. 追加・変更する処理（最小実装例）

#### ① `sql/chat/041_create_chat_room_members.sql`
```sql
CREATE TABLE IF NOT EXISTS chat_room_members (
  member_token VARCHAR(64) PRIMARY KEY,
  room_id VARCHAR(50) NOT NULL DEFAULT 'default',
  socket_id VARCHAR(64) NOT NULL,
  instance_id VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_room_members_room_expires
  ON chat_room_members (room_id, expires_at);
```

#### ② `src/apps/chat/chatModel.ts`（PostgreSQL トランザクションによる原子的席確保）
```typescript
import crypto from 'crypto';
import { pool } from '../../db';

const ROOM_CAPACITY = 5;
const TTL_SECONDS = 45;

export const countActiveMembers = async (roomId: string): Promise<number> => {
  const res = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM chat_room_members WHERE room_id = $1 AND expires_at > NOW()`,
    [roomId]
  );
  return Number(res.rows[0]?.count ?? 0);
};

export const acquireRoomSeat = async (
  roomId: string,
  socketId: string,
  instanceId: string
): Promise<{ ok: true; memberToken: string } | { ok: false; reason: 'ROOM_FULL' }> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // ルーム単位のアドバイザリロックで同時入室を直列化（6人目すり抜け防止）
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`chat_room_${roomId}`]);
    await client.query(`DELETE FROM chat_room_members WHERE room_id = $1 AND expires_at <= NOW()`, [roomId]);

    const countRes = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM chat_room_members WHERE room_id = $1`,
      [roomId]
    );
    if (Number(countRes.rows[0].count) >= ROOM_CAPACITY) {
      await client.query('COMMIT');
      return { ok: false, reason: 'ROOM_FULL' };
    }

    const memberToken = crypto.randomBytes(24).toString('hex');
    await client.query(
      `INSERT INTO chat_room_members (member_token, room_id, socket_id, instance_id, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + ($5 || ' seconds')::interval)`,
      [memberToken, roomId, socketId, instanceId, String(TTL_SECONDS)]
    );
    await client.query('COMMIT');
    return { ok: true, memberToken };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

export const releaseRoomSeatBySocket = async (socketId: string): Promise<void> => {
  await pool.query(`DELETE FROM chat_room_members WHERE socket_id = $1`, [socketId]);
};

export const refreshMemberHeartbeat = async (memberToken: string): Promise<boolean> => {
  const res = await pool.query(
    `UPDATE chat_room_members
     SET expires_at = NOW() + ($2 || ' seconds')::interval
     WHERE member_token = $1 AND expires_at > NOW()`,
    [memberToken, String(TTL_SECONDS)]
  );
  return (res.rowCount ?? 0) > 0;
};

export const isValidMemberToken = async (roomId: string, memberToken: string): Promise<boolean> => {
  const res = await pool.query(
    `SELECT 1 FROM chat_room_members WHERE room_id = $1 AND member_token = $2 AND expires_at > NOW()`,
    [roomId, memberToken]
  );
  return (res.rowCount ?? 0) > 0;
};
```

#### ③ `views/chat/index.ejs`（満席時と通常時の分岐）
```html
<% if (isFull) { %>
  <div id="full-notice">
    <p>現在チャットルームは満席（定員5名）のため入室できません。時間をおいて再度アクセスしてください。</p>
    <button type="button" onclick="location.reload()">再読み込み</button>
  </div>
<% } else { %>
  <!-- チャット履歴・入力フォームを表示（満席時はDOM自体を出力しない） -->
  <p id="connection-status">接続待機中...</p>
  <p id="chat-error" role="alert"></p>
  <ul id="message-list">
    <% messages.forEach((msg) => { %>
      <li data-message-id="<%= msg.id %>">
        <strong><%= msg.username %></strong>: <%= msg.comment %>
      </li>
    <% }) %>
  </ul>
  <form id="chat-form">
    <input id="username-input" type="text" maxlength="20" placeholder="ユーザー名" required />
    <input id="comment-input" type="text" maxlength="200" placeholder="コメント" required />
    <button type="submit">送信</button>
  </form>
  <script src="/socket.io/socket.io.js"></script>
  <script src="/chat/chat.js"></script>
<% } %>
```

#### ④ `public/chat/chat.js`（再接続時の履歴同期と ID 重複排除統合）
```javascript
// connect イベント内での再入室＋履歴同期（リスナーは外側に1度だけ定義）
let memberToken = null;
const messageMap = new Map(); // id -> msg オブジェクトを保持

const renderAllMessagesSorted = () => {
  const sorted = Array.from(messageMap.values())
    .sort((a, b) => Number(a.id) - Number(b.id))
    .slice(-20);
  messageList.textContent = '';
  sorted.forEach((msg) => {
    const li = document.createElement('li');
    li.dataset.messageId = String(msg.id);
    const strong = document.createElement('strong');
    strong.textContent = msg.username;
    li.appendChild(strong);
    li.appendChild(document.createTextNode(`: ${msg.comment}`));
    messageList.appendChild(li);
  });
};

const syncLatestMessages = async () => {
  if (!memberToken) return;
  const res = await fetch('/api/chat/messages', {
    headers: { 'X-Chat-Member-Token': memberToken },
  });
  if (!res.ok) throw new Error('履歴の同期に失敗しました。');
  const data = await res.json();
  // 取得中に chat:message で届いた新着も含めて ID で統合
  (data.messages || []).forEach((msg) => messageMap.set(Number(msg.id), msg));
  renderAllMessagesSorted();
};
```

### 5. コマンドと実行場所
実行場所：プロジェクトルートディレクトリ
```bash
# 1. 席管理テーブル DDL を検証用 Neon DB へ適用
npx dotenv-cli -- psql "$DATABASE_URL" -f sql/chat/041_create_chat_room_members.sql

# 2. サーバー起動
npm run dev
```

### 6. 確認操作と期待結果
1. **5人制限と6人目ブロック**:
   * ブラウザのシークレットウィンドウ／別ブラウザを **6つ** 開き、1〜5番目まで順に `/chat` へ入室する。
   * 6番目で `/chat` にアクセスする。
   * **期待結果1**: 6番目の画面には「現在チャットルームは満席（定員5名）のため入室できません…」のみが表示され、**会話履歴も入力フォームも一切表示されない**。
   * **期待結果2**: トークンなしで `curl -i http://localhost:3000/api/chat/messages` を実行すると **HTTP 403** が返る[cite: 4, 5]。
2. **切断時の席解放**:
   * 1〜5番目のうち1つのタブを閉じ、6番目の画面で「再読み込み」ボタンを押す。
   * **期待結果3**: 6番目が正常に入室でき、最新20件の履歴とフォームが表示される[cite: 4]。
3. **再入室と履歴同期**:
   * DevTools の Network タブで一時的に `Offline` に切り替えて切断状態にし、別タブからメッセージを2件投稿したあと、再び `Online` に戻す。
   * **期待結果4**: 自動再接続・再入室が行われ、オフライン中に投稿された2件を含む最新20件が重複なく時系列順に表示される[cite: 4]。
4. **DB障害時の例外処理**:
   * 一時的に無効な DB 接続設定等でエラーを発生させた際、Node プロセスが落ちず、画面にユーザーフレンドリーなエラーメッセージが表示される（接続文字列等の秘密情報は露出しない）[cite: 4]。

### 7. つまずいたときの切り分け
* **タブを閉じたのに6人目がすぐ入れない**:
  * サーバー側の `socket.on('disconnect', ...)` 内で `releaseRoomSeatBySocket(socket.id)` が呼ばれているか、また `await` して DB 削除完了を待っているか確認する。
* **再接続後にメッセージが重複する／消える**:
  * `messageMap` への格納時に `Number(msg.id)` で型を統一しているか確認する（DBの `BIGSERIAL` が文字列で返る場合、`105` と `"105"` が別キー扱いになるため必ず `Number()` で正規化する）。

---

## 工程 E：複数インスタンス向け同期と共有定員管理、異なる2台での確認、既存機能の回帰確認

### 1. 目的
* 複数インスタンス環境（`PORT=3001` と `PORT=3002` の2プロセス起動）で、異なるサーバーに接続したユーザー間のメッセージ同期と、全台合計で1ルーム5名の定員保証を確認する[cite: 4, 5]。
* 既存機能（TOP・TODO・AI質問・404・共通エラーハンドラー）の回帰テストを実施し、改修完了とする[cite: 4, 5]。

### 2. 対応する REQ / DES
* `REQ-CHAT-006`, `REQ-CHAT-007`, `REQ-CHAT-012`[cite: 4]
* `DES-CHAT-006`, `DES-CHAT-012`[cite: 5]

### 3. 変更・新規作成ファイル
* **変更**:
  * `package.json`（Redis Adapter を使う場合は `@socket.io/redis-adapter` `redis` を追加）
  * `src/apps/chat/chatService.ts`（`REDIS_URL` 設定時の Redis Adapter アタッチ処理追加）
  * `public/chat/chat.js`（`REDIS_URL` 未設定の DB 同期フォールバック環境でも動作するよう、フォールバック時の3秒差分同期または接続状態連携を確認）[cite: 5]

### 4. 追加・変更する処理（最小実装例）

#### ① `src/apps/chat/chatService.ts`（`REDIS_URL` 有無による自動切替）
* **注意**: `REDIS_URL` はサーバー環境変数からのみ読み込み、クライアントへは一切渡さない[cite: 4, 5]。
```typescript
import { createClient } from 'redis';
import { createAdapter } from '@socket.io/redis-adapter';

// initChatSocket 内で REDIS_URL が存在する場合のみ Adapter を有効化
if (process.env.REDIS_URL) {
  const pubClient = createClient({ url: process.env.REDIS_URL });
  const subClient = pubClient.duplicate();
  await Promise.all([pubClient.connect(), subClient.connect()]);
  io.adapter(createAdapter(pubClient, subClient));
  console.log('[chat] Redis Adapter enabled');
} else {
  console.log('[chat] Running in DB-backed single/polling mode');
}
```
※ Redis を用意できない検証環境では、`REDIS_URL` 未設定のまま `chatModel.ts`（工程Dで実装した PostgreSQL 共有テーブル `chat_room_members`）とクライアント側の定期同期（3秒間隔の `syncLatestMessages()`）により、2プロセス間の共有定員管理と履歴同期を動作させる[cite: 5]。

### 5. コマンドと実行場所
実行場所：プロジェクトルートディレクトリ（ターミナルを2つ開いて同時実行）

```bash
# 【ターミナル1】1台目インスタンスをポート 3001 で起動
PORT=3001 INSTANCE_ID=app-1 npm run dev

# 【ターミナル2】2台目インスタンスをポート 3002 で起動
PORT=3002 INSTANCE_ID=app-2 npm run dev
```
※ Windows PowerShell の場合は `$env:PORT=3001; $env:INSTANCE_ID="app-1"; npm run dev` を使用する。

### 6. 確認操作と期待結果

#### ① 異なる2台（`3001` と `3002`）での確認
1. ブラウザ1・2・3で `http://localhost:3001/chat` にアクセスして入室する（3名）。
2. ブラウザ4・5で `http://localhost:3002/chat` にアクセスして入室する（2名、合計5名）。
3. ブラウザ1（`3001` 接続）からメッセージを送信する。
   * **期待結果1**: ブラウザ4・5（`3002` 接続）の画面にもメッセージが表示される。
4. 5名参加中の状態で、ブラウザ6で `http://localhost:3001/chat`、ブラウザ7で `http://localhost:3002/chat` にアクセスする。
   * **期待結果2**: `3001` 側・`3002` 側ともに満席表示となり、履歴・フォームが表示されない。
5. ブラウザ1（`3001` 接続）を閉じ、ブラウザ7（`3002` 接続）を再読み込みする。
   * **期待結果3**: ブラウザ7が空き1枠に入室できる[cite: 4, 5]。

#### ② 既存機能の回帰確認（チェックリスト）
* **TOP 画面 (`GET /`)**: 正常に表示され、各機能へのリンクが機能する。
* **TODO 機能**: 一覧表示・追加・完了更新・削除が従来通り動作する。
* **AI 質問機能**: 質問送信と応答表示が従来通り動作する。
* **404 ハンドリング (`GET /non-existent-page`)**: 既存の 404 応答が返る。
* **共通エラーハンドリング**: 既存ルートのエラー処理が壊れていない。
* **秘密情報・XSS 最終点検**:
  * ブラウザの「ページのソースを表示」および DevTools の Network 応答に `DATABASE_URL` / `DATABASE_URL_POOLED` / `REDIS_URL` が含まれていないこと[cite: 4]。

### 7. つまずいたときの切り分け
* **`3001` から投稿したメッセージが `3002` に届かない**:
  * `REDIS_URL` を設定している場合は、両プロセスが同じ Redis サーバーに接続しているか起動ログ（`[chat] Redis Adapter enabled`）を確認する。
  * `REDIS_URL` 未設定（DB同期モード）の場合は、`public/chat/chat.js` の定期同期タイマーが稼働しているか DevTools の Network タブで `/api/chat/messages` リクエストを確認する[cite: 5]。
* **2台合わせて6人以上入れてしまう**:
  * 工程Dの `chat_room_members` テーブルを使わず、ローカル変数（`let count = 0` や `io.sockets.sockets.size`）で人数を数えている箇所が残っていないか確認する。必ず DB または Redis の共有ストア経由でカウントすること[cite: 5]。