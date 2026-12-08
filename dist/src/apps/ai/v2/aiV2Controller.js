"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkAiV2Enabled = checkAiV2Enabled;
exports.renderIndex = renderIndex;
exports.getConversations = getConversations;
exports.postConversation = postConversation;
exports.getTurns = getTurns;
exports.postTurn = postTurn;
const aiV2Model_1 = require("./aiV2Model");
const aiV2Service_1 = require("./aiV2Service");
const DISPLAY_TURN_LIMIT = 20;
function parseConversationId(rawId) {
    if (typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId)) {
        return null;
    }
    const num = Number(rawId);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
}
function sendErrorJson(res, status, code, message) {
    res.status(status).json({
        error: { code, message },
    });
}
/**
 * 公開停止チェックミドルウェア（DES-V2-07）
 */
function checkAiV2Enabled(req, res, next) {
    if (process.env.AI_V2_ENABLED === 'false') {
        if (req.originalUrl.startsWith('/api/')) {
            sendErrorJson(res, 503, 'SERVICE_UNAVAILABLE', '現在AI質問機能（V2）は公開停止中です。');
            return;
        }
        res
            .status(503)
            .send('<h1>503 Service Unavailable</h1><p>現在AI質問機能（V2）は公開停止中です。</p>');
        return;
    }
    next();
}
/**
 * GET /ai/v2/ - V2画面レンダリング
 */
function renderIndex(_req, res) {
    res.render('ai/v2/index');
}
/**
 * GET /api/ai/v2/conversations - 会話一覧取得
 */
async function getConversations(_req, res, next) {
    try {
        const rows = await (0, aiV2Model_1.findAllConversations)();
        res.status(200).json({
            conversations: rows.map((c) => ({
                id: c.id,
                title: c.title,
                createdAt: c.created_at,
                updatedAt: c.updated_at,
            })),
        });
    }
    catch (err) {
        next(err);
    }
}
/**
 * POST /api/ai/v2/conversations - 新規会話作成
 */
async function postConversation(req, res, next) {
    try {
        const rawTitle = typeof req.body?.title === 'string' ? req.body.title : '新しい会話';
        if (rawTitle.trim().length > 100) {
            sendErrorJson(res, 400, 'VALIDATION_ERROR', '会話タイトルは100文字以内で指定してください。');
            return;
        }
        const created = await (0, aiV2Model_1.createConversation)(rawTitle);
        res.status(201).json({
            conversation: {
                id: created.id,
                title: created.title,
                createdAt: created.created_at,
                updatedAt: created.updated_at,
            },
        });
    }
    catch (err) {
        next(err);
    }
}
/**
 * GET /api/ai/v2/conversations/:id/turns - 画面表示用履歴取得（直近20往復）
 */
async function getTurns(req, res, next) {
    try {
        const conversationId = parseConversationId(req.params.id);
        if (!conversationId) {
            sendErrorJson(res, 400, 'INVALID_ID', '会話IDは1以上の整数で指定してください。');
            return;
        }
        const conversation = await (0, aiV2Model_1.findConversationById)(conversationId);
        if (!conversation) {
            sendErrorJson(res, 404, 'NOT_FOUND', '指定された会話が見つかりません。');
            return;
        }
        const turns = await (0, aiV2Model_1.findRecentTurnsForDisplay)(conversationId, DISPLAY_TURN_LIMIT);
        res.status(200).json({
            conversation: {
                id: conversation.id,
                title: conversation.title,
            },
            turns: turns.map((t) => ({
                id: t.id,
                conversationId: t.conversation_id,
                userMessage: t.user_message,
                modelMessage: t.model_message,
                createdAt: t.created_at,
            })),
            limit: DISPLAY_TURN_LIMIT,
        });
    }
    catch (err) {
        next(err);
    }
}
/**
 * POST /api/ai/v2/conversations/:id/turns - 質問送信・1往復保存
 */
async function postTurn(req, res, next) {
    try {
        const conversationId = parseConversationId(req.params.id);
        if (!conversationId) {
            sendErrorJson(res, 400, 'INVALID_ID', '会話IDは1以上の整数で指定してください。');
            return;
        }
        const { turn, conversation } = await (0, aiV2Service_1.sendTurnToConversation)(conversationId, req.body?.question);
        res.status(201).json({
            turn: {
                id: turn.id,
                conversationId: turn.conversation_id,
                userMessage: turn.user_message,
                modelMessage: turn.model_message,
                createdAt: turn.created_at,
            },
            conversation: {
                id: conversation.id,
                title: conversation.title,
                updatedAt: conversation.updated_at,
            },
        });
    }
    catch (err) {
        if (err instanceof aiV2Service_1.AppHttpError) {
            sendErrorJson(res, err.status, err.code, err.message);
            return;
        }
        next(err);
    }
}
