# AI質問アプリ V2 実装手順書（Implementation Plan）

- **文書パス**: `docs/ai/v2/implementation-plan.md`
- **作成日**: 2026-12-01
- **参照ドキュメント**:
  - 要件定義書: `docs/ai/v2/requirements.md`（`REQ-V2-01` 〜 `REQ-V2-08`）
  - 基本設計書: `docs/ai/v2/design.md`（`DES-V2-01` 〜 `DES-V2-07`）
  - V1 関連資料: `docs/ai/01_request.md`, `docs/ai/02_requirements.md`
- **目的**: 学生が手順通りに実装・DB構築・結合テスト・提出までを安全に完遂するためのステップバイステップ実装ガイド

---

## 0. 作業前の注意事項（厳守事項）

1. **V1 および既存機能の保護**: V1（`src/apps/ai/*`, `views/ai/index.ejs`, `public/ai/ai.js`）および TODO アプリ（`src/apps/todo/*`）のファイルは原則として変更しないこと（`index.ts` へのルーター追加のみ最小限で行う）。
2. **秘密情報の管理**: Gemini API キー（`AI_API_KEY` または `GEMINI_API_KEY`）をソースコードや Git コミットに絶対に含めないこと。
3. **「要確認」マークの扱い**: 本手順書内で `【要確認】` と記載されたコマンドや SQL 方言は、自分のローカルリポジトリ内の実ファイル（`package.json`, `db.ts`, `sql/` 等）を確認してから実行すること。

---

## 1. 全体スケジュール（タスク一覧）

作業は以下の 5 フェーズ・全 11 タスクの順に上から実行します。前のタスクの「次へ進む条件」を満たすまで次のタスクへ進まないでください。

| フェーズ | タスクID | 作業内容 | 対応 REQ / DES |
| :--- | :--- | :--- | :--- |
| **Phase 1: 準備・疎通** | `TASK-V2-01` | 既存リポジトリ構造・起動方法・DB接続方式の確認 | `REQ-V2-07` / `DES-V2-01` |
| | `TASK-V2-02` | V1 および TOP・TODO の事前疎通確認と作業ブランチ作成 | `REQ-V2-07` / `DES-V2-01` |
| **Phase 2: DB・会話基盤API** | `TASK-V2-03` | V2 専用テーブル（会話・往復）の SQL 作成と適用 | `REQ-V2-01`〜`05` / `DES-V2-02` |
| | `TASK-V2-04` | V2 Model 層（会話作成・一覧・存在確認・往復取得・保存）の実装 | `REQ-V2-01`〜`05` / `DES-V2-01`, `DES-V2-02` |
| | `TASK-V2-05` | 会話作成・一覧・履歴取得 API と公開停止ミドルウェアの実装 | `REQ-V2-02`〜`05`, `08` / `DES-V2-04`, `DES-V2-07` |
| **Phase 3: 文脈付き送信** | `TASK-V2-06` | Gemini 連携 Service 層（直近5往復履歴取得・ロール組み立て）の実装 | `REQ-V2-01`, `03`, `06` / `DES-V2-05`, `DES-V2-06` |
| | `TASK-V2-07` | 質問送信エンドポイント（`POST .../turns`）の実装と curl 検証 | `REQ-V2-01`, `03`, `06` / `DES-V2-04`, `DES-V2-05`, `DES-V2-06` |
| **Phase 4: 画面実装** | `TASK-V2-08` | V2 画面テンプレート（`views/ai/v2/index.ejs`）の作成 | `REQ-V2-02`〜`05` / `DES-V2-03` |
| | `TASK-V2-09` | フロントエンド制御（`public/ai/v2/ai.js`）の作成（20往復表示・復元） | `REQ-V2-02`〜`06` / `DES-V2-03`, `DES-V2-06` |
| **Phase 5: テスト・提出** | `TASK-V2-10` | 総合テスト（正常系・異常系・混入防止・停止動作・回帰確認）の実施 | `REQ-V2-01`〜`08` / `DES-V2-01`〜`07` |
| | `TASK-V2-11` | テスト結果記録・公開停止状態の確認・コミットおよび提出 | `REQ-V2-07`, `08` / `DES-V2-07` |

---

## 2. Phase 1：V1の疎通確認とブランチ作成

### `TASK-V2-01`：既存リポジトリ構造・起動方法・DB/SDK仕様の確認

- **対応 REQ / DES**: `REQ-V2-07` / `DES-V2-01`, `DES-V2-02`
- **確認先ファイル**:
  - `package.json`（起動スクリプト、インストール済み AI SDK パッケージ）
  - `index.ts`（Express アプリ初期化、ルーターマウント方法、エラーハンドラ）
  - `db.ts`（使用中の DB ドライバ、クエリ実行関数、バインド変数構文）
  - `src/apps/ai/` 配下の全ファイル（V1 のモデル名・APIキー環境変数名）
  - `sql/README.md` および `sql/` 配下（SQL 適用方法とファイル連番ルール）
- **具体的な操作**:
  1. 上記ファイルをエディタで開き、以下を確認してメモに控える。
     - サーバー起動コマンド（例：`npm run dev` ※`package.json` の `scripts` を**【要確認】**）
     - 使用 AI SDK（V1要件定義書では `@google/genai`、モデル `gemini-2.5-flash`、環境変数 `AI_API_KEY` と記載されているが、実コードと一致するか**【要確認】**）
     - DB 種類（PostgreSQL / MySQL / SQLite のどれか）と `db.ts` のメソッド名（`query` / `execute` 等 **【要確認】**）
     - `sql/` 配下の既存 SQL ファイルの最新番号（`020_create_todo_tasks.sql` の次が `030` でよいか **【要確認】**）
- **期待する結果**:
  - サーバー起動コマンド、DB 接続インターフェース、V1 で使用中の Gemini SDK と環境変数名が正確に把握できていること。
- **次へ進む条件**:
  - `【要確認】` の4項目（起動コマンド・SDK/モデル/環境変数・DB方言・SQL配置パス）がすべて確認済みであること。

---

### `TASK-V2-02`：V1 および TOP・TODO の事前疎通確認と作業ブランチ作成

- **対応 REQ / DES**: `REQ-V2-07` / `DES-V2-01`
- **対象ファイル / コマンド**: Git リポジトリ、開発サーバー、`http://localhost:<PORT>/`（ポート番号は `index.ts` または `.env` で**【要確認】**）
- **具体的な操作**:
  1. 現在の Git ステータスを確認し、作業用ブランチを作成する（ブランチ命名規則がある場合は授業指示に従うこと **【要確認】**）。
     ```bash
     git status
     git checkout -b feature/ai-v2
     ```
  2. 開発サーバーを起動する（`package.json` で確認したコマンドを実行 **【要確認】**）。
     ```bash
     npm run dev
     ```
  3. ブラウザで以下の既存画面にアクセスし、V2 着手前の正常動作を確認する。
     - TOP 画面（例：`http://localhost:3000/` **【要確認】**）
     - TODO 画面（例：`http://localhost:3000/todo` **【要確認】**）：タスク一覧表示・追加が動くこと
     - AI 質問アプリ V1（例：`http://localhost:3000/ai`）：質問を1回送信し、Gemini から回答が返ること
- **期待する結果**:
  - `feature/ai-v2`（または指定ブランチ）に切り替わっており、未コミットの不要な差分がないこと。
  - TOP・TODO・AI V1 がすべてエラーなく正常動作していること。
- **次へ進む条件**:
  - 作業ブランチが作成され、既存機能（TOP・TODO・AI V1）の正常稼働が確認できたこと。

---

## 3. Phase 2：V2テーブル・会話作成・一覧・履歴API

### `TASK-V2-03`：V2 専用テーブル（会話・往復）の SQL 作成と適用

- **対応 REQ / DES**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05` / `DES-V2-02`
- **変更・新規作成ファイル**:
  - 新規：`sql/ai/030_create_ai_v2_tables.sql`（配置ディレクトリ・連番は `TASK-V2-01` の確認結果に合わせる **【要確認】**）
- **具体的な操作**:
  1. `sql/todo/020_create_todo_tasks.sql` の書き方（データ型・自動採番構文・文字コード指定）を参考に、V2 専用の 2 テーブルを作成する SQL を記述する。
     - 親テーブル：`ai_v2_conversations`（`id` PK, `title` NOT NULL, `created_at`, `updated_at`）
     - 子テーブル：`ai_v2_turns`（`id` PK, `conversation_id` FK -> `ai_v2_conversations(id) ON DELETE CASCADE`, `user_message` TEXT NOT NULL, `model_message` TEXT NOT NULL, `created_at`）
     - インデックス：`idx_ai_v2_turns_conversation_id_id`（`conversation_id, id`）
  2. `sql/README.md` に記載された手順で SQL をデータベースへ適用する（適用コマンドは環境により異なるため**【要確認】**）。
  3. DB クライアントまたは接続確認スクリプトで、`ai_v2_conversations` と `ai_v2_turns` の両テーブルが作成されていること、および既存の TODO テーブル等が影響を受けていないことを確認する。
- **期待する結果**:
  - `ai_v2_conversations` と `ai_v2_turns` がエラーなく作成され、外部キー制約とインデックスが有効になっていること。
- **次へ進む条件**:
  - DB 上に V2 専用 2 テーブルが存在し、`SELECT * FROM ai_v2_conversations;` および `SELECT * FROM ai_v2_turns;` が正常実行できること。

---

### `TASK-V2-04`：V2 Model 層の実装（DB 操作の分離）

- **対応 REQ / DES**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05` / `DES-V2-01`, `DES-V2-02`
- **新規作成ファイル**:
  - `src/apps/ai/v2/aiV2Model.ts`
- **具体的な操作**:
  1. `src/apps/todo/todoModel.ts` と `db.ts` の実装を参照し、同じ DB 接続ヘルパーを使用して以下の関数を `aiV2Model.ts` に実装する。
     - `createConversation(title: string)`: `ai_v2_conversations` へ 1 件 `INSERT` し、作成した会話レコードを返す。
     - `findAllConversations()`: `ORDER BY updated_at DESC, id DESC` で全会話一覧を取得する。
     - `findConversationById(id: number)`: 指定 `id` の会話を 1 件取得する（存在しない場合は `null` / `undefined`）。
     - `findRecentTurnsForDisplay(conversationId: number, limit = 20)`: `WHERE conversation_id = ? ORDER BY id DESC LIMIT 20` で取得後、配列を反転（`id ASC` の時系列順）して返す。
     - `findRecentTurnsForContext(conversationId: number, limit = 5)`: `WHERE conversation_id = ? ORDER BY id DESC LIMIT 5` で取得後、配列を反転（`id ASC` の時系列順）して返す。
     - `createTurnAndTouchConversation(conversationId: number, userMessage: string, modelMessage: string, newTitleIfDefault?: string)`: トランザクション内で `ai_v2_turns` へ 1 往復を `INSERT` し、`ai_v2_conversations.updated_at`（および初回タイトル）を `UPDATE` する。
  2. TypeScript の型チェック（`npx tsc --noEmit` **【要確認】**）を実行し、コンパイルエラーがないことを確認する。
- **期待する結果**:
  - すべての SQL クエリに `conversation_id` による絞り込みが組み込まれ、TypeScript の型エラーが 0 件であること。
- **次へ進む条件**:
  - `aiV2Model.ts` のビルド／型チェックが通り、並び順（一覧は更新降順、往復は取得後時系列昇順）が `DES-V2-02` と一致していること。

---

### `TASK-V2-05`：会話作成・一覧・履歴取得 API と公開停止ミドルウェアの実装

- **対応 REQ / DES**: `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`, `REQ-V2-08` / `DES-V2-01`, `DES-V2-04`, `DES-V2-07`
- **変更・新規作成ファイル**:
  - 新規：`src/apps/ai/v2/aiV2Controller.ts`
  - 新規：`src/apps/ai/v2/aiV2Router.ts`
  - 変更：`index.ts`（V2 ルーターのマウントのみ追加）
- **具体的な操作**:
  1. 公開停止制御ミドルウェア（`checkAiV2Enabled`）を実装する（環境変数名は授業の共通条件に合わせる。例：`process.env.AI_V2_ENABLED === 'false'` の場合に HTTP `503 Service Unavailable` を返却 **【要確認】**）。
  2. `aiV2Controller.ts` に以下のハンドラを実装する（この段階では `POST .../turns` は仮実装または次タスクで実装）。
     - `renderIndex`（`GET /ai/v2/`）：`views/ai/v2/index` をレンダリング（仮テンプレートでも可）
     - `getConversations`（`GET /api/ai/v2/conversations`）：会話一覧を `200 OK` で返却
     - `postConversation`（`POST /api/ai/v2/conversations`）：新規会話を作成し `201 Created` で返却（タイトル省略時は `'新しい会話'`）
     - `getTurns`（`GET /api/ai/v2/conversations/:id/turns`）：`:id` の正の整数チェック（不正なら `400`）、会話存在確認（なければ `404`）、直近 20 往復を `200 OK` で返却
  3. `aiV2Router.ts` にルートを定義し、`index.ts` に `/ai/v2` と `/api/ai/v2` をマウントする（既存の 404 ハンドラ・エラーハンドラより**前**に配置すること）。
  4. `curl` 等で会話作成（`POST /api/ai/v2/conversations`）→ 一覧取得（`GET /api/ai/v2/conversations`）→ 履歴取得（`GET /api/ai/v2/conversations/1/turns`）の動作確認を行う。
- **期待する結果**:
  - 会話の新規作成（`201`）、一覧取得（`200`）、空の履歴取得（`200`）、不正ID（`400`）、存在しないID（`404`）が期待通りに動作すること。
- **次へ進む条件**:
  - 会話管理 API（作成・一覧・履歴取得）の正常系・異常系が `curl` で確認できていること。

---

## 4. Phase 3：文脈付き送信と保存

### `TASK-V2-06`：Gemini 連携 Service 層の実装（直近5往復コンテキスト構築）

- **対応 REQ / DES**: `REQ-V2-01`, `REQ-V2-03`, `REQ-V2-06` / `DES-V2-05`, `DES-V2-06`
- **新規作成ファイル**:
  - `src/apps/ai/v2/aiV2Service.ts`
- **具体的な操作**:
  1. V1 の `src/apps/ai/aiService.ts` を確認し、同じ Gemini SDK（`@google/genai` 等）および環境変数（`AI_API_KEY` 等 **【要確認】**）の初期化方法を取り入れる。
  2. `sendTurnToConversation(conversationId: number, rawQuestion: string)` 関数を `DES-V2-05` の順序通りに実装する。
     - **手順1**：入力検証（`trim()` 後 1 文字以上・最大文字数以内、超過時は `400` 用エラー）と `findConversationById(conversationId)` による会話存在確認（不在時は `404` 用エラー）。
     - **手順2**：`findRecentTurnsForContext(conversationId, 5)` で**同じ会話の直近 5 往復**を時系列順（古い順）で取得。
     - **手順3**：Gemini API 用の `contents` 配列を組み立てる。
       - 過去の履歴（最大 5 往復）：各往復について `{ role: 'user', parts: [{ text: turn.user_message }] }`、`{ role: 'model', parts: [{ text: turn.model_message }] }` の順に追加。
       - 今回の質問：配列の最後に `{ role: 'user', parts: [{ text: trimmedQuestion }] }` を追加。
     - **手順4**：Gemini API を呼び出し、回答テキストを取得する（API 失敗・空応答時は例外を投げ、DB 保存へ進まない）。
     - **手順5**：`createTurnAndTouchConversation(...)` を呼び出し、1 往復を DB に保存する（初回往復かつタイトルが `'新しい会話'` の場合は質問先頭 30 文字等でタイトル更新 **【要確認】**）。
     - **手順6**：保存した `turn` と更新後の `conversation` を呼び出し元へ返す。
- **期待する結果**:
  - 直近 5 往復（最大 10 要素）＋今回の質問（1 要素）の計最大 11 要素のロール配列が正しく構築され、Gemini 呼び出し失敗時には DB に何も書き込まれないこと。
- **次へ進む条件**:
  - `aiV2Service.ts` が実装され、TypeScript の型エラーがないこと。

---

### `TASK-V2-07`：質問送信 API（`POST /api/ai/v2/conversations/:id/turns`）の実装と API 検証

- **対応 REQ / DES**: `REQ-V2-01`, `REQ-V2-03`, `REQ-V2-06` / `DES-V2-04`, `DES-V2-05`, `DES-V2-06`
- **変更ファイル**:
  - `src/apps/ai/v2/aiV2Controller.ts`
  - `src/apps/ai/v2/aiV2Router.ts`
- **具体的な操作**:
  1. `aiV2Controller.ts` に `postTurn` ハンドラを追加し、`POST /api/ai/v2/conversations/:id/turns` に紐づける。
     - 成功時：HTTP `201 Created` で `{ turn, conversation }` を返却。
     - 入力不正：HTTP `400 Bad Request`
     - 会話不在：HTTP `404 Not Found`
     - Gemini API エラー：HTTP `502` または `503`（統一エラー JSON `{ error: { code, message } }`）
     - その他例外：`next(err)` 連携または HTTP `500`
  2. `curl` コマンドで連続送信テストを実施する。
     - 会話 1 を作成し、1 通目「私の名前は田中です」を送信 → `201` 確認
     - 同じ会話 1 に 2 通目「私の名前は何ですか？」を送信 → 回答に「田中」が含まれること（文脈継続）を確認
     - 新たに会話 2 を作成し、「私の名前は何ですか？」を送信 → 会話 1 の「田中」が混入しないことを確認
- **期待する結果**:
  - 同一会話内での文脈継続（直近 5 往復参照）と、別会話へのコンテキスト非混入が API 単体で証明できること。
- **次へ進む条件**:
  - API レベルで文脈継続・別会話分離・201 応答・エラー応答がすべて期待通り動作していること。

---

## 5. Phase 4：画面実装

### `TASK-V2-08`：V2 画面テンプレート（`views/ai/v2/index.ejs`）の作成

- **対応 REQ / DES**: `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05` / `DES-V2-01`, `DES-V2-03`
- **新規作成ファイル**:
  - `views/ai/v2/index.ejs`
- **具体的な操作**:
  1. `views/ai/index.ejs` および `views/todo/index.ejs` のレイアウト・CSS 構成（共通ヘッダーやナビゲーションリンクの有無 **【要確認】**）を確認する。
  2. `DES-V2-03` に基づき、以下の要素を備えた `views/ai/v2/index.ejs` を作成する。
     - **左ペイン（会話一覧エリア）**：
       - 「＋ 新しい会話」ボタン（`id="new-conversation-btn"`）
       - 会話一覧コンテナ（`id="conversation-list"`）
     - **右ペイン（対話エリア）**：
       - 現在の会話タイトル表示（`id="current-conversation-title"`）
       - 履歴件数注記（例：「直近20往復まで表示します」）
       - 対話履歴表示コンテナ（`id="turns-container"`）
       - エラー通知バナー（`id="error-banner"`、初期は非表示）
       - 質問送信フォーム（`id="question-form"`）：テキストエリア（`id="question-input"`）、送信ボタン（`id="submit-btn"`）
     - スクリプト読み込み：`<script src="/ai/v2/ai.js" defer></script>`（`index.ts` の静的ファイル配信パス設定を**【要確認】**）
- **期待する結果**:
  - ブラウザで `http://localhost:<PORT>/ai/v2/` を開いた際、2ペイン構成の画面が崩れなく表示され、コンソールに 404 エラーが出ていないこと。
- **次へ進む条件**:
  - `/ai/v2/` の HTML レンダリングと `/ai/v2/ai.js` の読み込みが正常に行われること。

---

### `TASK-V2-09`：フロントエンド制御（`public/ai/v2/ai.js`）の実装

- **対応 REQ / DES**: `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`, `REQ-V2-06` / `DES-V2-03`, `DES-V2-06`
- **新規作成ファイル**:
  - `public/ai/v2/ai.js`
- **具体的な操作**:
  1. `public/ai/ai.js` の記述スタイルを参考に、以下の機能を `public/ai/v2/ai.js` に実装する。
     - **初期化・再読み込み時の復元（`REQ-V2-04`）**：
       - ページ読み込み時に `GET /api/ai/v2/conversations` を実行し、会話一覧を描画する。
       - URL クエリ `?conversationId=...` または `localStorage.getItem('ai_v2_active_conversation_id')` から前回の会話IDを取得し、一覧に存在すればその会話を自動選択して `GET /api/ai/v2/conversations/:id/turns` で直近 20 往復を描画する（なければ一覧先頭を選択）。
     - **新規会話作成（`REQ-V2-02`）**：
       - 「＋ 新しい会話」ボタン押下時に `POST /api/ai/v2/conversations` を呼び出し、一覧を再描画して新しい会話をアクティブ状態にする。
     - **会話切り替え（`REQ-V2-02`, `REQ-V2-03`）**：
       - 左ペインの会話クリック時に選択状態（ハイライト）と URL / `localStorage` を更新し、対象会話の `GET .../turns` を取得して右ペインを差し替える。
     - **質問送信と二重送信防止（`REQ-V2-01`, `REQ-V2-06`）**：
       - フォーム送信時にフロント側でも空文字チェックを行い、送信中は送信ボタンを `disabled` かつ「送信中...」に変更する。
       - `POST /api/ai/v2/conversations/:id/turns` 成功（`201`）時は、入力欄をクリアし、返却された 1 往復を画面に追加（または最新 20 往復を再描画）し、左ペインの会話一覧（タイトル・順序）を更新する。
       - エラー応答（`400` / `404` / `502` / `503` / `500`）時は、エラーバナーにメッセージを表示し、**入力欄のテキストを消さずに保持**してボタンを再有効化する。
     - **XSS 対策**：ユーザー質問・AI 回答の描画には必ず `textContent`（または適切なエスケープ）を使用し、`innerHTML` への生文字列挿入を行わないこと。
- **期待する結果**:
  - 画面操作だけで会話の新規作成・質問送信・追加質問・会話切り替え・再読み込み後の再開が一通りスムーズに動作すること。
- **次へ進む条件**:
  - ブラウザ上で基本シナリオ（新規作成 → 2往復質問 → 別会話作成 → 切り替え → ブラウザリロード復元）がエラーなく完了すること。

---

## 6. Phase 5：テストと提出

### `TASK-V2-10`：総合テストの実施と実測・判定の記録

- **対応 REQ / DES**: `REQ-V2-01` 〜 `REQ-V2-08` / `DES-V2-01` 〜 `DES-V2-07`
- **確認対象**: 画面（`/ai/v2/`）、API（`/api/ai/v2/*`）、既存機能（`/`, `/todo`, `/ai`）、DB テーブル
- **具体的な操作**:
  1. 下表のテストケース（`TEST-V2-01` 〜 `TEST-V2-10`）を上から順に実行する。
  2. 各テスト実行後、**「実測結果（学生記入欄）」**に実際に観測した HTTP ステータス・画面表示・挙動を記録し、**「判定（学生記入欄）」**に `OK` または `NG` を記入する。
  3. 1 件でも `NG` がある場合は原因を修正し、該当テストを再実施すること。

#### テスト実施・記録表（学生記録用）

| テストID | 観点 | テスト手順 | 期待する結果 | 実測結果（学生記入欄） | 判定（学生記入欄） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **TEST-V2-01** | **同じ会話での追加質問**<br>(`REQ-V2-01` / `DES-V2-05`) | 1. 新しい会話を作成する。<br>2. 1通目に「好きな果物はりんごです」と送信する。<br>3. 同じ会話で2通目に「私の好きな果物は何ですか？」と送信する。 | 2通目の回答に「りんご」が含まれ、前のやり取りを踏まえた応答が返る。DBの `ai_v2_turns` に2レコード保存される。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-02** | **コンテキスト上限（5往復）**<br>(`REQ-V2-01` / `DES-V2-05`) | 1. 同一会話で6往復以上の質問を行う（1往復目に固有の合言葉を入れ、その後5往復別の話題を続ける）。<br>2. 7往復目に「最初の合言葉は何ですか？」と質問する。 | 直近5往復（2〜6往復目）のみが Gemini に渡されるため、1往復目の合言葉は参照されない（エラーにならず応答する）。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-03** | **別会話への文脈混入防止**<br>(`REQ-V2-03` / `DES-V2-02`) | 1. 会話Aで「秘密の数字は9876です」と送信する。<br>2. 「＋ 新しい会話」で会話Bを作成し、「秘密の数字は何ですか？」と送信する。<br>3. 一覧から会話A・会話Bを交互に切り替える。 | 会話Bの回答に「9876」が混入しない。一覧切り替え時も各会話の履歴だけが正しく表示される。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-04** | **再読み込み後の再開と20往復表示**<br>(`REQ-V2-04`, `05` / `DES-V2-03`) | 1. 履歴がある会話を選択した状態でブラウザを再読み込み（F5）する。<br>2. 再読み込み後に追加質問を送信する。<br>（可能であれば21往復以上作成し表示件数も確認する） | 再読み込み後も保存済み会話一覧と選択中会話の履歴（直近20往復まで）が復元され、そのまま続きの質問ができる。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-05** | **不正入力・存在しないID**<br>(`REQ-V2-06` / `DES-V2-04`, `06`) | 1. 質問欄を空欄（またはスペースのみ）で送信する。<br>2. `curl` 等で `GET /api/ai/v2/conversations/abc/turns` および `POST /api/ai/v2/conversations/999999/turns` を実行する。 | 空欄送信はエラー表示され送信されない。不正ID（`abc`）は `400`、存在しないID（`999999`）は `404` が返りサーバーが落ちない。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-06** | **AI API 失敗時の動作**<br>(`REQ-V2-06` / `DES-V2-06`) | 1. `.env` の API キーを一時的に無効な値に変更しサーバーを再起動する。<br>2. V2 画面から質問を送信する。<br>3. DB の `ai_v2_turns` を確認する。（確認後 API キーを元に戻す） | `502` または `503` エラーとなり画面にエラーメッセージが表示される。入力欄の文は消えず、**DBに未完了の往復は保存されない**。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-07** | **DB 保存失敗時の動作**<br>(`REQ-V2-06` / `DES-V2-06`) | 1. DB 接続設定を一時的に誤った値にする（または DB を停止する）などして質問を送信する。（確認後設定を元に戻す） | `500` エラーとなり画面にエラーメッセージが表示され、サーバープロセスはクラッシュせず稼働を継続する。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-08** | **V1 および TOP・TODO への影響**<br>(`REQ-V2-07` / `DES-V2-01`) | 1. TOP 画面（`/`）を開く。<br>2. TODO 画面（`/todo`）でタスクの追加・完了切替・削除を行う。<br>3. AI V1 画面（`/ai`）で質問を送信する。 | TOP・TODO・AI V1 のすべてが V2 導入前と変わらず正常に動作する。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |
| **TEST-V2-09** | **V2 API 停止時の動作**<br>(`REQ-V2-08` / `DES-V2-07`) | 1. `.env` に停止フラグ（例：`AI_V2_ENABLED=false` **【要確認】**）を設定してサーバーを再起動する。<br>2. `GET /ai/v2/` および `POST /api/ai/v2/conversations` を実行する。<br>3. 同じ状態で `/todo` にアクセスする。 | V2 の画面・API は `503 Service Unavailable` で遮断され Gemini 呼び出しも発生しない。一方 `/todo` は正常動作する。 | *(実行後に記録)* | `[ ] OK / [ ] NG` |

- **期待する結果**:
  - `TEST-V2-01` 〜 `TEST-V2-09` のすべてで期待結果通りの挙動が確認され、判定欄がすべて `OK` になること。
- **次へ進む条件**:
  - 全テスト項目が `OK` であり、一時変更した `.env`（テスト用の誤った API キーや停止フラグ等）が提出用状態に正しく戻されていること。

---

### `TASK-V2-11`：テスト結果の整理・公開停止確認・コミットおよび提出

- **対応 REQ / DES**: `REQ-V2-07`, `REQ-V2-08` / `DES-V2-07`
- **確認・更新ファイル**:
  - `docs/ai/v2/implementation-plan.md`（本書のテスト記録欄）または `docs/ai/v2/04_test_results.md`（提出形式は授業指示を**【要確認】**）
  - `.env`（秘密情報が含まれていないか `.gitignore` を確認）
- **具体的な操作**:
  1. `git status` と `git diff` を実行し、以下を確認する。
     - `.env` や API キーなどの機密情報がステージング対象に含まれていないこと。
     - V1（`src/apps/ai/*.ts`）や TODO（`src/apps/todo/*`）に意図しない変更が入っていないこと。
  2. 変更ファイルをコミットする（コミットメッセージ規則・プッシュ先・PR作成要否は授業指示を**【要確認】**）。
     ```bash
     git add docs/ai/v2/ sql/ src/apps/ai/v2/ views/ai/v2/ public/ai/v2/ index.ts
     git commit -m "feat(ai-v2): AI質問アプリV2（履歴管理・マルチスレッド対話）を実装"
     ```
  3. **公開停止確認（授業の共通条件 `REQ-V2-08`）**：
     - 外部公開や評価が終わったタイミング、または授業の指示に従い、公開停止設定（`AI_V2_ENABLED=false` 等）またはサーバープロセス停止を実施する。
- **期待する結果**:
  - 必要なドキュメント・SQL・ソースコードがすべてクリーンにコミットされ、秘密情報漏洩や無関係なファイル変更がないこと。
- **完了条件（ゴール）**:
  - テスト記録済みのドキュメントとソースコードが提出完了しており、不要な外部公開状態が残っていないこと。