import { Router } from 'express';

export const aiV2PageRouter = Router();

aiV2PageRouter.get(['/', ''], (_req, res) => {
  res.render('ai/v2/index');
});