import 'dotenv/config';
import http from 'http';
import express, { Request, Response } from 'express';
import path from 'path';
import { Server } from 'socket.io';
import { pool } from './db';
import { aiV2PageRouter } from './src/apps/ai/v2/aiV2PageRouter';
import aiV2ApiRouter from './src/apps/ai/v2/aiV2ApiRouter';
import chatRouter from './src/apps/chat/chatRouter';

const app = express();
const port: number = Number(process.env.PORT) || 3000;

// Express を乗せた HTTP サーバーを作成
const httpServer = http.createServer(app);

// HTTP サーバーに Socket.IO を紐づけ（WebSocket限定）
const io = new Server(httpServer, {
  transports: ['websocket'],
});

// Socket.IO 接続ログ（工程Aの確認用）
io.on('connection', (socket) => {
  console.log(`[Socket.IO] 接続しました: id=${socket.id}`);

  socket.on('disconnect', (reason) => {
    console.log(`[Socket.IO] 切断しました: id=${socket.id}, reason=${reason}`);
  });
});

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

// チャット画面
app.use('/chat', chatRouter);

// ------------------------------
// サーバー起動（app.listen ではなく httpServer.listen にする）
// ------------------------------
httpServer.listen(port, (): void => {
  console.log(`Server started: http://localhost:${port}`);
});