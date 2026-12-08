"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.aiV2PageRouter = void 0;
const express_1 = require("express");
exports.aiV2PageRouter = (0, express_1.Router)();
exports.aiV2PageRouter.get(['/', ''], (_req, res) => {
    res.render('ai/v2/index');
});
