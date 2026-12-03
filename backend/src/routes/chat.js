// POST /api/chat: kiểm tra đầu vào rồi chuyển cho luồng chatbot trong chat.js.
import { Router } from 'express';
import { invalidInput } from '../errors.js';
import { createLimiter } from '../middleware/rate-limit.js';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateChatBody(body, limits) {
  if (!isPlainObject(body)) throw invalidInput('Body phải là JSON object.');
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (message.length < limits.chatMessageMin || message.length > limits.chatMessageMax) {
    throw invalidInput(`Tin nhắn cần từ ${limits.chatMessageMin} đến ${limits.chatMessageMax} ký tự.`);
  }
  for (const key of ['context', 'filters']) {
    if (body[key] != null && !isPlainObject(body[key])) throw invalidInput(`${key} phải là object.`);
  }
  if (body.askSeries != null && typeof body.askSeries !== 'string') throw invalidInput('askSeries phải là chuỗi.');
  return { message, context: body.context ?? null, filters: body.filters ?? null, askSeries: body.askSeries ?? null };
}

export function createChatRouter({ config, chatService }) {
  const { limits } = config;
  const router = Router();

  router.post(
    '/chat',
    // Cùng hai tầng như /api/match nhưng hạn mức rộng hơn vì một cuộc trò chuyện có nhiều lượt.
    createLimiter({ windowMs: 60_000, limit: limits.chatPerMinute }),
    createLimiter({ windowMs: 24 * 60 * 60_000, limit: limits.chatPerDay }),
    async (req, res) => {
      const result = await chatService.chat(validateChatBody(req.body, limits));
      res.set('Cache-Control', 'no-store').json(result);
    },
  );

  return router;
}
