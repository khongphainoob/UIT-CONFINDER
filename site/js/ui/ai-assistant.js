// TV4 (DOM) + TV2 (style): widget "Gợi ý hội nghị bằng AI" nổi ở góc phải, có trên mọi trang trừ trang Gợi ý AI.
// Phần chung (gửi yêu cầu, trạng thái, chip "AI hiểu là") ở ./ai-session.js; file này dựng khung nổi, kết quả dùng hàng bản gọn.
import { warmUp } from '../ai-match-client.js';
import { createIcon } from '../common.js';
import { ROUTES } from '../routes.js';
import { bindAiSession, createExampleChips, createResultList, element, formatCount } from './ai-session.js';

export function initAiAssistant({ apiBase }) {
  if (!apiBase || document.querySelector('.ai-assistant')) return;

  const root = element('div', 'ai-assistant');

  // ---------- nút nổi ----------
  const fab = element('button', 'ai-fab');
  fab.type = 'button';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'ai-panel');
  fab.append(createIcon('sparkles', 'icon ai-fab__icon'), element('span', 'ai-fab__label', 'Hỏi AI'));

  // ---------- panel ----------
  const panel = element('section', 'ai-panel');
  panel.id = 'ai-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'ai-panel-title');

  const head = element('header', 'ai-panel__head');
  const title = element('h2', 'ai-panel__title');
  title.id = 'ai-panel-title';
  title.append(createIcon('sparkles'), 'Gợi ý hội nghị bằng AI');
  const close = element('button', 'icon-button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Đóng khung gợi ý');
  close.append(createIcon('x'));
  head.append(title, close);

  const form = element('form', 'ai-form');
  const label = element('label', 'field', 'Mô tả đề tài và mong muốn của bạn');
  const textarea = element('textarea');
  textarea.name = 'description';
  textarea.rows = 4;
  textarea.placeholder = 'Ví dụ: đề tài, khu vực muốn đi, hạng tối thiểu, còn bao lâu để viết bài…';
  const hint = element('span', 'field__hint ai-form__count', formatCount(0));
  hint.id = 'ai-description-hint';
  textarea.setAttribute('aria-describedby', hint.id);
  label.append(textarea, hint);
  const submit = element('button', 'button ai-form__submit', 'Gợi ý cho tôi');
  submit.type = 'submit';
  const examples = createExampleChips((text) => {
    session.fill(text);
    updateFullLink();
    textarea.focus();
  });
  form.append(label, examples, submit);

  const status = element('div', 'ai-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const output = element('div', 'ai-output');
  const body = element('div', 'ai-panel__body');
  body.append(form, status, output);

  // Chân panel: nhắc kiểm tra nguồn + mở trang đầy đủ kèm câu đang gõ (server có cache nên không tốn thêm lượt AI).
  const foot = element('div', 'ai-panel__foot');
  const note = element('p', 'ai-panel__note', 'AI có thể sai. Luôn kiểm tra hạn trên trang chính thức.');
  const fullLink = element('a', 'ai-panel__full', 'Mở trang đầy đủ');
  fullLink.append(createIcon('right'));
  foot.append(note, fullLink);

  // Ô "Hỏi tiếp" ghim ở đáy panel, ngoài vùng cuộn; chỉ hiện sau khi đã có kết quả.
  const composerHost = element('div', 'ai-panel__composer');
  composerHost.hidden = true;

  panel.append(head, body, composerHost, foot);
  root.append(panel, fab);
  document.body.append(root);

  const session = bindAiSession({
    apiBase, form, textarea, hint, submit, status, output, composerHost,
    renderResults: (results, now) => createResultList(results, now, { compact: true }),
    onViewChange(view) {
      panel.dataset.view = view;
      body.scrollTop = 0;
    },
  });

  // Cùng breakpoint với CSS: dưới 48rem panel che kín trang nên là hộp thoại modal.
  const fullscreen = matchMedia('(max-width: 47.99rem)');
  function syncModal() {
    if (fullscreen.matches) panel.setAttribute('aria-modal', 'true');
    else panel.removeAttribute('aria-modal');
  }
  syncModal();
  fullscreen.addEventListener('change', syncModal);

  // Màn kết quả đã ẩn ô mô tả: focus nút Sửa, đang chờ (Sửa bị khóa) thì focus nút đóng.
  const focusStart = () => (form.hidden ? output.querySelector('.ai-summary__edit:not(:disabled)') ?? close : textarea).focus();

  function updateFullLink() {
    const text = textarea.value.trim();
    // Phòng routes.js cũ trong cache chưa có khóa match (xem common.js).
    const matchPage = ROUTES.match ?? 'match.html';
    fullLink.href = text ? `${matchPage}?q=${encodeURIComponent(text)}` : matchPage;
  }
  updateFullLink();

  function setOpen(open) {
    fab.setAttribute('aria-expanded', String(open));
    if (open) {
      warmUp(apiBase); // đánh thức backend (Render ngủ) ngay khi mở, trước khi người dùng gõ xong
      panel.hidden = false;
      // đợi một khung hình để transition chạy từ trạng thái đóng sang mở
      requestAnimationFrame(() => { panel.dataset.state = 'open'; });
      focusStart();
      // Đã có hội thoại thì mở ra là thấy lượt mới nhất, như khung chat thông thường.
      if (output.querySelector('.ai-thread > li')) body.scrollTop = body.scrollHeight;
      return;
    }
    panel.dataset.state = 'closed';
    // tắt hẳn sau hiệu ứng; hẹn giờ dự phòng khi người dùng chọn giảm chuyển động
    const hide = () => { if (panel.dataset.state === 'closed') panel.hidden = true; };
    panel.addEventListener('transitionend', hide, { once: true });
    setTimeout(hide, 300);
    fab.focus();
  }

  fab.addEventListener('click', () => setOpen(fab.getAttribute('aria-expanded') !== 'true'));
  close.addEventListener('click', () => setOpen(false));
  // Nghe ở document: lúc chờ, form bị ẩn nên focus rơi về body, ngoài panel.
  document.addEventListener('keydown', (event) => {
    if (fab.getAttribute('aria-expanded') !== 'true') return;
    const active = document.activeElement;
    const inside = panel.contains(active);
    if (event.key === 'Escape' && (inside || active === document.body || fullscreen.matches)) {
      setOpen(false);
    } else if (event.key === 'Tab' && fullscreen.matches) {
      const stops = [...panel.querySelectorAll('a[href], button:not(:disabled), textarea, input:not(:disabled)')]
        .filter((node) => node.getClientRects().length);
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (inside && active !== edge) return;
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0]).focus();
    }
  });
  textarea.addEventListener('input', updateFullLink);
}
