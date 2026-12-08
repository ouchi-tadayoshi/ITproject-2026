"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const chatRouter = (0, express_1.Router)();
chatRouter.get('/', (_req, res) => {
    res.render('chat/index');
});
exports.default = chatRouter;
