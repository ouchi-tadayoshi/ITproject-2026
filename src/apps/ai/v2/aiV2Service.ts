import { GoogleGenAI } from '@google/genai';
import {
  Conversation,
  Turn,
  createTurnAndTouchConversation,
  findConversationById,
  findRecentTurnsForContext,
} from './aiV2Model';

const MAX_QUESTION_LENGTH = 2000;
const CONTEXT_TURN_LIMIT = 5;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

export class AppHttpError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.AI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AppHttpError(
      503,
      'AI_CONFIG_ERROR',
      'AI APIキーが設定されていないため応答を生成できません。'
    );
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * 指定会話への質問送信・コンテキスト付き応答生成・1往復保存（DES-V2-05）
 */
export async function sendTurnToConversation(
  conversationId: number,
  rawQuestion: unknown
): Promise<{ turn: Turn; conversation: Conversation }> {
  // ステップ1: 入力検証と会話の存在確認
  if (typeof rawQuestion !== 'string') {
    throw new AppHttpError(400, 'VALIDATION_ERROR', '質問文は文字列で指定してください。');
  }
  const trimmedQuestion = rawQuestion.trim();
  if (trimmedQuestion.length === 0) {
    throw new AppHttpError(400, 'VALIDATION_ERROR', '質問文を入力してください。');
  }
  if (trimmedQuestion.length > MAX_QUESTION_LENGTH) {
    throw new AppHttpError(
      400,
      'VALIDATION_ERROR',
      `質問文は${MAX_QUESTION_LENGTH}文字以内で入力してください。`
    );
  }

  const existingConversation = await findConversationById(conversationId);
  if (!existingConversation) {
    throw new AppHttpError(404, 'NOT_FOUND', '指定された会話が見つかりません。');
  }

  // ステップ2: 同じ会話の履歴取得（直近5往復）
  const recentTurns = await findRecentTurnsForContext(conversationId, CONTEXT_TURN_LIMIT);

  // ステップ3: Gemini用メッセージ配列の組み立て
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const t of recentTurns) {
    contents.push({ role: 'user', parts: [{ text: t.user_message }] });
    contents.push({ role: 'model', parts: [{ text: t.model_message }] });
  }
  contents.push({ role: 'user', parts: [{ text: trimmedQuestion }] });

  // ステップ4: Gemini API呼び出し
  let modelMessage = '';
  try {
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents,
    });
    modelMessage = (response.text ?? '').trim();
  } catch (err) {
    if (err instanceof AppHttpError) {
      throw err;
    }
    console.error('[AI V2] Gemini API Error:', err);
    throw new AppHttpError(
      502,
      'AI_UPSTREAM_ERROR',
      'AIからの応答取得に失敗しました。時間をおいて再度お試しください。'
    );
  }

  if (!modelMessage) {
    throw new AppHttpError(
      502,
      'AI_EMPTY_RESPONSE',
      'AIから有効な回答が返されませんでした。'
    );
  }

  // ステップ5 & 6: 1往復の保存と結果返却
  return createTurnAndTouchConversation(conversationId, trimmedQuestion, modelMessage);
}