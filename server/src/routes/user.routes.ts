import { Router } from 'express';
import { searchUsersHandler } from '../controllers/share.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const userRouter = Router();

userRouter.use(requireAuth);
userRouter.get('/search', asyncHandler(searchUsersHandler));
