// TV4: phần thuần của khung hỏi tiếp (không đụng DOM, test được bằng node --test).
// Hợp đồng API: docs/ai-assistant.md, mục POST /api/chat. DOM nằm ở js/ui/ai-session.js.
// Server không lưu hội thoại: trình duyệt giữ "context" và gửi lại mỗi lượt (sessionStorage, mất khi đóng tab).
import { isValidResult, postApi } from './ai-match-client.js';

export const CHAT_MESSAGE_MIN = 2;
export const CHAT_MESSAGE_MAX = 500;
// Khớp mặc định chatMaxTurns của server; server mới là nơi quyết định, đây chỉ để giao diện báo sớm.
export const CHAT_MAX_TURNS = 8;
export const SESSION_TTL_MS = 30 * 60 * 1000; // để im quá 30 phút thì coi là cuộc trò chuyện mới
export const SESSION_KEY = 'uit-confinder:ai-chat';
const REMEMBERED_CONFERENCES = 5;
const TOPIC_MAX = 800;
const RESPONSE_TYPES = ['results', 'answer', 'clarify', 'offTopic', 'limit'];

export const CHAT_SUGGESTIONS = Object.freeze([
  'Chỉ lấy hạng CORE A',
  'Hội nghị đầu tiên là gì, hạn khi nào?',
  'Tóm tắt chủ đề của hội nghị đầu tiên',
]);

export function validateChatMessage(text) {
  const length = String(text ?? '').trim().length;
  if (length < CHAT_MESSAGE_MIN) return { ok: false, message: 'Hãy nhập câu hỏi hoặc yêu cầu tinh chỉnh.' };
  if (length > CHAT_MESSAGE_MAX) return { ok: false, message: `Tin nhắn tối đa ${CHAT_MESSAGE_MAX} ký tự.` };
  return { ok: true, message: '' };
}

// Link từ dữ liệu chỉ cho mở khi là http/https.
export function safeHref(url) {
  try {
    const parsed = new URL(String(url ?? ''));
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

function isValidAnswer(data) {
  return typeof data.answer === 'string'
    && Array.isArray(data.conferences)
    && data.conferences.every((item) => item && typeof item.id === 'string' && Array.isArray(item.rows)
      && item.rows.every((row) => row && typeof row.label === 'string' && typeof row.value === 'string'));
}

export function isValidChat(data) {
  if (!data || typeof data !== 'object' || !RESPONSE_TYPES.includes(data.type)) return false;
  if (!data.context || typeof data.context !== 'object' || !Number.isInteger(data.context.turn)) return false;
  if (data.type === 'results') return isValidResult(data);
  if (data.type === 'answer') return isValidAnswer(data);
  if (data.type === 'clarify') {
    return data.reason !== 'ambiguous'
      || (Array.isArray(data.options) && data.options.every((option) => typeof option?.seriesKey === 'string' && typeof option?.label === 'string'));
  }
  return true;
}

/**
 * Gọi POST /api/chat. Không throw, cùng dạng trả về với requestMatch.
 * filters: bộ lọc đã sửa bằng chip (bỏ qua bước AI); askSeries: hội nghị người dùng chọn khi tên bị trùng.
 */
export function requestChat({ apiBase, message, context, filters = null, askSeries = null, ...options }) {
  const body = { message, context };
  if (filters) body.filters = filters;
  if (askSeries) body.askSeries = askSeries;
  return postApi({ apiBase, path: '/api/chat', body, validate: isValidChat, ...options });
}

// Câu hỏi đầu tiên đi qua /api/match nên ngữ cảnh cho lượt sau được dựng từ kết quả của nó.
export function contextFromMatch(data, description) {
  return {
    filters: data.parsedFilters ?? null,
    conferences: data.results.map((item) => item.edition.seriesKey).filter(Boolean).slice(0, REMEMBERED_CONFERENCES),
    topic: String(description ?? '').slice(0, TOPIC_MAX),
    turn: 1,
  };
}

// Lượt hỏi tiếp trả danh sách mới thì chỉ giữ số lượng trong luồng hội thoại (danh sách đầy đủ nằm ở khối kết quả phía trên).
export function slimTurn(data) {
  if (data.type !== 'results') return data;
  return { type: 'results', count: data.results.length, parseFailed: Boolean(data.parseFailed), rerankFailed: Boolean(data.rerankFailed) };
}

/**
 * Lưu cuộc trò chuyện vào sessionStorage (hoặc nơi lưu giả khi test). Mọi lỗi (bị chặn, đầy bộ nhớ, JSON hỏng)
 * đều bị nuốt: khi đó chỉ mất tính năng nhớ qua lần tải lại trang, hội thoại đang mở vẫn chạy bình thường.
 */
export function createChatStore(storage, { now = Date.now, key = SESSION_KEY } = {}) {
  return {
    load() {
      try {
        const saved = JSON.parse(storage.getItem(key));
        const fresh = saved && saved.v === 1 && now() - saved.savedAt < SESSION_TTL_MS;
        const valid = fresh && typeof saved.description === 'string' && isValidResult(saved.current)
          && Array.isArray(saved.turns) && saved.context && Number.isInteger(saved.context.turn);
        return valid ? saved : null;
      } catch {
        return null;
      }
    },
    save(state) {
      try {
        storage.setItem(key, JSON.stringify({ v: 1, savedAt: now(), ...state }));
      } catch {
        // đầy bộ nhớ hoặc bị chặn: bỏ qua
      }
    },
    clear() {
      try {
        storage.removeItem(key);
      } catch {
        // bị chặn: bỏ qua
      }
    },
  };
}

// sessionStorage có thể không tồn tại hoặc ném lỗi khi đọc (chế độ riêng tư, chặn cookie): lúc đó lưu tạm trong bộ nhớ.
export function pickStorage(win = globalThis) {
  try {
    const probe = `${SESSION_KEY}:probe`;
    win.sessionStorage.setItem(probe, '1');
    win.sessionStorage.removeItem(probe);
    return win.sessionStorage;
  } catch {
    const memory = new Map();
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, String(value)),
      removeItem: (key) => memory.delete(key),
    };
  }
}
