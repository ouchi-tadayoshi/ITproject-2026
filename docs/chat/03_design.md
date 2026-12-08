# リアルタイムチャット機能 詳細設計書 (`docs/chat/03_design.md`)

## 1. 設計項目一覧と要件トレーサビリティ

要件定義書（`02_requirements.md`）で定義された `REQ-CHAT-001` 〜 `REQ-CHAT-012` に対応する詳細設計項目（`DES-CHAT-001` 〜 `DES-CHAT-012`）を以下に示す。

| 設計ID | 対応要件ID | 設計項目名 | 設計概要 |
| :--- | :--- | :--- | :--- |
| **DES-CHAT-001** | REQ-CHAT-001, REQ-CHAT-008 | ルーティングおよび初期画面・満席画面描画設計 | `GET /chat` へのアクセス時に共有ストア上の現在参加人数を判定し、5名未満なら履歴20件を含むチャット画面、5名以上なら履歴・フォームを除外した満席案内画面を `views/chat/index.ejs` で描画する。 |
| **DES-CHAT-002** | REQ-CHAT-002, REQ-CHAT-009 | クライアント入力制御およびフロントエンドUI設計 | ユーザー名（最大20文字想定）とコメント（最大200文字想定）の入力フォームを設け、送信前クライアント検証、送信後のコメント欄クリア（ユーザー名は保持）、およびエラーメッセージ領域への描画を制御する。 |
| **DES-CHAT-003** | REQ-CHAT-003, REQ-CHAT-007 | WebSocket 接続とルーム参加（入室）の分離設計 | Socket.IO の TCP/WS 接続確立（`connection`）とチャットルームへの席確保・入室（`chat:join`）を分離し、入室時に原子的な定員5名チェックと参加チケット発行を行う。 |
| **DES-CHAT-004** | REQ-CHAT-004 | メッセージ永続化テーブルおよび SQL 設計 | Neon DB（PostgreSQL）に `chat_messages` テーブル（および必要に応じ `chat_room_members` テーブル）を定義し、パラメータ化クエリ（プレースホルダ `$1, $2...`）による安全な INSERT / SELECT を実装する。 |
| **DES-CHAT-005** | REQ-CHAT-005 | 最新20件取得・時系列整列および再接続時 ID 重複排除設計 | 初期表示および再接続時の `GET /api/chat/messages` 取得において、DB から最新20件を降順取得後に昇順へ反転表示し、取得処理中にブロードキャスト受信したメッセージとメッセージ ID ベースでマージ（重複排除・順序保証）する。 |
| **DES-CHAT-006** | REQ-CHAT-006, REQ-CHAT-007 | マルチインスタンス同期および共有定員管理設計 | 複数インスタンス環境では Redis Adapter（`REDIS_URL` 設定時）または DB ポーリング同期（フォールバック）を採用し、共有ストア（Redis または PostgreSQL）上で席の確保・解放・TTL回収を原子的（アトミック）に実行する。 |
| **DES-CHAT-007** | REQ-CHAT-008 | 6人目以降の画面・API・Socket 遮断設計 | 満席時の `GET /chat` 非表示化に加え、`GET /api/chat/messages` の参加資格トークン検証、および `chat:join` / `chat:send` 時のサーバー側席保有チェックにより、6人目の閲覧・受信・投稿を多層的に遮断する。 |
| **DES-CHAT-008** | REQ-CHAT-009 | サーバー側入力バリデーション設計 | HTTP API と Socket イベントの双方で共通のバリデーション関数を呼び出し、型チェック（`string`）、前後空白 `trim()`、空文字拒否、サロゲートペア考慮の文字数上限チェックを実施する。 |
| **DES-CHAT-009** | REQ-CHAT-010 | 例外処理・通信切断検知およびグローバルエラー連携設計 | HTTP 層は `next(err)` により既存のグローバルエラーハンドラーへ委譲し、Socket 層は各イベントハンドラ内の `try-catch` で捕捉してサーバーログ出力およびクライアントへの `chat:error` 通知を行う。 |
| **DES-CHAT-010** | REQ-CHAT-011 | 機密情報保護および XSS エスケープ設計 | `DATABASE_URL` / `DATABASE_URL_POOLED` / `REDIS_URL` をサーバープロセス内の環境変数に閉じ込め、EJS の `<%= ... %>` とクライアント JS の `document.createElement` + `textContent` のみで DOM を構築する。 |
| **DES-CHAT-011** | REQ-CHAT-003, REQ-CHAT-005 | クライアント再接続時のリスナー多重登録防止設計 | Socket インスタンスをシングルトンとして初期化し、イベントリスナー（`chat:message`, `chat:error`, `disconnect` 等）を初期化時に1度だけ登録する（`reconnect` ハンドラ内での再バインドを禁止する）。 |
| **DES-CHAT-012** | REQ-CHAT-012 | 既存アプリケーション統合およびルーティング優先順位設計 | 既存の TOP・TODO・AI質問・静的ファイル・404・エラーハンドラーの登録順序を維持したまま、404 ハンドラーより前に `/chat` と `/api/chat` をマウントする。 |

---

## 2. アーキテクチャ・ファイル構成とルーティング統合設計

### 2.1. モジュール構成と各層の責務（`DES-CHAT-001`, `DES-CHAT-012`）

既存 TODO アプリ（`src/apps/todo/`）のレイヤー分離に準拠し、以下のファイル配置および責務分担とする。

| 区分 | ファイルパス | 主な責務 |
| :--- | :--- | :--- |
| **ルーティング** | `src/apps/chat/chatRouter.ts` | ・画面表示ルート（`GET /chat`）および API ルート（`GET /api/chat/messages`, `GET /api/chat/status`）の定義<br>・Controller メソッドへのディスパッチおよび非同期例外の `next(err)` 転送 |
| **コントローラー** | `src/apps/chat/chatController.ts` | ・HTTP リクエストのヘッダ／クエリ抽出、参加資格トークンの検証<br>・`chatService` 呼び出し結果に応じた EJS レンダリング（通常画面／満席画面）または JSON レスポンス返却 |
| **サービス** | `src/apps/chat/chatService.ts` | ・入力バリデーション（型・トリム・文字数）の実行<br>・入室定員管理（席の確保・解放・TTL検証・参加チケット発行）<br>・Socket.IO イベントハンドリング（`chat:join`, `chat:send`, `chat:heartbeat`, `disconnect`）とルーム配信制御 |
| **モデル** | `src/apps/chat/chatModel.ts` | ・既存 DB 接続プールを利用したパラメータ化 SQL の実行<br>・`chat_messages` テーブルへのメッセージ保存・最新20件取得<br>・DB 方式採用時の `chat_room_members` テーブルに対する原子的席確保・解放・期限切れ回収 |
| **ビュー** | `views/chat/index.ejs` | ・サーバーから渡された `isFull` フラグに基づく画面分岐（満席案内表示 vs チャット本体表示）<br>・初期履歴20件の `<%= ... %>` エスケープ描画、参加チケット情報の安全な `data-*` 属性への出力、および `/chat/chat.js` の読み込み |
| **ブラウザJS** | `public/chat/chat.js` | ・Socket.IO クライアントのシングルトン初期化と `chat:join` 送信<br>・送信フォーム制御、DOM 安全描画（`textContent`）、再接続時の履歴再取得と ID 重複排除マージ<br>・定期ハートビート送信および通信エラー・満席通知の画面表示 |
| **DB定義SQL** | `sql/chat/040_create_chat_messages.sql` | ・`chat_messages` テーブル（およびマルチインスタンス DB 同期・席管理用 `chat_room_members` テーブル）とインデックスの DDL 定義 |
| **サーバー起動** | `index.ts` / `local.ts` | ・Express アプリケーションの `http.Server` インスタンス生成および Socket.IO サーバーのアタッチ<br>・`REDIS_URL` 有無に応じた Redis Adapter の初期化<br>・`express.static('public')` および `/chat`, `/api/chat` ルーターのマウント[cite: 2] |

### 2.2. 実 URL・ミドルウェア登録順と既存ハンドラーへの影響確認（`DES-CHAT-012`）

既存機能（TOP・TODO・AI質問・404・共通エラーハンドラー）を破壊しないよう、Express ミドルウェアおよびルーターは以下の順序で登録する。

1. **ボディパーサー・基本ミドルウェア**（既存：`express.json()`, `express.urlencoded()` 等）
2. **静的ファイル配信**（既存：`express.static('public')`）
   * 実 URL: `GET /chat/chat.js`（物理パス: `public/chat/chat.js`）、`GET /chat/chat.css`（任意追加時）
   * 既存の `public/` 配下アセットとディレクトリを分離（`public/chat/`）しているため名前衝突は発生しない[cite: 2]。
3. **既存機能ルーター**（既存：`/` TOP、`/todo` / `/api/todo` TODO、`/ai` / `/api/ai` AI質問）
4. **チャット機能ルーター（新規追加）**
   * 画面 URL: `app.use('/chat', chatPageRouter)` → 実 URL `GET /chat`
   * API URL: `app.use('/api/chat', chatApiRouter)` → 実 URL `GET /api/chat/messages`, `GET /api/chat/status`
5. **404 ハンドラー（既存・末尾付近）**
   * `/chat` および `/api/chat/*` を 404 ハンドラーより手前に登録するため、チャット関連ルートが誤って 404 になることはない。また、`/chat/unknown` のような未定義サブパスは従来通り既存の 404 ハンドラーへ到達する。
6. **共通エラーハンドラー（既存・最末尾）**
   * チャット用 HTTP コントローラー内で発生した予期せぬ例外は `next(err)` で既存の共通エラーハンドラーへ渡されるため、既存のエラー応答形式・ログ基盤をそのまま活用できる。

### 2.3. HTTP サーバーと Socket.IO の統合起動設計（`DES-CHAT-003`, `DES-CHAT-012`）

* **常時稼働環境（`local.ts` および Node.js サーバー起動時）**:
  * `const httpServer = http.createServer(app)` で Express アプリをラップし、`new Server(httpServer, { ... })` で Socket.IO を同一ポートにバインドする。`app.listen(...)` ではなく `httpServer.listen(...)` で起動する。
* **Vercel 等のサーバーレス環境（`index.ts` エクスポート時）**:
  * Express の `app` エクスポートはそのまま維持し、HTTP リクエスト処理（TOP / TODO / AI / `GET /chat` / `GET /api/chat/*`）が従来通り動作する構造を保つ（WebSocket 制約に関する前提は「8. 未確定事項と前提」参照）。

---

## 3. インターフェース仕様（HTTP API & Socket.IO イベント）

### 3.1. HTTP エンドポイント一覧（`DES-CHAT-001`, `DES-CHAT-005`, `DES-CHAT-007`）

| メソッド | パス | 認可・参加資格検証 | 正常応答 | エラー応答 |
| :--- | :--- | :--- | :--- | :--- |
| **GET** | `/chat` | 認証不要（既存アプリの認証有無確定後に調整）。<br>サーバー側で共有ストアの現在アクティブ人数を確認する。 | **HTTP 200 (HTML)**<br>・人数 < 5名: 履歴最新20件・一時入室トークン（`joinToken`）を埋め込んだチャット画面を返却。<br>・人数 ≥ 5名: 履歴データなし・フォーム非出力の満席案内画面を返却。 | **HTTP 500**<br>DB/Redis 障害時は `next(err)` により既存エラーハンドラーへ委譲[cite: 2]。 |
| **GET** | `/api/chat/messages` | **参加資格検証あり**:<br>リクエストヘッダ `X-Chat-Member-Token`（またはクエリ `token`）に含まれる入室済みメンバートークンが、共有ストア上の有効な5名枠内に登録済みかを検証する。 | **HTTP 200 (JSON)**<br>`{ "messages": [ { "id", "username", "comment", "createdAt" } ] }`（最新20件・昇順） | ・**HTTP 403**: 未入室・満席弾き・期限切れトークンの場合（`{ "error": "FULL_OR_UNAUTHORIZED", "message": "ルームへの参加資格がありません" }`）<br>・**HTTP 500**: DB障害時（`next(err)` 連携） |
| **GET** | `/api/chat/status` | 認証不要（ポーリングまたは満席画面からの空き確認用）。 | **HTTP 200 (JSON)**<br>`{ "activeCount": 3, "capacity": 5, "isFull": false }` | ・**HTTP 500**: 共有ストア障害時（`next(err)` 連携） |

> **HTTP 履歴取得時の参加資格検証方針**:
> 6人目以降のユーザーがブラウザの開発者ツールや `curl` 等で `GET /api/chat/messages` を直接呼び出して会話履歴を覗き見ることを防ぐため、Socket.IO の `chat:join` 成功時に発行した署名付き／ランダムな `memberToken`（共有ストア上の席レコードと紐づく値）を HTTP ヘッダに付与させ、サーバー側で「現在有効な5席のいずれかに該当するか」を照合する。

### 3.2. Socket.IO イベント一覧（`DES-CHAT-003`, `DES-CHAT-005`, `DES-CHAT-007`, `DES-CHAT-009`）

**「接続（Connection）」と「ルーム参加（Join）」の区別**:
* **接続（`connection`）**: クライアントが Socket.IO ハンドシェイクを完了した状態。この段階ではまだチャットルーム（`room:default`）には `socket.join()` せず、メッセージ配信対象にも含めない。
* **ルーム参加（`chat:join`）**: クライアントが入室要求を送り、サーバー側で共有ストアの定員5名枠を原子的に確保できた場合にのみ `socket.join('room:default')` を実行し、正式な参加者として扱う。

| イベント名 | 送信元 → 受信先 | Payload（データ構造） | Ack（コールバック応答） | 失敗・異常時の挙動 |
| :--- | :--- | :--- | :--- | :--- |
| **`connection`** | Client → Server<br>（Socket.IO標準） | なし（ハンドシェイク情報） | なし | 接続エラー時はクライアント側 `connect_error` を発火し、画面に「通信エラーが発生しました」と表示。 |
| **`chat:join`** | Client → Server | `{ roomId: "default", joinToken?: string }` | `{ ok: true, memberToken: string, activeCount: number }`<br>または<br>`{ ok: false, code: "ROOM_FULL" \| "SERVER_ERROR", message: string }` | ・定員5名到達済みの場合は席を確保せず `{ ok: false, code: "ROOM_FULL" }` を返却し、`socket.disconnect(true)` で切断する。<br>・クライアントは満席 UI へ切り替える。 |
| **`chat:send`** | Client → Server | `{ username: string, comment: string }` | `{ ok: true, messageId: number }`<br>または<br>`{ ok: false, code: "VALIDATION_ERROR" \| "NOT_JOINED" \| "DB_ERROR", message: string }` | ・未入室ソケットからの送信は `NOT_JOINED` で拒否。<br>・入力不正時は `VALIDATION_ERROR` と具体的理由を返却（入力欄はクリアしない）。<br>・DB 保存失敗時は `DB_ERROR` を返しサーバーは継続稼働する。 |
| **`chat:message`** | Server → Room内全Client | `{ id: number, username: string, comment: string, createdAt: string }` | なし（ブロードキャスト配信） | 受信クライアントは既存 DOM のメッセージ ID と照合し、未描画の場合のみ末尾に追加する。 |
| **`chat:heartbeat`** | Client → Server | `{ memberToken: string }` | `{ ok: true }` または `{ ok: false, code: "SESSION_EXPIRED" }` | 15秒間隔で送信し共有ストアの TTL を延長する。`SESSION_EXPIRED` の場合はクライアント側で再入室フローを実行する。 |
| **`chat:error`** | Server → 対象Client | `{ code: string, message: string }` | なし | 非同期処理やシステム通知用の汎用エラー通知。クライアントは画面の通知バナーにメッセージを表示する。 |
| **`disconnect`** | Client / Server<br>（Socket.IO標準） | `reason: string` | なし | サーバー側は該当 `socket.id` に紐づく席を共有ストアから即座に解放する。クライアント側は切断通知を表示し自動再接続を待機する。 |

---

## 4. データベース設計（`DES-CHAT-004`, `DES-CHAT-005`）

### 4.1. テーブル定義

#### ① `chat_messages`（チャットメッセージ履歴テーブル）
投稿されたメッセージを永続化するテーブル。

| 列名 | データ型 | NULL制約 | デフォルト値 | 制約・備考 |
| :--- | :--- | :--- | :--- | :--- |
| **`id`** | `BIGSERIAL` | `NOT NULL` | 自動採番 | **PRIMARY KEY**。時系列順序の一意判定および重複排除キーとしても使用。 |
| **`room_id`** | `VARCHAR(50)` | `NOT NULL` | `'default'` | ルーム識別子。将来の複数ルーム拡張に対応可能な構造とする。 |
| **`username`** | `VARCHAR(20)` | `NOT NULL` | なし | 前後空白トリム済みのユーザー名。`CHECK (char_length(trim(username)) >= 1)` |
| **`comment`** | `VARCHAR(200)` | `NOT NULL` | なし | 前後空白トリム済みのコメント本文。`CHECK (char_length(trim(comment)) >= 1)` |
| **`created_at`** | `TIMESTAMPTZ` | `NOT NULL` | `CURRENT_TIMESTAMP` | 投稿日時（UTC基準のタイムスタンプ）。 |

* **インデックス設計**:
  * `idx_chat_messages_room_created_id ON chat_messages (room_id, created_at DESC, id DESC)`
  * ルームごとの最新20件検索をインデックススキャンのみで高速に実行するために付与する。

#### ② `chat_room_members`（共有定員・アクティブ参加者管理テーブル）
Redis 未使用時の複数インスタンス環境（および単一インスタンス環境での永続状態管理）において、全台合計5名の定員を原子的に制御するためのテーブル。

| 列名 | データ型 | NULL制約 | デフォルト値 | 制約・備考 |
| :--- | :--- | :--- | :--- | :--- |
| **`member_token`** | `VARCHAR(64)` | `NOT NULL` | なし | **PRIMARY KEY**。入室時に発行する一意な参加資格トークン。 |
| **`room_id`** | `VARCHAR(50)` | `NOT NULL` | `'default'` | 参加対象のルーム識別子。 |
| **`socket_id`** | `VARCHAR(64)` | `NOT NULL` | なし | 接続中の Socket.IO ソケットID。 |
| **`instance_id`** | `VARCHAR(64)` | `NOT NULL` | なし | 接続を受け付けたサーバープロセスの識別子（障害調査・切り分け用）。 |
| **`expires_at`** | `TIMESTAMPTZ` | `NOT NULL` | なし | セッション有効期限（現在時刻 + 45秒）。ハートビートごとに更新。 |
| **`joined_at`** | `TIMESTAMPTZ` | `NOT NULL` | `CURRENT_TIMESTAMP` | 入室日時。 |

* **インデックス設計**:
  * `idx_chat_room_members_room_expires ON chat_room_members (room_id, expires_at)`

### 4.2. パラメータ化クエリと最新20件の取得・表示方式

* **SQL インジェクション対策**:
  * すべてのクエリは `pg` ライブラリのプレースホルダ（`$1, $2, ...`）を用いたパラメータ化クエリで実行し、文字列結合による SQL 組み立てを一切禁止する。
* **メッセージ保存クエリ方針**:
  * `INSERT INTO chat_messages (room_id, username, comment) VALUES ($1, $2, $3) RETURNING id, room_id, username, comment, created_at` を使用し、DB が確定させた `id` と `created_at` をそのままブロードキャスト用オブジェクトに採用する。
* **ルームごとの最新20件抽出と古い順表示の方法**:
  * サブクエリで最新の20件を降順（新しい順）に絞り込んだ後、外側のクエリで昇順（古い順）に並べ替えて返却する。
  * 論理SQL構造:
```sql
SELECT id, username, comment, created_at
FROM (
  SELECT id, username, comment, created_at
  FROM chat_messages
  WHERE room_id = $1
  ORDER BY created_at DESC, id DESC
  LIMIT 20
) AS recent_messages
ORDER BY created_at ASC, id ASC;