// TV4: phần dùng chung giữa widget "Hỏi AI" (ui/ai-assistant.js) và trang Gợi ý AI (pages/match.js).
// Gắn vào form có sẵn: đếm ký tự, gửi yêu cầu, trạng thái chờ, đếm ngược khi bị giới hạn,
// chip "AI hiểu là", thông báo. Danh sách kết quả do nơi gọi tự dựng (widget thẻ gọn, trang thẻ đầy đủ).
// Mọi chữ do người dùng hoặc AI tạo ra đều gắn bằng textContent, không dùng innerHTML.
import {
  DESCRIPTION_MAX, calendarHref, describeRelaxed, filtersToChips, removeFilterChip, requestMatch,
  safeExploreHref, summarizeDescription, validateDescription,
} from '../ai-match-client.js';
import {
  CHAT_MAX_TURNS, CHAT_MESSAGE_MAX, CHAT_SUGGESTIONS, contextFromMatch, createChatStore, pickStorage,
  requestChat, safeHref, slimTurn, validateChatMessage,
} from '../ai-chat-client.js';
import { createIcon } from '../common.js';
import { formatDateGMT7, formatTimeGMT7, getCountdownText, getNextSubmission, getUrgencyInfo } from '../deadline-utils.js';
import { ROUTES } from '../routes.js';
import { createQuality, createRibbon, createSaveButton, formatSourceTime } from './edition-card.js';

export const EXAMPLES = Object.freeze([
  'Tôi làm bảo mật cho AI agent, phát hiện prompt injection, muốn nộp ở châu Á trong 3 tháng tới, CCF B trở lên.',
  'Mình nghiên cứu federated learning trên thiết bị di động, muốn tìm hội nghị tổ chức tại Việt Nam.',
  'Đề tài kiểm thử phần mềm tự động bằng LLM, cần hội nghị CORE A trở lên còn hạn full paper.',
]);
// Nhãn ngắn trên chip, cùng thứ tự EXAMPLES.
export const EXAMPLE_LABELS = Object.freeze(['Bảo mật AI agent', 'Federated learning', 'Kiểm thử bằng LLM']);
const DUE_LABELS = { abstract: 'Hạn abstract', paper: 'Hạn full paper' };
// Chữ chạy trong lúc chờ: server không báo từng bước, đây chỉ để người dùng biết hệ thống đang làm gì.
const PROGRESS = ['Đang đọc yêu cầu của bạn…', 'Đang lọc hội nghị phù hợp…', 'Đang xếp hạng và viết lý do…'];
const PROGRESS_MS = 1800;
const KEYWORDS_SHOWN = 4;
const SUBMIT_LABEL = 'Gợi ý cho tôi';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function formatCount(length) {
  return `${length.toLocaleString('vi')}/${DESCRIPTION_MAX.toLocaleString('vi')} ký tự`;
}

// Chip ví dụ: bấm là điền câu mẫu vào ô mô tả.
export function createExampleChips(onPick) {
  const examples = element('div', 'ai-form__examples');
  examples.setAttribute('aria-label', 'Câu ví dụ');
  EXAMPLES.forEach((text, i) => {
    const chip = element('button', 'chip');
    chip.type = 'button';
    chip.title = text;
    chip.append(element('span', 'chip__face', EXAMPLE_LABELS[i]));
    chip.addEventListener('click', () => onPick(text));
    examples.append(chip);
  });
  return examples;
}

function createThinking() {
  const box = element('div', 'ai-thinking');
  box.setAttribute('aria-hidden', 'true');
  const dots = element('span', 'ai-thinking__dots');
  dots.append(element('span'), element('span'), element('span'));
  const skeleton = element('div', 'skeleton');
  for (const modifier of ['title', '', 'short']) {
    skeleton.append(element('span', modifier ? `skeleton-line skeleton-line--${modifier}` : 'skeleton-line'));
  }
  box.append(dots, skeleton);
  return box;
}

// Một hàng kết quả: hạng, tên, điểm, lý do, rồi các thông tin hạn. Bản gọn (widget) bỏ phần mở rộng và nút Lưu.
function createResultRow(item, index, now, { compact, savedIds, onSavedChange }) {
  const { edition } = item;
  const submission = getNextSubmission(edition, { now });
  const deadline = submission.deadline;
  const row = element('li', 'ai-row');
  row.style.setProperty('--i', String(index)); // độ trễ xuất hiện lần lượt, tính trong CSS

  const head = element('div', 'ai-row__head');
  const rank = element('span', 'ai-row__rank', String(index + 1));
  rank.setAttribute('aria-hidden', 'true');
  const name = element('h3', 'ai-row__name');
  const link = element('a', '', `${edition.acronym}${edition.year ? ` ${edition.year}` : ''}`);
  link.href = `${ROUTES.conference}?id=${encodeURIComponent(edition.id)}`;
  name.append(link);
  const score = element('span', 'ai-row__score');
  score.append(element('span', 'visually-hidden', 'Mức phù hợp '), `${item.score}/100`);
  head.append(rank, name, score);
  row.append(head);
  if (item.reason) row.append(element('p', 'ai-row__reason', item.reason));

  // Cùng điều kiện với createEditionCard: không hiện ngày, mức khẩn, đếm ngược cho mốc không chắc chắn.
  const instant = deadline?.instant ? Date.parse(deadline.instant) : Number.NaN;
  const showInstant = Number.isFinite(instant) && deadline.precision === 'instant' && !['estimated', 'tba'].includes(deadline.quality);
  const targetTime = showInstant ? instant : Number.NaN;
  const facts = element('div', 'ai-row__facts');
  const due = element('span', 'ai-row__due', `${DUE_LABELS[deadline?.type] ?? 'Hạn nộp'} `);
  let dueText = deadline?.quality === 'tba' ? 'Chưa công bố' : 'Chưa xác định';
  if (showInstant) dueText = formatDateGMT7(deadline.instant);
  due.append(element('span', 'ai-row__date', dueText));
  const urgency = getUrgencyInfo(targetTime, now);
  const tag = element('span', `urgency ${urgency.className}`);
  tag.append(createIcon(urgency.icon), urgency.label);
  facts.append(due, tag);
  if (urgency.level !== 'unknown' && urgency.level !== 'expired') {
    const countdownText = getCountdownText(targetTime, now);
    facts.append(element('span', 'ai-row__countdown', countdownText.charAt(0).toLocaleUpperCase('vi') + countdownText.slice(1)));
  }
  facts.append(createQuality(deadline));
  if (submission.status === 'closed') facts.append(element('span', 'ai-row__closed', 'Kỳ này đã đóng hạn'));
  facts.append(...[createRibbon('CORE', edition.ranks?.core), createRibbon('CCF', edition.ranks?.ccf)].filter(Boolean));
  if (edition.place) facts.append(element('span', 'ai-row__place', edition.place));
  if (!compact) facts.append(createSaveButton(edition, row, savedIds, onSavedChange));
  row.append(facts);
  if (compact) return row;

  const more = element('details', 'ai-row__more');
  more.open = index === 0;
  more.append(element('summary', '', 'Chi tiết hạn và chủ đề khớp'));
  more.append(element('p', 'ai-row__full-name', edition.name || 'Chưa có tên đầy đủ'));
  if (showInstant) {
    more.append(element('p', 'ai-row__time', `Hạn lúc ${formatTimeGMT7(deadline.instant)}, ngày ${formatDateGMT7(deadline.instant)}`));
    if (deadline.sourceText && deadline.timezone) {
      more.append(element('p', 'ai-row__time', `Giờ nguồn ${formatSourceTime(deadline.sourceText)} ${deadline.timezone}`));
    }
  }
  if (item.matchedTopics?.length) {
    const topics = element('ul', 'ai-row__topics');
    topics.setAttribute('aria-label', 'Chủ đề khớp');
    for (const topic of item.matchedTopics) topics.append(element('li', '', topic));
    more.append(topics);
  }
  const href = calendarHref(edition, submission);
  if (href) {
    const calendar = element('a', 'button button--outline ai-row__calendar');
    calendar.href = href;
    calendar.target = '_blank';
    calendar.rel = 'noopener noreferrer';
    calendar.append(createIcon('calendar'), 'Thêm vào Google Calendar');
    more.append(calendar);
  }
  row.append(more);
  return row;
}

// Danh sách kết quả dùng chung: trang gọi bản đầy đủ, widget gọi { compact: true }.
export function createResultList(results, now, { compact = false, savedIds = [], onSavedChange } = {}) {
  const list = element('ol', compact ? 'ai-rows ai-rows--compact' : 'ai-rows');
  results.forEach((item, index) => list.append(createResultRow(item, index, now, { compact, savedIds, onSavedChange })));
  return list;
}

// ---------- Khung hỏi tiếp (hội thoại sau câu hỏi đầu tiên) ----------
const CLARIFY_TEXT = {
  notFound: (queries) => `Trong dữ liệu không có hội nghị “${queries.join('”, “')}”. Hãy thử tên viết tắt, ví dụ CVPR.`,
  unclear: () => 'Mình chưa hiểu ý bạn. Hãy nói rõ hơn: đề tài, khu vực, hạng, hoặc tên một hội nghị cụ thể.',
  ambiguous: () => 'Có nhiều hội nghị trùng tên này. Bạn muốn hỏi về hội nghị nào?',
};
const OFF_TOPIC_TEXT = 'Mình chỉ giúp tìm hội nghị và giải đáp thông tin về hội nghị. Hãy hỏi về đề tài, hoặc về một hội nghị cụ thể.';
const BUSY_NOTE = 'AI đang bận nên mình trả lời trực tiếp từ dữ liệu.';

// Bảng "Thông tin từ dữ liệu" của một hội nghị: mọi dòng do server dựng từ catalog, link chỉ nhận http/https.
function createFactsTable(conference) {
  const box = element('details', 'ai-facts');
  box.open = true;
  const summary = element('summary', '', 'Thông tin từ dữ liệu');
  const list = element('dl', 'ai-facts__list');
  for (const row of conference.rows) {
    list.append(element('dt', '', row.label));
    const value = element('dd');
    const href = row.href ? safeHref(row.href) : '';
    if (href) {
      const link = element('a', '', row.value);
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      value.append(link);
    } else {
      value.textContent = row.value;
    }
    list.append(value);
  }
  const detail = element('a', 'ai-facts__detail', 'Mở trang chi tiết hội nghị');
  detail.href = `${ROUTES.conference}?id=${encodeURIComponent(conference.id)}`;
  box.append(summary, list, detail);
  return box;
}

// Nội dung một lượt trả lời của hệ thống; onChoose(seriesKey) khi người dùng chọn hội nghị bị trùng tên.
function createAssistantTurn(data, { onChoose, onReset }) {
  const body = element('div', 'ai-turn__body');
  const note = (text) => body.append(element('p', 'ai-turn__note', text));
  if (data.type === 'answer') {
    body.append(element('p', 'ai-turn__text', data.answer));
    if (data.answerSource === 'template' || data.parseFailed) note(BUSY_NOTE);
    for (const conference of data.conferences ?? []) body.append(createFactsTable(conference));
  } else if (data.type === 'results') {
    body.append(element('p', 'ai-turn__text', data.count !== undefined
      ? `Đã cập nhật danh sách phía trên: ${data.count} gợi ý.`
      : `Đã cập nhật danh sách phía trên: ${data.results.length} gợi ý.`));
    if (data.parseFailed) note('AI đang bận, đây là kết quả tìm theo từ khóa.');
  } else if (data.type === 'clarify') {
    body.append(element('p', 'ai-turn__text', CLARIFY_TEXT[data.reason]?.(data.queries ?? []) ?? CLARIFY_TEXT.unclear()));
    if (data.reason === 'ambiguous') {
      const options = element('div', 'ai-turn__options');
      for (const option of data.options) {
        const button = element('button', 'ai-chip', option.label);
        button.type = 'button';
        button.addEventListener('click', () => onChoose(option));
        options.append(button);
      }
      body.append(options);
    }
    if (data.parseFailed) note(BUSY_NOTE);
  } else if (data.type === 'limit') {
    body.append(element('p', 'ai-turn__text', `Cuộc trò chuyện đã đủ ${data.maxTurns ?? CHAT_MAX_TURNS} lượt. Bấm “Bắt đầu lại” để hỏi tiếp.`));
    const reset = element('button', 'button button--outline', 'Bắt đầu lại');
    reset.type = 'button';
    reset.addEventListener('click', onReset);
    body.append(reset);
  } else {
    body.append(element('p', 'ai-turn__text', OFF_TOPIC_TEXT));
  }
  return body;
}

function createTurnItem(role, content) {
  const item = element('li', `ai-turn ai-turn--${role}`);
  item.append(element('span', 'visually-hidden', role === 'user' ? 'Bạn: ' : 'Hệ thống: '));
  item.append(content);
  return item;
}

/**
 * @param {{ apiBase: string, form: HTMLFormElement, textarea: HTMLTextAreaElement, hint: HTMLElement,
 *           submit: HTMLButtonElement, status: HTMLElement, output: HTMLElement,
 *           renderResults: (results: object[], now: number) => Node,
 *           onResult?: (description: string) => void,
 *           onViewChange?: (view: 'ask' | 'result') => void,
 *           composerHost?: HTMLElement }} options composerHost: nơi đặt ô "Hỏi tiếp" (widget ghim ở đáy panel);
 *   bỏ trống thì ô nhập nằm ngay dưới luồng hội thoại.
 */
export function bindAiSession({ apiBase, form, textarea, hint, submit, status, output, renderResults, onResult, onViewChange, composerHost = null }) {
  // Hội thoại sau câu hỏi đầu tiên. Server không lưu gì: context do server trả về, ở đây giữ và gửi lại mỗi lượt;
  // sessionStorage giữ cho tới khi đóng tab để chuyển trang hay tải lại không mất (mô tả ở docs/ai-assistant.md).
  const store = createChatStore(pickStorage());
  let context = null;      // { filters, conferences, topic, turn }
  let turns = [];          // [{ message, display, data }]: dựng lại luồng hội thoại sau khi tải lại trang
  let currentData = null;  // kết quả đang hiện ở khối phía trên
  let resultsBlock = null;
  let chat = null;
  let chatBusy = false;
  let chatCooldown = null;
  let lastFilters = null;
  let lastDescription = '';
  let progressTimer = null;
  let cooldownTimer = null;
  let busy = false;
  let view = 'ask';

  // Hai trạng thái: 'ask' hiện form; 'result' thu form lại, đầu output là dòng tóm tắt + nút Sửa.
  function setView(next) {
    output.querySelector(':scope > .ai-summary')?.remove();
    form.hidden = next === 'result';
    if (next === 'result') {
      const summary = element('div', 'ai-summary');
      summary.append(element('p', 'ai-summary__text', summarizeDescription(lastDescription)));
      const edit = element('button', 'button button--ghost ai-summary__edit', 'Sửa');
      edit.type = 'button';
      edit.setAttribute('aria-label', 'Sửa mô tả');
      edit.disabled = busy;
      edit.addEventListener('click', () => {
        setView('ask');
        textarea.focus();
      });
      summary.append(edit);
      output.prepend(summary);
    }
    if (next !== view) {
      view = next;
      onViewChange?.(next);
    }
  }

  const updateCount = () => { hint.textContent = formatCount(textarea.value.length); };

  function setBusy(value) {
    busy = value;
    submit.disabled = value;
    submit.setAttribute('aria-busy', String(value));
    submit.textContent = value ? 'Đang gợi ý…' : SUBMIT_LABEL;
    clearInterval(progressTimer);
    if (!value) return;
    let step = 0;
    status.textContent = PROGRESS[0];
    progressTimer = setInterval(() => {
      step = Math.min(step + 1, PROGRESS.length - 1);
      status.textContent = PROGRESS[step];
    }, PROGRESS_MS);
    output.replaceChildren(createThinking());
  }

  // Bị giới hạn tần suất: khóa nút và đếm ngược, không để người dùng bấm dồn.
  function startCooldown(seconds) {
    clearInterval(cooldownTimer);
    let left = seconds;
    const tick = () => {
      if (left <= 0) {
        clearInterval(cooldownTimer);
        submit.disabled = false;
        submit.textContent = SUBMIT_LABEL;
        return;
      }
      submit.disabled = true;
      submit.textContent = `Thử lại sau ${left} giây`;
      left -= 1;
    };
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  function showError(error) {
    const alert = element('div', 'ai-alert');
    alert.setAttribute('role', 'alert');
    alert.append(createIcon('alert'), element('p', '', error.message));
    output.replaceChildren(alert);
    status.textContent = '';
    if (error.retryAfter > 0) startCooldown(error.retryAfter);
  }

  function createChipButton(chip, filters, className) {
    const button = element('button', className);
    button.type = 'button';
    button.append(chip.label, createIcon('x'));
    button.setAttribute('aria-label', `Bỏ ${chip.label} rồi gợi ý lại`);
    // Bỏ một tiêu chí là một lượt trong hội thoại: bỏ qua bước AI đọc câu hỏi, giữ nguyên đề tài.
    button.addEventListener('click', () => followUp(`Bỏ “${chip.label}”`, { filters: removeFilterChip(filters, chip.key) }));
    return button;
  }

  // Hai nhóm để không thành "bức tường chip": tiêu chí cứng là chip rõ; từ khóa là thẻ nhạt,
  // chỉ hiện vài cái đầu, phần còn lại mở bằng nút "+N".
  function renderUnderstood(filters) {
    const wrap = element('div', 'ai-understood');
    wrap.append(element('p', 'ai-understood__label', 'AI hiểu là'));
    // Hàng chip cuộn ngang: Chromium không tự cuộn chip đang lộ một phần khi focus bằng bàn phím.
    // Chỉ cuộn khi focus-visible, để bấm chuột không làm chip chạy khỏi con trỏ giữa chừng.
    wrap.addEventListener('focusin', ({ target }) => {
      if (target.matches(':focus-visible')) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    const chips = filtersToChips(filters);
    if (!chips.length) {
      wrap.append(element('p', 'ai-understood__empty', 'Chưa rút ra tiêu chí cụ thể, đang gợi ý theo nội dung mô tả.'));
      return wrap;
    }
    const criteria = chips.filter((chip) => !chip.key.startsWith('keyword:'));
    const keywords = chips.filter((chip) => chip.key.startsWith('keyword:'));
    if (criteria.length) {
      const list = element('div', 'ai-understood__chips');
      list.setAttribute('aria-label', 'Tiêu chí');
      for (const chip of criteria) list.append(createChipButton(chip, filters, 'ai-chip'));
      wrap.append(list);
    }
    if (keywords.length) {
      const list = element('div', 'ai-understood__chips');
      list.setAttribute('aria-label', 'Từ khóa');
      keywords.forEach((chip, i) => {
        const button = createChipButton(chip, filters, 'ai-chip ai-chip--keyword');
        if (i >= KEYWORDS_SHOWN) button.hidden = true;
        list.append(button);
      });
      if (keywords.length > KEYWORDS_SHOWN) {
        const more = element('button', 'ai-chip ai-chip--more', `+${keywords.length - KEYWORDS_SHOWN} từ khóa`);
        more.type = 'button';
        more.addEventListener('click', () => {
          const firstHidden = list.querySelector('[hidden]');
          for (const hidden of list.querySelectorAll('[hidden]')) hidden.hidden = false;
          more.remove();
          firstHidden?.focus();
        });
        list.append(more);
      }
      wrap.append(list);
    }
    return wrap;
  }

  // Khối kết quả: chip "AI hiểu là", ghi chú, danh sách, link sang trang Hội nghị. Hỏi tiếp thay khối này khi danh sách đổi.
  function buildResultsBlock(data) {
    const block = element('div', 'ai-results-block');
    const nodes = [renderUnderstood(data.parsedFilters)];
    const relaxed = describeRelaxed(data.relaxed);
    if (relaxed) nodes.push(element('p', 'ai-info', relaxed));
    // parseFailed: AI không đọc được câu hỏi nên server tìm theo từ khóa; hai thông báo không hiện cùng lúc.
    if (data.parseFailed) nodes.push(element('p', 'ai-info', 'AI đang bận, đây là kết quả tìm theo từ khóa trong câu hỏi của bạn.'));
    else if (data.rerankFailed) nodes.push(element('p', 'ai-info', 'AI tạm thời không viết được lý do, đang xếp theo độ khớp từ khóa.'));
    if (data.results.length) {
      nodes.push(renderResults(data.results, Date.now()));
    } else {
      nodes.push(element('p', 'ai-info', 'Không tìm thấy hội nghị phù hợp. Thử bỏ bớt tiêu chí ở trên.'));
    }
    const more = element('a', 'button button--outline ai-output__more', 'Xem và lọc tiếp trong trang Hội nghị');
    more.href = safeExploreHref(data.exploreUrl);
    nodes.push(more);
    block.append(...nodes);
    return block;
  }

  function renderData(data) {
    if (data.offTopic) {
      output.replaceChildren(element('p', 'ai-info', 'Mình chỉ giúp tìm hội nghị để nộp bài. Hãy mô tả đề tài nghiên cứu và mong muốn của bạn.'));
      status.textContent = 'Yêu cầu không liên quan tới tìm hội nghị.';
      return;
    }
    currentData = data;
    resultsBlock = buildResultsBlock(data);
    output.replaceChildren(resultsBlock);
    mountChat();
    status.textContent = data.results.length ? `Có ${data.results.length} gợi ý.` : 'Không có gợi ý.';
  }

  // ---------- hỏi tiếp ----------

  function persist() {
    if (context && currentData) store.save({ description: lastDescription, current: currentData, turns, context });
  }

  function createChat() {
    const thread = element('section', 'ai-chat');
    thread.setAttribute('aria-label', 'Hỏi tiếp');
    const head = element('div', 'ai-chat__head');
    const reset = element('button', 'button button--ghost ai-chat__reset', 'Bắt đầu lại');
    reset.type = 'button';
    reset.addEventListener('click', startOver);
    head.append(element('h3', 'ai-chat__title', 'Hỏi tiếp'), reset);
    const list = element('ol', 'ai-thread');
    list.setAttribute('aria-live', 'polite'); // trình đọc màn hình đọc lượt trả lời mới
    thread.append(head, list);

    const composer = element('form', 'ai-composer');
    composer.noValidate = true;
    const suggestions = element('div', 'ai-composer__suggestions');
    suggestions.setAttribute('aria-label', 'Câu gợi ý');
    const label = element('label', 'field ai-composer__field');
    label.append(element('span', 'visually-hidden', 'Hỏi tiếp hoặc tinh chỉnh kết quả'));
    const input = element('input');
    input.type = 'text';
    input.maxLength = CHAT_MESSAGE_MAX;
    input.autocomplete = 'off';
    input.placeholder = 'Hỏi tiếp: chỉ lấy CORE A, CVPR hạn khi nào…';
    label.append(input);
    for (const text of CHAT_SUGGESTIONS) {
      const chip = element('button', 'ai-chip', text);
      chip.type = 'button';
      chip.addEventListener('click', () => { input.value = text; input.focus(); });
      suggestions.append(chip);
    }
    const send = element('button', 'button', 'Gửi');
    send.type = 'submit';
    const row = element('div', 'ai-composer__row');
    row.append(label, send);
    const meta = element('p', 'ai-composer__meta');
    composer.append(suggestions, row, meta);
    composer.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = input.value.trim();
      const check = validateChatMessage(text);
      if (!check.ok) {
        meta.textContent = check.message;
        input.focus();
        return;
      }
      input.value = '';
      followUp(text);
    });
    return { thread, list, composer, input, send, meta, suggestions };
  }

  function mountChat() {
    chat = createChat();
    output.append(chat.thread);
    (composerHost ?? output).append(chat.composer);
    if (composerHost) composerHost.hidden = false;
    updateChatMeta();
  }

  function unmountChat() {
    chat?.thread.remove();
    chat?.composer.remove();
    if (composerHost) composerHost.hidden = true;
    chat = null;
  }

  // Số lượt còn lại, và khóa ô nhập khi đang chờ, đang bị giới hạn tần suất hoặc đã hết lượt.
  function updateChatMeta() {
    if (!chat) return;
    const left = CHAT_MAX_TURNS - (context?.turn ?? 0);
    chat.meta.textContent = left > 0 ? `Còn ${left} lượt hỏi tiếp.` : `Đã đủ ${CHAT_MAX_TURNS} lượt. Bấm “Bắt đầu lại” để hỏi tiếp.`;
    chat.input.disabled = chat.send.disabled = chatBusy || left <= 0 || chatCooldown !== null;
    chat.suggestions.hidden = turns.length > 0;
  }

  function resetConversation() {
    clearTimeout(chatCooldown);
    chatCooldown = null;
    unmountChat();
    context = null;
    turns = [];
    currentData = null;
    resultsBlock = null;
    chatBusy = false;
    store.clear();
  }

  function startOver() {
    resetConversation();
    output.replaceChildren();
    lastDescription = '';
    lastFilters = null;
    textarea.value = '';
    updateCount();
    status.textContent = '';
    setView('ask');
    textarea.focus();
  }

  function appendTurn(turn) {
    const handlers = {
      onReset: startOver,
      onChoose: (option) => followUp(turn.message, { askSeries: option.seriesKey, display: `Chọn: ${option.label}` }),
    };
    chat.list.append(
      createTurnItem('user', element('p', 'ai-turn__text', turn.display ?? turn.message)),
      createTurnItem('assistant', createAssistantTurn(turn.data, handlers)),
    );
  }

  async function followUp(message, { filters = null, askSeries = null, display = message } = {}) {
    if (!chat || chatBusy || !context) return;
    const hadFocus = chat.composer.contains(document.activeElement);
    chatBusy = true;
    updateChatMeta();
    const asked = createTurnItem('user', element('p', 'ai-turn__text', display));
    const pending = createTurnItem('assistant', createThinking());
    chat.list.append(asked, pending);
    status.textContent = 'Đang trả lời…';
    const result = await requestChat({ apiBase, message, context, filters, askSeries });
    chatBusy = false;
    pending.remove();
    status.textContent = '';
    if (!chat) return; // người dùng bấm "Bắt đầu lại" trong lúc chờ
    if (!result.ok) {
      const alert = element('div', 'ai-alert');
      alert.setAttribute('role', 'alert');
      alert.append(createIcon('alert'), element('p', '', result.error.message));
      chat.list.append(createTurnItem('assistant', alert));
      if (result.error.retryAfter > 0) {
        chatCooldown = setTimeout(() => { chatCooldown = null; updateChatMeta(); }, result.error.retryAfter * 1000);
      }
    } else {
      const { data } = result;
      context = data.context;
      if (data.type === 'results') {
        currentData = data;
        lastFilters = data.parsedFilters;
        const block = buildResultsBlock(data);
        resultsBlock.replaceWith(block);
        resultsBlock = block;
      }
      const turn = { message, display, data: slimTurn(data) };
      turns.push(turn);
      asked.remove(); // appendTurn dựng lại cả cặp hỏi–đáp, giống lúc khôi phục từ sessionStorage
      appendTurn(turn);
      persist();
    }
    updateChatMeta();
    chat.list.lastElementChild?.scrollIntoView({ block: 'nearest' });
    if (hadFocus && !chat.input.disabled) chat.input.focus();
  }

  // Tải lại trang hoặc chuyển trang trong cùng tab: dựng lại kết quả và luồng hội thoại đã lưu.
  function restore(saved) {
    lastDescription = saved.description;
    lastFilters = saved.current.parsedFilters;
    textarea.value = saved.description;
    updateCount();
    context = saved.context;
    turns = saved.turns;
    currentData = saved.current;
    resultsBlock = buildResultsBlock(currentData);
    output.replaceChildren(resultsBlock);
    mountChat();
    for (const turn of turns) appendTurn(turn);
    setView('result');
  }

  async function run(description, filters = null) {
    if (busy) return;
    // Câu mới mà gửi lỗi thì lần thử lại không được dùng bộ lọc của câu cũ.
    if (description !== lastDescription) lastFilters = null;
    lastDescription = description;
    resetConversation(); // câu hỏi đầu tiên mới là một cuộc trò chuyện mới
    // Form sắp bị ẩn nên focus trong đó sẽ rơi về body; nhớ lại để trả focus khi xong.
    const hadFocus = form.contains(document.activeElement) || output.contains(document.activeElement);
    setBusy(true);
    setView('result');
    const result = await requestMatch({ apiBase, description, filters });
    setBusy(false);
    if (!result.ok) {
      showError(result.error);
      setView('ask');
    } else {
      lastFilters = result.data.parsedFilters;
      if (!result.data.offTopic) context = contextFromMatch(result.data, description);
      renderData(result.data);
      persist();
      setView(result.data.offTopic ? 'ask' : 'result');
      onResult?.(description);
    }
    // Không giật focus nếu người dùng đã chuyển sang chỗ khác trong lúc chờ.
    const active = document.activeElement;
    const focusFree = !active || active === document.body || form.contains(active) || output.contains(active);
    if (hadFocus && focusFree) (view === 'ask' ? textarea : output.querySelector('.ai-summary__edit'))?.focus();
  }

  textarea.maxLength = DESCRIPTION_MAX;
  updateCount();
  textarea.addEventListener('input', () => {
    updateCount();
    textarea.removeAttribute('aria-invalid');
  });
  form.noValidate = true;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const description = textarea.value.trim();
    const check = validateDescription(description);
    if (!check.ok) {
      textarea.setAttribute('aria-invalid', 'true');
      showError({ message: check.message, retryAfter: 0 });
      textarea.focus();
      return;
    }
    // Mô tả giữ nguyên thì dùng lại bộ lọc đã sửa; mô tả mới thì để AI phân tích lại từ đầu.
    run(description, description === lastDescription ? lastFilters : null);
  });

  const saved = store.load();
  if (saved) restore(saved);

  return {
    run,
    // Mô tả của câu hỏi đầu tiên đang hiện (đã khôi phục từ sessionStorage hoặc vừa hỏi).
    get description() { return lastDescription; },
    fill(text) {
      textarea.value = text;
      updateCount();
    },
  };
}
