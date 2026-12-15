import 'dotenv/config';
import http from 'http';
import express, { Request, Response } from 'express';
import path from 'path';
import { Server } from 'socket.io';
import { pool } from './db';
import { aiV2PageRouter } from './src/apps/ai/v2/aiV2PageRouter';
import aiV2ApiRouter from './src/apps/ai/v2/aiV2ApiRouter';
import chatRouter from './src/apps/chat/chatRouter';
// 【追加1】インポート部分（chatRouter の下あたりに追加）
import chatV2Router, { registerChatV2Socket } from './src/apps/chat_v2/chatV2Controller';
import { registerChatSocket } from './src/apps/chat/chatSocket';


const app = express();
const port: number = Number(process.env.PORT) || 3000;

// Express を乗せた HTTP サーバーを作成
const httpServer = http.createServer(app);

// HTTP サーバーに Socket.IO を紐づけ（WebSocket限定）
const io = new Server(httpServer, {
  transports: ['websocket'],
});

// チャット用 Socket.IO イベントを登録（工程Aの仮ログから差し替え）
registerChatSocket(io);
registerChatV2Socket(io);

app.get('/api/db-check', async (_req, res) => {
  try {
    const result = await pool.query('SELECT 1 AS connection_test');
    res.json({
      status: 'ok',
      database: result.rows[0].connection_test === 1 ? 'connected' : 'error',
    });
  } catch (error) {
    console.error('DB接続確認に失敗しました', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});



// ------------------------------
// Expressの基本設定
// ------------------------------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(process.cwd(), 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(process.cwd(), 'views'));

// ------------------------------
// ルーティング
// ------------------------------
app.get('/', (_req: Request, res: Response): void => {
  res.send('ブランチの変更');
});

app.use('/ai/v2', aiV2PageRouter);
app.use('/api/ai/v2', aiV2ApiRouter);


// 【追加2】ルーティング部分（必ず app.use('/chat', chatRouter); より前に書く）
app.use('/chat/v2', chatV2Router);
app.use('/chat', chatRouter);
// チャット画面
app.use('/chat', chatRouter);

// ------------------------------
// サーバー起動（app.listen ではなく httpServer.listen にする）
// ------------------------------
httpServer.listen(port, (): void => {
  console.log(`Server started: http://localhost:${port}`);
});