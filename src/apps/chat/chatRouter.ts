import { Router, Request, Response } from 'express';

const chatRouter = Router();

chatRouter.get('/', (_req: Request, res: Response): void => {
  res.render('chat/index');
});

export default chatRouter;