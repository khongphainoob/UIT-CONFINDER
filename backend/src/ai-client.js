// Cổng duy nhất để gọi Gemini: kiểm tra cấu hình, tính ngân sách, thử model dự phòng.
// /api/match và /api/chat cùng dùng, nên mọi lượt gọi đều đi qua ngân sách chung.
import { HttpError, aiUnavailable } from './errors.js';

/**
 * @param {{ config: object, budget: ReturnType<import('./ai-budget.js').createAiBudget>,
 *           generate: typeof import('./gemini.js').generateJson }} deps
 */
export function createAiClient({ config, budget, generate }) {
  // Một lần gọi bằng một model; luôn trả lượt về ngân sách dù thành công hay lỗi.
  async function callModel(model, request, timeoutMs) {
    const release = budget.acquire();
    try {
      return await generate({ ...config.gemini, model }, { ...request, timeoutMs });
    } finally {
      release();
    }
  }

  return {
    // Gọi model chính; model chính báo 429/5xx và có GEMINI_FALLBACK_MODEL thì thử model dự phòng đúng một lần.
    async call(request, timeoutMs) {
      const { apiKey, model, fallbackModel } = config.gemini;
      if (!apiKey || !model) throw aiUnavailable('Server chưa cấu hình Gemini.');
      try {
        return await callModel(model, request, timeoutMs);
      } catch (error) {
        if (!error.retryable || !fallbackModel || fallbackModel === model) throw error;
        return callModel(fallbackModel, request, timeoutMs);
      }
    },

    // Lỗi "AI không dùng được lúc này" (503: lỗi, hết giờ, hết ngân sách, bận, chưa cấu hình).
    // Khác lỗi 422 (nội dung bị chặn) và lỗi lập trình: hai loại đó không đáng chuyển sang dự phòng.
    isDown: (error) => error instanceof HttpError && error.status === 503,
  };
}
