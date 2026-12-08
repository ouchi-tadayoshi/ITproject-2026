"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppHttpError = void 0;
exports.sendTurnToConversation = sendTurnToConversation;
const genai_1 = require("@google/genai");
const aiV2Model_1 = require("./aiV2Model");
const MAX_QUESTION_LENGTH = 2000;
const CONTEXT_TURN_LIMIT = 5;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
class AppHttpError extends Error {
    status;
    code;
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}
exports.AppHttpError = AppHttpError;
function getGeminiClient() {
    const apiKey = process.env.AI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
        throw new AppHttpError(503, 'AI_CONFIG_ERROR', 'AI APIキーが設定されていないため応答を生成できません。');
    }
    return new genai_1.GoogleGenAI({ apiKey });
}
/**
 * 指定会話への質問送信・コンテキスト付き応答生成・1往復保存（DES-V2-05）
 */
async function sendTurnToConversation(conversationId, rawQuestion) {
    // ステップ1: 入力検証と会話の存在確認
    if (typeof rawQuestion !== 'string') {
        throw new AppHttpError(400, 'VALIDATION_ERROR', '質問文は文字列で指定してください。');
    }
    const trimmedQuestion = rawQuestion.trim();
    if (trimmedQuestion.length === 0) {
        throw new AppHttpError(400, 'VALIDATION_ERROR', '質問文を入力してください。');
    }
    if (trimmedQuestion.length > MAX_QUESTION_LENGTH) {
        throw new AppHttpError(400, 'VALIDATION_ERROR', `質問文は${MAX_QUESTION_LENGTH}文字以内で入力してください。`);
    }
    const existingConversation = await (0, aiV2Model_1.findConversationById)(conversationId);
    if (!existingConversation) {
        throw new AppHttpError(404, 'NOT_FOUND', '指定された会話が見つかりません。');
    }
    // ステップ2: 同じ会話の履歴取得（直近5往復）
    const recentTurns = await (0, aiV2Model_1.findRecentTurnsForContext)(conversationId, CONTEXT_TURN_LIMIT);
    // ステップ3: Gemini用メッセージ配列の組み立て
    const contents = [];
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
    }
    catch (err) {
        if (err instanceof AppHttpError) {
            throw err;
        }
        console.error('[AI V2] Gemini API Error:', err);
        throw new AppHttpError(502, 'AI_UPSTREAM_ERROR', 'AIからの応答取得に失敗しました。時間をおいて再度お試しください。');
    }
    if (!modelMessage) {
        throw new AppHttpError(502, 'AI_EMPTY_RESPONSE', 'AIから有効な回答が返されませんでした。');
    }
    // ステップ5 & 6: 1往復の保存と結果返却
    return (0, aiV2Model_1.createTurnAndTouchConversation)(conversationId, trimmedQuestion, modelMessage);
}
