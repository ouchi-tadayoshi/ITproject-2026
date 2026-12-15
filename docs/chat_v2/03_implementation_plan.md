# リアルタイムチャット ai/V2 実装手順書 (`docs/chat_v2/03_implementation_plan.md`)

## 0. 実装の前提・環境・既存手順の確認

本書は `docs/chat_v2/01_requirements.md`（要件定義書）および `docs/chat_v2/02_design.md`（基本・詳細設計書）に基づき、段階的かつ安全にV2機能を実装・検証するための実行手順書である。

### 0.1 作業ブランチと既存ファイル・環境変数・起動手順
基準となるリポジトリ構成および環境設定は以下の通りである。

| 区分 | 対象・名称 | 役割・内容 |
| :--- | :--- | :--- |
| **作業ブランチ** | `feature/chat-v2`（または作業用ブランチ） | 既存メインブランチ（V1稼働状態）から分岐して作業し、Vercelプレビュー環境・本番環境へ反映する。 |
| **既存エントリポイント** | `index.ts` | HTTPサーバー起動、Expressルーター登録（`/chat/v2`）、Socket.IO初期化および `registerChatV2Socket(io)` 登録を担当。 |
| **既存DB接続** | `db.ts` | Neon（PostgreSQL）への接続プール管理（同時トランザクション時の接続枯渇を防ぐため `max: 10` に設定）。 |
| **既存設定ファイル** | `package.json`, `tsconfig.json` | 起動・ビルドスクリプト（`npm run dev` / `npm run build` / `npm start`）およびTypeScriptコンパイル設定を担当。 |
| **既存V1チャット** | `src/apps/chat/chatController.ts`<br>`src/apps/chat/chatModel.ts` | 既存全体チャット（`/chat`）の入出力制御およびDB操作（変更対象外・非干渉の基準）。 |
| **環境変数** | Neon接続URL（`DATABASE_URL`）<br>Vercel判定変数（`VERCEL` 等） | `db.ts` で参照している既存のNeon接続用環境変数をそのまま利用する（外部キャッシュサービスは不要でDB永続化構成に統一）。 |
| **起動・ビルド手順** | `npm run dev` / `npm run build` | ローカル開発サーバー起動は `npm run dev`、型チェック・コンパイル確認は `npm run build` を使用する。 |

### 0.2 責務分割の全体マップ
全工程を通じて、以下のファイル分割構成（計13ファイル＋既存2ファイル改修）に従って実装する。

* **サーバー側（`src/apps/chat_v2/` 配下：計7ファイル）**
  * **Controller（1ファイル）**: `chatV2Controller.ts`（HTTP/Socket.IOの入出力受付・レスポンス返却・期限切れ監視・配信指示）
  * **Service（3ファイル）**: `chatV2RoomService.ts`（ルーム一覧・作成・期限切れ・強制終了）、`chatV2SeatService.ts`（PW認証・試行制限・入退室・席検証）、`chatV2MessageService.ts`（履歴取得・投稿検証・保存後配信制御）
  * **Model（3ファイル）**: `chatV2RoomModel.ts`（ルームSQL・5部屋排他ロック）、`chatV2SeatModel.ts`（席SQL・5席行ロック・席解放）、`chatV2MessageModel.ts`（メッセージSQL・最新20件取得）
* **画面テンプレート（`views/chat_v2/` 配下：計2ファイル）**
  * `index.ejs`（一覧・作成画面・入室モーダル）、`room.ejs`（ルームチャット画面・終了通知バナー）
* **ブラウザ側JavaScript（`public/js/chat_v2/` 配下：計4ファイル）**
  * `v2ApiClient.js`（JSON API通信・`sessionStorage` トークン管理）、`v2SocketClient.js`（Socket.IO接続・切断検知・自動再入室・終了通知受信）、`v2LobbyView.js`（一覧・10秒自動同期・作成・入室PW画面制御）、`v2RoomView.js`（履歴20件描画・新着追記・残り時間カウントダウン・終了時操作ロック・退出操作）

---

## 工程A：V1動作確認、環境準備、骨格作成、V2一覧・作成・維持時間・5部屋上限

### 1. 対応する要件・設計ID
* **要件ID**: `REQ-CHAT-V2-001`, `REQ-CHAT-V2-002`, `REQ-CHAT-V2-003`, `REQ-CHAT-V2-004`, `REQ-CHAT-V2-014`, `REQ-CHAT-V2-015`, `REQ-CHAT-V2-016`
* **設計ID**: `DES-CHAT-V2-001`, `DES-CHAT-V2-002`, `DES-CHAT-V2-003`, `DES-CHAT-V2-004`, `DES-CHAT-V2-005`, `DES-CHAT-V2-007`, `DES-CHAT-V2-016`, `DES-CHAT-V2-017`, `DES-CHAT-V2-018(1)`

### 2. 対象ファイルと責務分割
* **変更ファイル**:
  * `index.ts`（`/chat/v2` のHTTPルーター登録。既存の `/chat`・TOP・TODO・AI・404ルートおよび認証ミドルウェア設定は維持）
  * `db.ts`（接続プール上限を `max: 10` へ調整）
* **新規作成ファイル（サーバー側）**:
  * `src/apps/chat_v2/chatV2Controller.ts`（`GET /chat/v2`、`GET /chat/v2/api/rooms`、`POST /chat/v2/api/rooms`、`POST /chat/v2/api/admin/rooms/:roomId/close` の入口）
  * `src/apps/chat_v2/chatV2RoomService.ts`（ルーム名・PW・維持時間1〜60分整数のバリデーション、PWソルト付きハッシュ化、期限切れ判定）
  * `src/apps/chat_v2/chatV2RoomModel.ts`（トランザクション＋アドバイザリロックによる5部屋上限チェック、`NOW()` 基準の終了時刻計算（`$3::int` 明示キャスト）、ルーム登録・論理終了SQL）
* **新規作成ファイル（画面・ブラウザ側JS）**:
  * `views/chat_v2/index.ejs`（一覧表示・新規作成フォーム・入室モーダル枠のHTML）
  * `public/js/chat_v2/v2ApiClient.js`（一覧取得・ルーム作成のHTTP通信関数）
  * `public/js/chat_v2/v2LobbyView.js`（一覧DOM描画、作成フォーム送信、バリデーション・上限エラー表示）

### 3. 作業内容
1. **既存環境・V1のベースライン確認**:
   * `package.json` の起動・ビルドスクリプトおよび `db.ts` の接続設定・環境変数を確認する。
   * ローカルサーバーを起動し、V1全体チャット（`/chat`）および既存画面が正常に動作することを事前確認する。
2. **Neon DBへのV2テーブル作成**:
   * V1テーブルに影響を与えない独立テーブルとして、`chat_v2_rooms`、`chat_v2_seats`、`chat_v2_messages`、`chat_v2_auth_attempts` をNeonデータベースに作成する。
3. **ディレクトリ作成とルーム一覧・作成の実装**:
   * `src/apps/chat_v2/`、`views/chat_v2/`、`public/js/chat_v2/` を新規作成する。
   * `chatV2RoomModel.ts` に、期限切れルームの遅延終了更新（`expires_at <= NOW()` を `'CLOSED'` 化）、アドバイザリロック下での開催中部屋数カウント（`< 5`）、およびルーム登録処理を実装する。
   * `chatV2RoomService.ts` に、入力値バリデーション（ルーム名トリム後1〜30文字、PW4〜32文字空白不可、維持時間1〜60の整数、開催中同名チェック）とパスワードのソルト付きハッシュ化を実装する。
   * `chatV2Controller.ts`、`views/chat_v2/index.ejs`、`v2ApiClient.js`、`v2LobbyView.js` を実装し、`index.ts` に `/chat/v2` ルートを登録する。

### 4. 確認手順
1. ブラウザで `/chat` を開き、V1全体チャットが従来通り使えることを確認する。
2. `/chat/v2/` を開き、不正入力（空白のみのルーム名・PW、維持時間 `0`、`61`、`15.5`、未入力）で作成を実行する。
3. 有効な値（例：維持時間 `1` 分）でルームを作成し、自画面および別ブラウザの `/chat/v2/` 一覧に表示されること、自動入室しないこと、DBに平文PWが保存されていないことを確認する。
4. 開催中ルームを5部屋作成し、6部屋目の作成が拒否されることを確認する。
5. 維持時間 `1` 分で作成したルームが1分経過後に一覧から消え、空いた枠で新規作成できること、および講師用強制終了APIで任意ルームを終了できることを確認する。

### 5. 期待結果
* V1の `/chat` は影響を受けず動作し、V1はV2の5部屋カウントに含まれない。
* 不正入力はすべて拒否され、エラーメッセージが画面に表示される。
* 有効作成時は終了予定時刻が確定し、他ブラウザの一覧にも反映される。5部屋上限到達時は6部屋目の作成が拒否される。
* 時間満了または強制終了後、対象ルームは一覧から除外され、新規作成枠が1つ回復する。

### 6. 失敗時に確認する場所
* **ルーティング404・画面真っ白**: `index.ts` のルーターマウントパス（`/chat/v2`）とEJSテンプレートパス（`views/chat_v2/index.ejs`）の指定。
* **DB接続・型エラー**: `db.ts` の `max: 10` 設定、環境変数読み込み状況、およびSQLパラメータの明示的型キャスト（`$3::int`）。
* **5部屋上限突破・時間ズレ**: `chatV2RoomModel.ts` のトランザクション境界、ロック取得順序、およびDB側の `NOW()` 基準判定。

---

## 工程B：パスワード照合、席の確保・解放、満席時の表示

### 1. 対応する要件・設計ID
* **要件ID**: `REQ-CHAT-V2-005`, `REQ-CHAT-V2-006`, `REQ-CHAT-V2-007`, `REQ-CHAT-V2-008`, `REQ-CHAT-V2-015`, `REQ-CHAT-V2-016`
* **設計ID**: `DES-CHAT-V2-004`, `DES-CHAT-V2-005`, `DES-CHAT-V2-006`, `DES-CHAT-V2-008`, `DES-CHAT-V2-009`, `DES-CHAT-V2-015`, `DES-CHAT-V2-018(2)(4)`

### 2. 対象ファイルと責務分割
* **変更ファイル**:
  * `src/apps/chat_v2/chatV2Controller.ts`（`GET /chat/v2/rooms/:roomId`、`POST /chat/v2/api/rooms/:roomId/join`、`POST /chat/v2/api/rooms/:roomId/leave` の追加）
  * `views/chat_v2/index.ejs`（ルーム選択時のパスワード入力フォーム・エラー表示領域の整備）
  * `public/js/chat_v2/v2ApiClient.js`（入室・退出API呼び出しと `sessionStorage` への `seat_token` 保存・削除機能の追加）
  * `public/js/chat_v2/v2LobbyView.js`（入室フォーム送信、パスワード誤り・試行ロック・満席エラーの出し分け表示）
* **新規作成ファイル（サーバー側）**:
  * `src/apps/chat_v2/chatV2SeatService.ts`（パスワードハッシュ照合、連続5回失敗1分ロック判定、1タブ1ルーム制御、入室資格検証ロジック）
  * `src/apps/chat_v2/chatV2SeatModel.ts`（対象ルーム行ロック `FOR UPDATE`、有効席数カウント `< 5`、席発行 `'ACTIVE'`、明示退出 `'RELEASED'`、同一トランザクション `PoolClient` 上での試行回数更新SQL）
* **新規作成ファイル（画面・ブラウザ側JS）**:
  * `views/chat_v2/room.ejs`（チャットルーム画面の基本レイアウトと退出ボタンのHTML）
  * `public/js/chat_v2/v2RoomView.js`（未入室アクセスのガード処理、退出ボタン押下時のAPI呼び出しと一覧遷移）

### 3. 作業内容
1. **入室認証・試行制限・5席排他制御の実装**:
   * `chatV2SeatModel.ts` に、対象ルームの行ロック（`SELECT ... FOR UPDATE`）取得後にパスワード照合および有効席数（`status = 'ACTIVE'`）カウントを行い、5席未満なら新規 `seat_token` を発行して登録するトランザクション処理を実装する（デッドロック防止のため失敗回数更新も同一 `PoolClient` で実行する）。
   * `chatV2SeatService.ts` に、ソルト付きハッシュのタイミングセーフ比較、連続5回失敗時の1分間ロック（`chat_v2_auth_attempts`）、およびパスワード不一致と満席を明確に区別するエラーコード返却を実装する。
2. **明示退出・席解放・1タブ1ルーム制限の実装**:
   * `chatV2SeatModel.ts` と `chatV2SeatService.ts` に、指定 `seat_token` を `'RELEASED'` に更新する退出処理を実装する。
   * `v2LobbyView.js` と `v2ApiClient.js` で `sessionStorage` に `seat_token` と `roomId` を保存し、別ルームへ入室する際は既存席を先に解放してから新規入室するよう制御する。
3. **チャット画面シェルと露出防止の確認**:
   * `views/chat_v2/room.ejs` と `v2RoomView.js` を作成し、`sessionStorage` に有効な `seat_token` がない状態で `/chat/v2/rooms/:roomId` を直接開いた場合は一覧へ戻すよう実装する。
   * HTML・URL・APIレスポンス・コンソールログに平文パスワードやハッシュ値が露出しないことを確認する。

### 4. 確認手順
1. **パスワード認証の切り分けテスト**: 空席があるルームに対し、未入力・誤ったパスワードで入室を申し込み拒否されること、5回連続失敗で1分間ロックされることを確認する。
2. **同時入室・満席テスト**: 正しいパスワードを使い、5つのタブで入室し、6つ目のタブが**正しいパスワード**でも満席エラーで拒否されることを確認する。
3. **明示退出・再入室テスト**: 入室済みタブの1つで「退出」ボタンを押下し、一覧画面へ戻ること、および参加数が減って6つ目のタブが入室できることを確認する。
4. **1タブ1ルーム制限テスト**: ルームAに入室済みのタブで一覧へ戻り別ルームBへ入室すると、ルームAの席が解放されルームBへ入室できることを確認する。

### 5. 期待結果
* 空席あり＋誤パスワードでは「パスワード不一致」、5席到達＋正パスワードでは「満席のため入室できません」と明確に異なる案内が表示される。
* 5席上限を超えた入室はすべて拒否される。
* 明示退出すると即座に空席が1つ増え、別タブが入室可能になる。
* パスワードはURL・HTML・レスポンス・ログのいずれにも平文で出力されない。

### 6. 失敗時に確認する場所
* **入室処理が応答せず固まる**: `db.ts` の `max` 接続数と、`chatV2SeatModel.ts` 内のトランザクションで別クライアント（`pool.query`）をネスト呼び出ししていないか。
* **タブ間で席情報が混ざる**: `localStorage` ではなく、タブごとに独立する `sessionStorage` を `v2ApiClient.js` で使用しているか。
* **PW不一致と満席のメッセージが逆転する**: `chatV2SeatModel.ts` における「パスワード照合 → 空席数確認」の判定順序。

---

## 工程C：ルームごとの履歴・投稿保存・新着配信、ルーム移動

### 1. 対応する要件・設計ID
* **要件ID**: `REQ-CHAT-V2-005(パターンB)`, `REQ-CHAT-V2-009`, `REQ-CHAT-V2-010`, `REQ-CHAT-V2-015`, `REQ-CHAT-V2-016`
* **設計ID**: `DES-CHAT-V2-002`, `DES-CHAT-V2-006`, `DES-CHAT-V2-013`, `DES-CHAT-V2-014`, `DES-CHAT-V2-018(3)`

### 2. 対象ファイルと責務分割
* **変更ファイル**:
  * `index.ts`（Socket.IO接続ハンドラへ `registerChatV2Socket(io)` を追加。V1のSocketイベント名と衝突しないよう `v2:` プレフィックスで分離）
  * `src/apps/chat_v2/chatV2Controller.ts`（Socketイベント `v2:join_channel`、`v2:post_message`、`v2:leave_channel` の受信および `v2:history`、`v2:new_message`、`v2:error` の送信処理を追加）
  * `views/chat_v2/room.ejs`（メッセージ一覧表示エリア、投稿フォーム、エラー通知バナーの追加）
  * `public/js/chat_v2/v2RoomView.js`（最新20件の古い順描画、新着追記、`textContent` によるXSSエスケープ、投稿失敗時の入力保持）
* **新規作成ファイル（サーバー側）**:
  * `src/apps/chat_v2/chatV2MessageService.ts`（入室資格検証の呼び出し、本文1〜500文字バリデーション、保存後配信の順序制御、20件履歴の古い順整形）
  * `src/apps/chat_v2/chatV2MessageModel.ts`（`chat_v2_messages` への `INSERT`、指定 `room_id` の最新20件取得SQL）
* **新規作成ファイル（ブラウザ側JS）**:
  * `public/js/chat_v2/v2SocketClient.js`（Socket.IO接続確立、`v2:join_channel` / `v2:post_message` / `v2:leave_channel` 送信、`v2:history` / `v2:new_message` / `v2:error` 受信イベント購読とルームIDフィルタ）

### 3. 作業内容
1. **入室資格検証と履歴取得（最新20件・古い順）の実装**:
   * `chatV2MessageModel.ts` に、対象 `room_id` のメッセージを `ORDER BY id DESC LIMIT 20` で取得するクエリを実装し、`chatV2MessageService.ts` で配列を逆順（古い順）に並べ替えて返却する。
   * `v2:join_channel` 受信時に `chatV2SeatService` で `seat_token` と `roomId` の有効性をDB照合し、有効な場合のみSocketを `v2:room:${roomId}` へ参加させ履歴20件を返す。未入室や不正トークンの場合は拒否する。
2. **「保存してから配信」によるメッセージ投稿の実装**:
   * `v2:post_message` 受信時に入室資格確認と本文バリデーションを行い、`chatV2MessageModel.ts` でDBへ `INSERT` する。
   * DB保存が正常完了した後にのみ、`io.to("v2:room:" + roomId).emit("v2:new_message", savedMessage)` を実行する。DB保存に失敗した場合は配信を行わず、投稿者のみへ `v2:error` を返す。
3. **ブラウザ描画・XSSエスケープ・ルーム移動切替の実装**:
   * `v2RoomView.js` でメッセージ描画時に `textContent` を使用し、スクリプト文字列が実行されないようにする。
   * ルーム退出・移動時はサーバー側で `socket.leave` を実行し、クライアント側でも表示DOMと `activeRoomId` をクリアして古いルームのイベントを無視する。

### 4. 確認手順
1. **未入室遮断テスト**: 入室していないブラウザからSocketイベントを直接送信し、履歴取得・新着受信・投稿がいずれも拒否されることを確認する。
2. **ルーム間分離と新着配信テスト**: ルームAに2タブ、ルームBに1タブ入室し、ルームAで投稿したメッセージがルームAの2タブに1件ずつ届き、ルームBには届かないことを確認する。
3. **最新20件・古い順テスト**: ルームAに25件投稿した状態で新規タブから入室し、6件目〜25件目の20件が古い順（6件目が上、25件目が下）に表示されることを確認する。
4. **保存失敗テスト**: 投稿エラー発生時に他参加者へ配信されないこと、投稿者画面にエラーが表示され入力テキストが保持されることを確認する。
5. **ルーム移動テスト**: ルームAの参加者が明示退出してルームBへ入室し、ルームAの履歴が消えてルームBの履歴と新着のみが表示されることを確認する。

### 5. 期待結果
* 入室資格のない通信はすべてサーバー側で遮断される。
* 同一ルームの参加者のみに保存済みメッセージが1件ずつ配信され、他ルームへは漏洩しない。
* 入室時は最新20件が古い順に表示され、HTMLタグ等を入力しても文字列として安全に表示される。
* ルーム移動後は移動先の履歴と新着のみが正しく表示される。

### 6. 失敗時に確認する場所
* **別ルームにメッセージが届く**: サーバー側の `socket.join` / `io.to` のルーム名プレフィックス（`v2:room:${roomId}`）と、クライアント側の `msg.roomId === activeRoomId` 判定。
* **履歴の並び順が逆（新しい順になる）**: `chatV2MessageService.ts` で `DESC LIMIT 20` 取得後に逆順ソートしているか。
* **DB保存失敗なのに相手に表示される**: `chatV2Controller.ts` で `await messageService.postMessage()` の完了を待たずに `emit` していないか。

---

## 工程D：切断中の席保持、再接続、ルーム終了時の席と枠の解放、終了通知制御

### 1. 対応する要件・設計ID
* **要件ID**: `REQ-CHAT-V2-004`, `REQ-CHAT-V2-008`, `REQ-CHAT-V2-011`, `REQ-CHAT-V2-012`
* **設計ID**: `DES-CHAT-V2-005`, `DES-CHAT-V2-009`, `DES-CHAT-V2-012`, `DES-CHAT-V2-014`

### 2. 対象ファイルと責務分割
* **変更ファイル**:
  * `src/apps/chat_v2/chatV2Controller.ts`（Socketの `disconnect` 時にDBの席を解放しない制御、定期監視および強制終了API実行時の `v2:room_closed` 通知送信）
  * `src/apps/chat_v2/chatV2RoomService.ts` & `chatV2RoomModel.ts`（時間満了・講師強制終了時にルームを `'CLOSED'` にするとともに、紐づく全 `'ACTIVE'` 席を `'RELEASED'` に一括更新し、終了したルームID配列を返却する整合処理）
  * `src/apps/chat_v2/chatV2SeatService.ts`（再接続時の `seat_token` 照合と席再利用ロジック、終了済みルームに対する再入室拒否）
  * `views/chat_v2/room.ejs`（終了通知バナーおよび「一覧画面へ戻る」導線UIの追加）
  * `public/js/chat_v2/v2SocketClient.js`（切断イベント `disconnect` 検知、自動再接続 `connect` 時の自動 `v2:join_channel` 再送、`v2:room_closed` 受信処理）
  * `public/js/chat_v2/v2RoomView.js`（切断中の警告表示・投稿フォーム無効化、残り時間カウントダウン表示、ルーム終了通知受信・時刻到達時の操作停止と一覧誘導）

### 3. 作業内容
1. **切断中の席保持と自動再入室の実装**:
   * サーバー側のSocket `disconnect` イベントではDBの `chat_v2_seats` を `'ACTIVE'` のまま維持する。
   * クライアント側の `v2SocketClient.js` と `v2RoomView.js` で、`disconnect` 発生時に切断ステータスを表示し、入力欄・送信ボタンを無効化する。
   * ネットワーク復旧またはページリロード時、`sessionStorage` に残っている `seat_token` を使って自動的に `v2:join_channel` を送信し、パスワード再入力なしで同じ席を再利用して最新20件の履歴を再取得する。
2. **ルーム終了時の全席解放と操作完全停止の実装**:
   * 維持時間満了（DB時刻 `expires_at <= NOW()` 基準の定期監視およびリクエスト時評価）または講師の強制終了API実行時に、対象ルームを `'CLOSED'` にし、該当 `room_id` の全 `'ACTIVE'` 席を `'RELEASED'` に一括更新する。
   * 終了を検知したタイミングで `io.to("v2:room:" + roomId).emit("v2:room_closed", ...)` を送信し、クライアント側で終了バナー表示・投稿フォーム無効化・`sessionStorage` 破棄・一覧画面（`/chat/v2/`）への誘導を行う。

### 4. 確認手順
1. **切断中席保持と投稿停止テスト**: ルーム入室後、ネットワークをオフライン（切断）にする。切断中は投稿ボタンが無効化されること、別タブの一覧画面で席数が減っていないことを確認する。
2. **ページリロード・復帰テスト**: 開催時間内にブラウザをリロードまたは再接続し、パスワード再入力なしで同じ席に復帰し履歴が再表示されることを確認する。
3. **時間満了・強制終了テスト**: 入室中の状態でルームの維持時間を経過させる、または強制終了API（`POST /chat/v2/api/admin/rooms/:roomId/close`）を実行する。即座に終了バナーが表示されて投稿不能になり、一覧で部屋枠（5部屋）と全席（5席）が解放されていることを確認する。

### 5. 期待結果
* 切断・リロードが発生しても席は保持され、開催時間内であれば同じ席を再利用して復帰できる（席の二重カウントなし）。
* ルーム終了後は一切の操作・再入室ができなくなり、部屋作成枠（5部屋）と全席（5席）が解放される。

### 6. 失敗時に確認する場所
* **再接続時に席が2つに増える**: `chatV2SeatModel.ts` で再入室時に既存の `seat_token` を検索して再利用しているか。
* **終了時刻を過ぎても投稿できる**: `chatV2SeatModel.ts` の `verifyActiveSeat` で `r.status = 'OPEN' AND r.expires_at > NOW()` を確認しているか。

---

## 工程E：UX仕上げ、Vercel環境互換性、回帰確認

### 1. 対応する要件・設計ID
* **要件ID**: `REQ-CHAT-V2-013`, `REQ-CHAT-V2-014`, `REQ-CHAT-V2-015`, `REQ-CHAT-V2-016`
* **設計ID**: `DES-CHAT-V2-001`, `DES-CHAT-V2-010`, `DES-CHAT-V2-011`, `DES-CHAT-V2-012`

### 2. 対象ファイルと責務分割
* **変更ファイル**:
  * `src/apps/chat_v2/chatV2Controller.ts`（常駐プロセス向け定期タイマーの `.unref()` 化、Vercelサーバーレス環境でのタイマー抑制とリクエスト時遅延評価による整合性確保）
  * `public/js/chat_v2/v2LobbyView.js`（ルーム一覧の10秒ごとの自動更新処理を追加）
  * `public/js/chat_v2/v2RoomView.js`（`Ctrl+Enter` / `Cmd+Enter` によるメッセージ送信ショートカットを追加）
  * `public/js/chat_v2/v2SocketClient.js`（トランスポート順 `['websocket', 'polling']` の明示設定）
  * `docs/chat_v2/03_implementation_plan.md`（実装結果の反映確認）

### 3. 作業内容
1. **UI・UX仕上げとサーバーレス互換性の確保**:
   * `v2LobbyView.js` に10秒ごとの一覧自動同期（モーダル入力中を除く）を組み込み、他ユーザーのルーム作成・席数変動・時間満了が自動反映されるようにする。
   * `v2RoomView.js` に `Ctrl+Enter`（Macは `Cmd+Enter`）での送信ショートカットを追加する。
   * `chatV2Controller.ts` で、常駐サーバー時は5秒間隔監視を `.unref()` 付きで動作させ、サーバーレス環境（`VERCEL` 環境変数設定時）ではAPI/Socketイベント実行時のDB時刻評価（`closeExpiredRoomsAndGetIds()`）で確実に期限切れ処理が走るよう構成する。
2. **ビルド確認とデプロイ・回帰テスト**:
   * `npm run build` を実行し、TypeScriptのコンパイルエラーや型エラーがないことを確認する。
   * 作業ブランチをリモートへプッシュしてデプロイし、複数端末からの動作と既存機能（V1全体チャット `/chat` 等）への非干渉を検証する。

### 4. 確認手順
1. **ビルド・起動確認**: `npm run build` を実行し、エラーゼロで完了することを確認する。
2. **自動同期・上限・配信テスト**: 複数タブ・複数ブラウザからアクセスし、一覧の自動更新、5部屋上限、5席上限、同一ルーム配信、再入室復帰が正しく動作することを確認する。
3. **既存機能の回帰テスト**: `/chat`（V1全体チャット）、TOPページ、TODO機能、AI質問機能、存在しないURL（404）へアクセスし、すべて従来通り動作することを確認する。
4. **ドキュメント整合チェック**: 実装されたファイル群（全13ファイル＋既存2ファイル改修）と手順書の記載が一致していることを確認する。

### 5. 期待結果
* ビルドエラーゼロでコンパイルが完了し、すべての要件（作成・認証・座席・履歴・配信・終了・非干渉）が安定稼働する。
* V1全体チャット（`/chat`）および既存機能にデグレード（機能低下・不具合）が発生していない。
* 実装手順書と実際のコード構成・処理フローが完全に一致している。

### 6. 失敗時に確認する場所
* **本番環境でDB接続エラーが出る**: デプロイ先（Vercel等）の環境変数 `DATABASE_URL` の設定状況。
* **既存機能（V1 / TODO / AI）でエラーが出る**: `index.ts` へのルート追加時に既存ルーターの登録順や共通ミドルウェアを上書きしていないか。