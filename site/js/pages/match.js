// TV2 (bố cục) + TV4 (gọi AI): trang Gợi ý hội nghị bằng AI.
// Khung trang nằm trong match.html; file này nối form với ui/ai-session.js và dựng kết quả bằng hàng xếp hạng chung.
import { DESCRIPTION_MAX, warmUp } from '../ai-match-client.js';
import { initCommonUI } from '../common.js';
import { AI_API_BASE } from '../config.js';
import { ROUTES } from '../routes.js';
import { getSavedIds } from '../saved-store.js';
import { bindAiSession, createExampleChips, createResultList } from '../ui/ai-session.js';
import { showState } from '../ui/state.js';

initCommonUI('match');

const form = document.querySelector('#match-form');
const textarea = document.querySelector('#match-description');
const hint = document.querySelector('#match-count');
const submit = form.querySelector('button[type=submit]');
const status = document.querySelector('#match-status');
const output = document.querySelector('#match-output');

let savedIds = getSavedIds().ids;
window.addEventListener('saved:changed', (event) => {
  if (Array.isArray(event.detail?.ids)) savedIds = event.detail.ids;
});

// Hàng xếp hạng đầy đủ (có nút Lưu); giữ savedIds để lần dựng sau hiện đúng trạng thái đã lưu.
function renderResults(results, now) {
  return createResultList(results, now, {
    savedIds,
    onSavedChange: (ids) => { savedIds = ids; },
  });
}

// Form thu lại làm trang ngắn đi: nếu đầu phần kết quả đã trôi khỏi khung nhìn thì cuộn tới.
function revealResults(view) {
  if (view !== 'result') return;
  const { top } = status.getBoundingClientRect();
  const headerHeight = document.querySelector('.site-header')?.offsetHeight ?? 0; // header dính che phần trên khung nhìn
  if (top >= headerHeight && top < window.innerHeight) return;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  status.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
}

// Ghi câu hỏi lên URL để chia sẻ link; không thêm lịch sử mới cho mỗi lần hỏi.
function rememberQuestion(description) {
  const url = new URL(window.location.href);
  url.searchParams.set('q', description);
  window.history.replaceState({}, '', url);
}

if (!AI_API_BASE) {
  form.querySelectorAll('textarea, button').forEach((control) => { control.disabled = true; });
  showState(output, {
    kind: 'empty',
    title: 'Tính năng AI chưa bật trên bản này',
    message: 'Bản đang xem chưa kết nối máy chủ AI. Bạn vẫn có thể lọc hội nghị theo lĩnh vực, hạng và thời gian.',
    action: { label: 'Mở trang Hội nghị', href: ROUTES.conferences },
  });
} else {
  // Vào trang là đánh thức backend (Render ngủ sau 15 phút) trong lúc người dùng còn đang gõ mô tả.
  warmUp(AI_API_BASE);
  const session = bindAiSession({
    apiBase: AI_API_BASE, form, textarea, hint, submit, status, output,
    renderResults,
    onResult: rememberQuestion,
    onViewChange: revealResults,
  });
  document.querySelector('[data-examples]').replaceWith(createExampleChips((text) => {
    session.fill(text);
    textarea.focus();
  }));

  // Mở từ widget hoặc link chia sẻ: điền sẵn và gợi ý ngay. Câu vừa hỏi ở widget nằm trong cache
  // của server nên không tốn thêm lượt AI. Cuộc trò chuyện của widget đã khôi phục (cùng tab) thì giữ nguyên,
  // không hỏi lại để khỏi mất các lượt hỏi tiếp.
  const question = (new URLSearchParams(window.location.search).get('q') ?? '').trim().slice(0, DESCRIPTION_MAX);
  if (question && session.description !== question) {
    session.fill(question);
    form.requestSubmit();
  }
}
