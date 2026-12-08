"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const http_1 = __importDefault(require("http"));
const express_1 = __importDefault(require("express"));
const path_1 = __importDefault(require("path"));
const socket_io_1 = require("socket.io");
const db_1 = require("./db");
const aiV2PageRouter_1 = require("./src/apps/ai/v2/aiV2PageRouter");
const aiV2ApiRouter_1 = __importDefault(require("./src/apps/ai/v2/aiV2ApiRouter"));
const chatRouter_1 = __importDefault(require("./src/apps/chat/chatRouter"));
const chatSocket_1 = require("./src/apps/chat/chatSocket");
const app = (0, express_1.default)();
const port = Number(process.env.PORT) || 3000;
// Express を乗せた HTTP サーバーを作成
const httpServer = http_1.default.createServer(app);
// HTTP サーバーに Socket.IO を紐づけ（WebSocket限定）
const io = new socket_io_1.Server(httpServer, {
    transports: ['websocket'],
});
// チャット用 Socket.IO イベントを登録（工程Aの仮ログから差し替え）
(0, chatSocket_1.registerChatSocket)(io);
app.get('/api/db-check', async (_req, res) => {
    try {
        const result = await db_1.pool.query('SELECT 1 AS connection_test');
        res.json({
            status: 'ok',
            database: result.rows[0].connection_test === 1 ? 'connected' : 'error',
        });
    }
    catch (error) {
        console.error('DB接続確認に失敗しました', error);
        res.status(503).json({ status: 'error', database: 'unavailable' });
    }
});
// ------------------------------
// Expressの基本設定
// ------------------------------
app.use(express_1.default.json());
app.use(express_1.default.urlencoded({ extended: true }));
app.use(express_1.default.static(path_1.default.join(process.cwd(), 'public')));
app.set('view engine', 'ejs');
app.set('views', path_1.default.join(process.cwd(), 'views'));
// ------------------------------
// ルーティング
// ------------------------------
app.get('/', (_req, res) => {
    res.send('ブランチの変更');
});
app.use('/ai/v2', aiV2PageRouter_1.aiV2PageRouter);
app.use('/api/ai/v2', aiV2ApiRouter_1.default);
// チャット画面
app.use('/chat', chatRouter_1.default);
// ------------------------------
// サーバー起動（app.listen ではなく httpServer.listen にする）
// ------------------------------
httpServer.listen(port, () => {
    console.log(`Server started: http://localhost:${port}`);
});
