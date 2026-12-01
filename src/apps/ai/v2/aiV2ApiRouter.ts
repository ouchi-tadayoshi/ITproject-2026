import { Router } from 'express';
import {
  checkAiV2Enabled,
  getConversations,
  getTurns,
  postConversation,
  postTurn,
} from './aiV2Controller';

const aiV2ApiRouter = Router();

aiV2ApiRouter.use(checkAiV2Enabled);
aiV2ApiRouter.get('/conversations', getConversations);
aiV2ApiRouter.post('/conversations', postConversation);
aiV2ApiRouter.get('/conversations/:id/turns', getTurns);
aiV2ApiRouter.post('/conversations/:id/turns', postTurn);

export default aiV2ApiRouter;