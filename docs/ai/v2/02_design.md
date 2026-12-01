# AI質問アプリ V2 基本設計書

- **文書パス**: `docs/ai/v2/design.md`
- **作成日**: 2026-12-01
- **参照要件定義書**: `docs/ai/v2/requirements.md`
- **参照V1資料**: `01_request.md`（AI質問機能 追加要望書）
- **対象システム**: 既存 Express / TypeScript プロジェクト内 AI質問アプリ V2
- **ステータス**: ドラフト（実コード・共通条件の確認待ち項目あり）

---

## 1. 設計概要・設計ID一覧

本設計書では、採用済みの要件定義書（`REQ-V2-01` 〜 `REQ-V2-08`）を実現するための画面・API・データベース・ファイル配置・質問送信シーケンス・例外および公開停止時の動作を定義する。  
すべての設計項目には `DES-V2-01` から連番で設計IDを付与し、対応する要件IDとのトレーサビリティを明示する。

| 設計ID | 設計項目名 | 対応要件ID | 概要 |
| :--- | :--- | :--- | :--- |
| **DES-V2-01** | ファイル・ディレクトリ構成とモジュール責務 | `REQ-V2-07` | V1 の構成（Router / Controller / Service・Model / Views / Public）に合わせつつ、V2 専用ディレクトリへ分離配置 |
| **DES-V2-02** | データベース設計（専用テーブル・キー・並び順） | `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05` | 会話テーブルと往復テーブルを V2 専用として分離し、主外部キー・インデックス・並び順を規定 |
| **DES-V2-03** | 画面設計（UIレイアウト・状態遷移・復元動作） | `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05` | `/ai/v2/` 画面の会話一覧ペイン・対話ペイン（直近20往復表示）・質問フォームおよび再読み込み復元仕様 |
| **DES-V2-04** | API設計（エンドポイント・メソッド・入出力仕様） | `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05` | 画面表示（`/ai/v2/`）、会話管理（`/api/ai/v2/conversations`）、往復実行（`/api/ai/v2/conversations/:id/turns`）の仕様 |
| **DES-V2-05** | 質問送信処理フロー（6ステップ実行順序） | `REQ-V2-01`, `REQ-V2-03`, `REQ-V2-04` | 入力と会話の存在確認 → 直近5往復取得 → ロール配列組み立て → Gemini呼び出し → 1往復保存 → 201応答の厳密な順序 |
| **DES-V2-06** | 失敗時（エラーハンドリング）の動作設計 | `REQ-V2-06`, `REQ-V2-07` | バリデーション失敗・存在しない会話ID・Gemini APIエラー・DB障害時の HTTP ステータス・ロールバック・画面表示 |
| **DES-V2-07** | 公開停止時の動作設計 | `REQ-V2-08` | 環境変数フラグ等による公開停止時の画面・APIレスポンス（`503`）およびプロセス停止運用 |

---

## 2. ファイル・ディレクトリ構成と責務（DES-V2-01）

- **対応要件ID**: `REQ-V2-07`（既存機能への非干渉）
- **配置方針**: 添付の V1 資料（`01_request.md`）で確認された `src/apps/ai/`、`views/ai/`、`public/ai/` のレイヤー分割を踏襲する。V1 の既存ファイルは一切変更せず、V2 専用サブディレクトリ（`v2/`）配下へ独立配置する。

### 2.1 ファイル配置と役割一覧

| 区分 | ファイルパス | 役割・責務 | 備考 |
| :--- | :--- | :--- | :--- |
| **サーバー統合** | `index.ts`（既存改修） | V2 画面ルーター（`/ai/v2`）および V2 API ルーター（`/api/ai/v2`）のマウント、公開停止チェックミドルウェアの登録 | 既存 `/todo`・`/ai` のルーティングや 404/エラーハンドラを壊さない位置にマウント |
| **ルーティング** | `src/apps/ai/v2/aiV2Router.ts` | `/ai/v2/` および `/api/ai/v2/conversations` 配下のルーティング定義 | V1 の `aiRouter.ts` とは独立 |
| **コントローラー** | `src/apps/ai/v2/aiV2Controller.ts` | パスパラメータ・ボディ検証、HTTP ステータスコード（200/201/400/404/500/503）返却、`next(err)` 連携 | V1 の `aiController.ts` とは独立 |
| **サービス** | `src/apps/ai/v2/aiV2Service.ts` | ビジネスロジック統括（直近5往復取得、Gemini 用 `user`/`model` 配列組み立て、Gemini API 呼び出し、1往復保存制御） | V1 の `aiService.ts` とは独立 |
| **モデル（DB）** | `src/apps/ai/v2/aiV2Model.ts` | `db.ts` を介した V2 専用テーブルへの SQL クエリ実行（会話作成・一覧取得・会話存在確認・往復取得・1往復保存） | 既存 `todoModel.ts` の責務分担を踏襲 |
| **ビュー** | `views/ai/v2/index.ejs` | AI質問アプリ V2 画面の HTML テンプレート（会話一覧ペイン・対話ペイン・エラー通知バナー・入力フォーム） | V1 の `views/ai/index.ejs` とは別ファイル |
| **静的スクリプト** | `public/ai/v2/ai.js` | ブラウザ側非同期通信（`fetch`）、会話一覧描画、会話切り替え、再読み込み復元、送信中ロック制御 | V1 の `public/ai/ai.js` とは別ファイル |
| **SQL定義** | `sql/ai/030_create_ai_v2_tables.sql` | V2 専用の会話テーブル・往復テーブルおよびインデックス作成 SQL | **要確認**: `sql/` 配下の既存ファイル番号体系 |

> **【要確認事項（V1実コード・プロジェクト構成）】**
> 1. 添付資料は V1 の要望書（`01_request.md`）のみであるため、実際のプロジェクト内の `src/apps/ai/` 配下のファイル名（`aiRouter.ts` / `aiController.ts` / `aiService.ts` の実在有無）および `index.ts` のマウント記述方法は実コード未確認のため**要確認**。
> 2. V1 で採用された Gemini SDK パッケージ名（`@google/genai` または `@google/generative-ai`）、使用モデル名、環境変数名（`01_request.md` 記載の `AI_API_KEY` か `GEMINI_API_KEY` か）は V1 実コードおよび `.env` を確認して統一する（**要確認**）。

---

## 3. データベース設計（DES-V2-02）

- **対応要件ID**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`
- **設計方針**: 会話スレッドを管理する親テーブルと、1往復（ユーザー質問＋AI回答）を管理する子テーブルを **V2 専用テーブル** として分離して作成する。

### 3.1 テーブル・列定義

#### (1) 会話テーブル：`ai_v2_conversations`

| 列名 | データ型（想定） | NULL | キー・制約 | デフォルト値 | 役割・説明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `SERIAL` / `INTEGER`（自動採番） | NOT NULL | **PRIMARY KEY** | 自動採番 | 会話ID（URL `:id` に使用） |
| `title` | `VARCHAR(100)` | NOT NULL | - | `'新しい会話'` | 会話一覧に表示するタイトル |
| `created_at` | `TIMESTAMP` | NOT NULL | - | `CURRENT_TIMESTAMP` | 会話作成日時 |
| `updated_at` | `TIMESTAMP` | NOT NULL | - | `CURRENT_TIMESTAMP` | 最終更新日時（新規往復保存時に更新） |

#### (2) 往復テーブル：`ai_v2_turns`

| 列名 | データ型（想定） | NULL | キー・制約 | デフォルト値 | 役割・説明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `id` | `SERIAL` / `INTEGER`（自動採番） | NOT NULL | **PRIMARY KEY** | 自動採番 | 往復ID（作成順の一意な順序キー） |
| `conversation_id` | `INTEGER` | NOT NULL | **FOREIGN KEY** (`ai_v2_conversations.id`) | - | 所属する会話ID（別会話への混入防止） |
| `user_message` | `TEXT` | NOT NULL | - | - | ユーザーが送信した質問テキスト |
| `model_message` | `TEXT` | NOT NULL | - | - | Gemini が生成した回答テキスト |
| `created_at` | `TIMESTAMP` | NOT NULL | - | `CURRENT_TIMESTAMP` | 往復保存日時 |

### 3.2 主外部キー・インデックス・並び順仕様

1. **主キー・外部キー制約**:
   - `ai_v2_conversations.id` を親テーブルの主キーとする。
   - `ai_v2_turns.id` を子テーブルの主キーとする。
   - `ai_v2_turns.conversation_id` は `ai_v2_conversations(id)` を参照する外部キー（`REFERENCES ai_v2_conversations(id) ON DELETE CASCADE`）とする。
   - すべての履歴取得・保存クエリに `WHERE conversation_id = :id` を必須とし、別会話のデータ混入（`REQ-V2-03`）を防止する。
   - 検索性能確保のため `(conversation_id, id)` に複合インデックスを作成する。

2. **並び順と件数制御ルール**:
   - **会話一覧取得（`GET /api/ai/v2/conversations`）**:
     - `ORDER BY updated_at DESC, id DESC`（直近でやり取りした会話が一覧の最上部に表示される）。
   - **画面表示用の往復取得（`GET /api/ai/v2/conversations/:id/turns` / `REQ-V2-05`）**:
     - `WHERE conversation_id = :id ORDER BY id DESC LIMIT 20` で最新 **20往復** を取得し、アプリケーション側で `id ASC`（古い順＝時系列順）に並べ替えて返却する。
   - **Gemini 送信用の履歴取得（`POST /api/ai/v2/conversations/:id/turns` 内部 / `REQ-V2-01`）**:
     - `WHERE conversation_id = :id ORDER BY id DESC LIMIT 5` で最新 **5往復** を取得し、アプリケーション側で `id ASC`（古い順＝時系列順）に並べ替えて使用する。

> **【要確認事項（DB方言・接続仕様）】**
> 1. プロジェクト共通の `db.ts` および既存 SQL（`sql/todo/020_create_todo_tasks.sql`）が未確認のため、使用中の RDBMS（PostgreSQL / MySQL / SQLite）に応じた自動採番型（`SERIAL` / `AUTO_INCREMENT` / `INTEGER PRIMARY KEY AUTOINCREMENT`）およびバインド変数記法（`$1` / `?`）は実装前に既存ファイルを確認して確定する（**要確認**）。

---

## 4. 画面設計（DES-V2-03）

- **対応要件ID**: `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`
- **入口URL**: `GET /ai/v2/`
- **テンプレート**: `views/ai/v2/index.ejs` + `public/ai/v2/ai.js`

### 4.1 画面レイアウト（2ペイン構成）

1. **左ペイン（会話一覧エリア）**:
   - **「＋ 新しい会話」ボタン**: クリック時に `POST /api/ai/v2/conversations` を呼び出し、新しい会話スレッドを作成して選択状態に切り替える。
   - **会話一覧リスト**: `GET /api/ai/v2/conversations` の結果を上から順に描画する。現在選択中の会話は背景色等でアクティブ表示し、別の会話項目をクリックすると右ペインの履歴を切り替える（`REQ-V2-02`, `REQ-V2-03`）。
2. **右ペイン（対話・質問エリア）**:
   - **会話ヘッダー**: 現在選択中の会話タイトルを表示する。
   - **対話履歴エリア（直近20往復表示）**: `GET /api/ai/v2/conversations/:id/turns` で取得した **直近20往復**（最大40吹き出し）を時系列順（上から古い→新しい）で表示する。
   - **エラー表示エリア**: バリデーションエラー・通信エラー・公開停止エラー発生時にメッセージを明示表示する。
   - **質問入力フォーム**:
     - 質問入力テキストエリア（最大文字数目安の表示を含む）
     - 「送信」ボタン（API通信中はボタンを非活性化し「送信中...」と表示して二重送信を防止）

### 4.2 再読み込み後の再開動作（`REQ-V2-04`）

1. ブラウザで `/ai/v2/` にアクセス、または再読み込み（F5）を実行する。
2. `public/ai/v2/ai.js` が起動時に `GET /api/ai/v2/conversations` を呼び出し、DB に保存済みの会話一覧を取得する。
3. 前回選択していた会話ID（URL パラメータ `?conversationId=...` または `localStorage` に保存）が一覧内に存在すればその会話を自動選択し、`GET /api/ai/v2/conversations/:id/turns` で履歴を復元する。存在しない場合は一覧の先頭会話を選択する（会話が0件の場合は「新しい会話」作成を促す初期表示とする）。

---

## 5. API設計（DES-V2-04）

- **対応要件ID**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`
- **入口URL**:
  - 画面入口: `/ai/v2/`
  - 会話管理 API 入口: `/api/ai/v2/conversations`
  - 会話の往復 API: `/api/ai/v2/conversations/:id/turns`

### 5.1 エンドポイント一覧

| メソッド | URL | 役割 | 成功時ステータス |
| :--- | :--- | :--- | :--- |
| `GET` | `/ai/v2/` | AI質問アプリ V2 画面（EJS）の表示 | `200 OK` |
| `GET` | `/api/ai/v2/conversations` | 保存済み会話スレッド一覧の取得 | `200 OK` |
| `POST` | `/api/ai/v2/conversations` | 新規会話スレッドの作成 | `201 Created` |
| `GET` | `/api/ai/v2/conversations/:id/turns` | 指定会話の往復履歴取得（画面表示用：直近20往復） | `200 OK` |
| `POST` | `/api/ai/v2/conversations/:id/turns` | 指定会話への質問送信・Gemini応答生成・1往復保存 | `201 Created` |

### 5.2 各 API の入力と応答仕様

#### (1) `GET /api/ai/v2/conversations`（会話一覧取得）
- **入力**: なし
- **応答 (`200 OK`)**:
  ```json
  {
    "conversations": [
      {
        "id": 12,
        "title": "TypeScriptの型定義について",
        "createdAt": "2026-12-01T04:30:00.000Z",
        "updatedAt": "2026-12-01T04:35:10.000Z"
      }
    ]
  }
  ```

#### (2) `POST /api/ai/v2/conversations`（新規会話作成）
- **入力**: JSON ボディ（任意）
  ```json
  {
    "title": "任意の会話タイトル"
  }
  ```
  - `title` が省略または空文字の場合はサーバー側で `'新しい会話'` を設定する。最大長は 100 文字以内。
- **応答 (`201 Created`)**:
  ```json
  {
    "conversation": {
      "id": 13,
      "title": "新しい会話",
      "createdAt": "2026-12-01T04:40:00.000Z",
      "updatedAt": "2026-12-01T04:40:00.000Z"
    }
  }
  ```

#### (3) `GET /api/ai/v2/conversations/:id/turns`（会話の往復履歴取得：画面表示用20往復）
- **入力**:
  - パスパラメータ `id`: 会話ID（1以上の整数）
- **応答 (`200 OK`)**:
  ```json
  {
    "conversation": {
      "id": 12,
      "title": "TypeScriptの型定義について"
    },
    "turns": [
      {
        "id": 101,
        "conversationId": 12,
        "userMessage": "interfaceとtypeの違いは何ですか？",
        "modelMessage": "主な違いは宣言のマージ可否や表現できる型の範囲です...",
        "createdAt": "2026-12-01T04:30:05.000Z"
      }
    ],
    "limit": 20
  }
  ```
- **異常応答**: `id` が正の整数以外なら `400 Bad Request`、該当会話が DB に存在しない場合は `404 Not Found`。

#### (4) `POST /api/ai/v2/conversations/:id/turns`（質問送信・1往復保存）
- **入力**:
  - パスパラメータ `id`: 会話ID（1以上の整数）
  - リクエストボディ（JSON）:
    ```json
    {
      "question": "具体的なコード例も教えてください。"
    }
    ```
  - **入力長制約（要件定義書 `REQ-V2-06` / `TBD-06` 準拠）**:
    - `question` は文字列型であり、前後空白除去（`trim()`）後に **1文字以上** であること。
    - 最大文字数上限（暫定 **2,000文字** 以内。**要確認**: 授業の共通条件または V1 の制限値に合わせて最終確定）を超えないこと。
- **応答 (`201 Created`)**:
  ```json
  {
    "turn": {
      "id": 102,
      "conversationId": 12,
      "userMessage": "具体的なコード例も教えてください。",
      "modelMessage": "以下が interface と type の比較コード例です...",
      "createdAt": "2026-12-01T04:35:10.000Z"
    },
    "conversation": {
      "id": 12,
      "title": "interfaceとtypeの違いは何ですか？",
      "updatedAt": "2026-12-01T04:35:10.000Z"
    }
  }
  ```

---

## 6. 質問送信処理フロー（DES-V2-05）

- **対応要件ID**: `REQ-V2-01`, `REQ-V2-03`, `REQ-V2-04`
- **対象API**: `POST /api/ai/v2/conversations/:id/turns`

質問送信時は、コンテキストの整合性とデータの一貫性を保つため、必ず以下の **6 段階の順序** で処理を実行する。

### ステップ 1：入力検証と会話の存在確認
1. パスパラメータ `:id` が正の整数であることを検証する（不正なら `400 Bad Request`）。
2. リクエストボディ `question` の型・必須・空文字・最大文字数（暫定 2,000 文字）を検証する（不正なら `400 Bad Request`）。
3. `ai_v2_conversations` テーブルを検索し、指定された `:id` の会話レコードが存在することを確認する（存在しない場合は `404 Not Found` を返し、以降の処理を中断する）。

### ステップ 2：同じ会話の履歴取得（直近5往復）
1. `ai_v2_turns` テーブルから、**必ず `WHERE conversation_id = :id` を条件として** `ORDER BY id DESC LIMIT 5` で直近 **5往復**（最大 5 レコード）を取得する。
2. 取得した配列を `id ASC`（古い順＝時系列順）に並べ替える。
   - *※`conversation_id` による厳密な絞り込みにより、他会話の履歴混入（`REQ-V2-03`）を防ぐ。*

### ステップ 3：Gemini 用メッセージ配列の組み立て
ステップ 2 で取得した直近 5 往復の履歴と今回の新しい質問を結合し、以下のロール構成（`user` / `model`）で Gemini API に渡す `contents` 配列を組み立てる。
1. **過去の履歴（直近5往復分を時系列順に展開）**:
   - 各往復について、過去の質問を `user`、過去の回答を `model` として順に追加する（最大 10 要素）：
     - `{ role: "user", parts: [{ text: turn.user_message }] }`
     - `{ role: "model", parts: [{ text: turn.model_message }] }`
2. **今回の質問（配列の末尾）**:
   - 今回の質問を最後の `user` 要素として追加する：
     - `{ role: "user", parts: [{ text: trimmedQuestion }] }`

```text
[組み立て例：過去の履歴が2往復ある場合]
0: { role: "user",  parts: [{ text: "1往復目の質問" }] }
1: { role: "model", parts: [{ text: "1往復目の回答" }] }
2: { role: "user",  parts: [{ text: "2往復目の質問" }] }
3: { role: "model", parts: [{ text: "2往復目の回答" }] }
4: { role: "user",  parts: [{ text: "★今回の質問" }] }
```

### ステップ 4：Gemini API 呼び出し
1. ステップ 3 で組み立てた配列を指定して Gemini API を呼び出し、回答テキストを取得する。
2. API 呼び出しで例外・タイムアウトが発生した場合、または回答テキストが空であった場合は、DB への保存を行わずエラー応答処理（`DES-V2-06`）へ進む。

### ステップ 5：1往復の保存
1. DB トランザクション（または一貫した更新処理）内で以下を実行する：
   - `ai_v2_turns` テーブルへ `conversation_id`、`user_message`（今回の質問）、`model_message`（Gemini の回答）を **1往復レコード** として `INSERT` する。
   - `ai_v2_conversations` テーブルの `updated_at` を現在時刻へ `UPDATE` する（初回往復でタイトルが `'新しい会話'` のままの場合は、質問文の先頭 30 文字等をタイトルへ反映する。**要確認**: `TBD-05`）。

### ステップ 6：`201 Created` 応答の返却
1. 保存した 1 往復データ（`turn`）および更新後の会話データ（`conversation`）を含む JSON を、HTTP ステータス **`201 Created`** で返却する。

---

## 7. 失敗時と公開停止時の動作設計（DES-V2-06 / DES-V2-07）

### 7.1 失敗時の動作設計（DES-V2-06 / 対応：`REQ-V2-06`, `REQ-V2-07`）

失敗時はサーバープロセスを停止させず、統一フォーマットのエラー JSON（`{ "error": { "code": "...", "message": "..." } }`）を返却するとともに、DB に不完全なデータ（質問のみ保存されて回答がない状態等）を残さない。

| 失敗ケース | HTTPステータス | サーバー側動作 | フロントエンド（画面）動作 |
| :--- | :--- | :--- | :--- |
| **入力値不正**（空文字・文字数超過・ID不正） | `400 Bad Request` | Gemini 呼び出し・DB 書き込みを一切行わず即座にエラー返却 | エラーバナーに理由を表示。入力欄のテキストは消去せず修正可能にする |
| **対象会話が存在しない**（不正ID・削除済み） | `404 Not Found` | 処理を中断しエラー返却 | 「指定された会話が見つかりません」と表示し、会話一覧を再取得する |
| **Gemini API 呼び出し失敗**（認証失敗・制限超過・通信エラー・タイムアウト） | `502 Bad Gateway` または `503 Service Unavailable` | エラー詳細をサーバーログへ出力。**DB への保存は一切行わない（ロールバック）** | ローディング解除後、「AIからの応答取得に失敗しました。時間をおいて再度お試しください」と表示。質問入力文は入力欄に保持する |
| **DB 接続・保存エラー** | `500 Internal Server Error` | トランザクションをロールバックし、サーバーログへエラー出力 | ローディング解除後、「データの保存中にエラーが発生しました」と表示する |
| **予期せぬ例外** | `500 Internal Server Error` | `next(err)` を通じて既存のグローバルエラーハンドラーへ連携（V1・TODO機能へ影響を与えない） | 汎用エラーメッセージを表示する |

### 7.2 公開停止時の動作設計（DES-V2-07 / 対応：`REQ-V2-08`）

要件定義書 `REQ-V2-08` に基づき、外部公開時や授業時間外において V2 機能を安全に停止できるよう、環境変数フラグによる即時遮断とプロセス停止に対応する。

1. **環境変数フラグによる停止制御（アプリ稼働中の即時遮断）**:
   - V2 ルーターの手前に公開状態判定ミドルウェアを配置し、停止設定時（例：`AI_V2_ENABLED=false`）にリクエストを遮断する。
   - **API リクエスト（`/api/ai/v2/*`）への応答**:
     - HTTP ステータス **`503 Service Unavailable`** を返却し、Gemini API 呼び出しおよび DB 書き込みを一切実行しない。
     - 応答ボディ例：`{ "error": { "code": "SERVICE_UNAVAILABLE", "message": "現在AI質問機能（V2）は公開停止中です。" } }`
   - **画面リクエスト（`GET /ai/v2/`）への応答**:
     - HTTP ステータス **`503 Service Unavailable`** で公開停止案内画面を返却する（または画面描画時に停止バナーを表示し送信フォームを無効化する）。
   - **既存機能への非干渉**:
     - 停止制御は `/ai/v2` および `/api/ai/v2` のみに適用し、既存の TODO アプリ（`/todo`）の稼働は妨げない。
2. **プロセス停止による完全停止**:
   - サーバー全体を公開停止する場合は、Node.js / Express プロセスを停止する。保存済みの会話・往復データは DB に永続化されているため、再起動後も履歴は維持される。

---

## 8. 要確認事項一覧（実装着手前の確認ポイント）

添付資料（V1 `01_request.md`）および採用済み要件定義書から確定できなかった以下の項目は、実装着手前にリポジトリ内の実ファイルおよび「授業の共通条件」を確認して確定する。

| 項目 | 内容 | 確認先 |
| :--- | :--- | :--- |
| **要確認-01（V1実装詳細）** | V1 で使用している Gemini SDK パッケージ名、モデル名、環境変数名（`AI_API_KEY` か `GEMINI_API_KEY` か） | `package.json`, `src/apps/ai/aiService.ts`, `.env.example` |
| **要確認-02（RDBMS種別）** | 使用中の DB（PostgreSQL / MySQL / SQLite）と `db.ts` のクエリ実行メソッド・プレースホルダ形式 | `db.ts`, `sql/todo/020_create_todo_tasks.sql` |
| **要確認-03（SQL連番規則）** | `sql/` 配下の既存ファイル名と V2 用 SQL ファイルの配置パス・連番ルール | `sql/README.md` および `sql/` 配下一覧 |
| **要確認-04（公開停止条件）** | 授業の共通条件で指定されている公開停止用の環境変数名（例：`AI_V2_ENABLED` 等）と停止時の画面表示仕様 | 授業の共通条件資料・`docs/ai/v2/requirements.md`（`TBD-01`, `TBD-04`） |
| **要確認-05（文字数上限・認証）** | 質問文の最大文字数（暫定 2,000 文字）の確定値、およびユーザー認証/セッション分離の要否 | 授業の共通条件資料・`index.ts`・`docs/ai/v2/requirements.md`（`TBD-03`, `TBD-06`） |
```

---

### ご確認いただきたい点
- 保存先パスを **`docs/ai/v2/design.md`** として基本設計書を出力しました。
- 次工程として、実際のコード確認（`index.ts`、`db.ts`、`src/apps/ai/`、`sql/`）を行った上で、SQL テーブル定義ファイルや実装計画書（`docs/ai/v2/03_implementation_plan.md`）の作成へ進めることができます。