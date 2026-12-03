// Hỏi đáp về MỘT hội nghị cụ thể ("CVPR là gì, hạn khi nào?").
// Nguyên tắc: AI không tự biết gì về hội nghị. Code tìm hội nghị trong catalog, dựng bảng thông tin từ dữ liệu,
// AI chỉ diễn đạt lại bảng đó; câu nào có năm/ngày/số lạ thì bỏ và dùng câu mẫu dựng từ chính bảng.
import { formatDateGMT7 } from '../../site/js/deadline-utils.js';
import { latestYearBySeries, pickOnePerSeries } from './match.js';
import { normalizeText } from './normalize.js';

const MAX_NAME_MATCHES = 5;   // gõ tên chung chung ("international conference") khớp quá nhiều thì coi như không tìm thấy
const ANSWER_MAX = 600;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEADLINE_LABELS = { abstract: 'abstract', paper: 'full paper' };
const FIELD_NAMES = {
  AI: 'Trí tuệ nhân tạo', CG: 'Đồ họa và đa phương tiện', CT: 'Lý thuyết', DB: 'Cơ sở dữ liệu và khai phá dữ liệu',
  DS: 'Hệ thống phân tán và kiến trúc máy tính', HI: 'Tương tác người–máy', MX: 'Liên ngành', NW: 'Mạng máy tính',
  SC: 'An ninh và bảo mật', SE: 'Công nghệ phần mềm',
};

const has = (text, phrase) => ` ${text} `.includes(` ${phrase} `);

/** @param {{ editions: object[] }} catalog */
export function createConferenceQa(catalog) {
  const latestYears = latestYearBySeries(catalog.editions);
  const editionsBySeries = new Map();
  const seriesByAcronym = new Map(); // acronym không dấu → các seriesKey (FSE, SEC trùng tên giữa hai lĩnh vực)
  const nameBySeries = new Map();    // seriesKey → tên chuẩn hóa của kỳ mới nhất
  for (const edition of catalog.editions) {
    if (!editionsBySeries.has(edition.seriesKey)) editionsBySeries.set(edition.seriesKey, []);
    editionsBySeries.get(edition.seriesKey).push(edition);
    const acronym = normalizeText(edition.acronym);
    if (!seriesByAcronym.has(acronym)) seriesByAcronym.set(acronym, new Set());
    seriesByAcronym.get(acronym).add(edition.seriesKey);
    if (edition.year === latestYears.get(edition.seriesKey)) nameBySeries.set(edition.seriesKey, normalizeText(edition.name));
  }

  /** Tên hoặc tên viết tắt → danh sách seriesKey. Rỗng nghĩa là không tìm thấy; nhiều hơn một nghĩa là mơ hồ. */
  function resolve(query) {
    const text = normalizeText(query);
    if (!text) return [];
    if (seriesByAcronym.has(text)) return [...seriesByAcronym.get(text)];
    if (text.length < 4) return [];
    const words = text.split(' ');
    const found = [...nameBySeries].filter(([, name]) => words.every((word) => has(name, word))).map(([key]) => key);
    return found.length <= MAX_NAME_MATCHES ? found : [];
  }

  /** Các tên viết tắt (≥ 3 ký tự) xuất hiện trong câu, dùng khi AI không đọc được ý định. */
  function findMentioned(message) {
    const tokens = new Set(normalizeText(message).split(' '));
    return [...tokens].filter((token) => token.length >= 3 && seriesByAcronym.has(token));
  }

  const hasSeries = (key) => editionsBySeries.has(key);

  function acronymOf(seriesKey) {
    return editionsBySeries.get(seriesKey)?.[0]?.acronym ?? '';
  }

  // Một kỳ đại diện cho hội nghị: kỳ còn hạn sớm nhất, không có thì kỳ mới nhất.
  function pickEdition(seriesKey, at) {
    return pickOnePerSeries(editionsBySeries.get(seriesKey) ?? [], at, latestYears)[0];
  }

  function describeDeadlines(edition, at) {
    const out = [];
    for (const round of edition.rounds ?? []) {
      for (const deadline of round.deadlines ?? []) {
        const time = Date.parse(deadline.instant);
        if (!DEADLINE_LABELS[deadline.type] || deadline.precision !== 'instant' || Number.isNaN(time)) continue;
        out.push({ type: DEADLINE_LABELS[deadline.type], date: formatDateGMT7(time), passed: time <= at, time });
      }
    }
    return out.sort((a, b) => a.time - b.time).slice(0, 6).map(({ time, ...rest }) => rest);
  }

  /**
   * Thông tin của một hội nghị. data cho AI (và để kiểm tra câu trả lời); rows cho giao diện hiển thị.
   * Chỉ chứa thứ có trong dữ liệu: thiếu thì không có dòng, không điền chữ đoán.
   */
  function describe(seriesKey, at) {
    const item = pickEdition(seriesKey, at);
    if (!item) return null;
    const { edition, submission } = item;
    const deadlines = describeDeadlines(edition, at);
    const next = submission.status === 'upcoming' ? submission.deadline : null;
    const nextDeadline = next && {
      type: DEADLINE_LABELS[next.type] ?? next.type,
      date: formatDateGMT7(next.instant),
      daysLeft: Math.max(0, Math.floor((next.targetTime - at) / DAY_MS)), // làm tròn xuống: khớp "còn 57 ngày 3 giờ" trên thẻ hội nghị
    };
    const data = {
      acronym: edition.acronym,
      name: edition.name,
      year: edition.year,
      field: FIELD_NAMES[edition.fields?.[0]] ?? null,
      core: edition.ranks?.core ?? null,
      ccf: edition.ranks?.ccf ?? null,
      place: edition.place ?? null,
      format: edition.format ?? null,
      deadlines,
      nextDeadline,
      deadlineStatus: submission.status, // upcoming | closed | unknown
      summary: edition.summary ?? null,
      topics: Array.isArray(edition.topics) ? edition.topics.slice(0, 15) : [],
      website: edition.websiteUrl ?? null,
      cfp: edition.links?.cfp ?? null,
    };
    return { id: edition.id, seriesKey, data, rows: toRows(data) };
  }

  /** Câu mẫu dựng thuần từ dữ liệu: dùng khi AI lỗi hoặc câu AI viết không qua kiểm tra. */
  function templateAnswer(facts) {
    return facts.map(({ data }) => describeSentence(data)).join(' ');
  }

  /**
   * Chỉ nhận câu AI viết khi mọi năm, ngày, số "N ngày/tháng/tuần" và link trong đó đều có trong dữ liệu.
   * @returns {string|null} câu đã dọn gọn, hoặc null nếu không đạt
   */
  function checkAnswer(raw, facts) {
    const answer = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (!answer || answer.length > ANSWER_MAX) return null;
    const source = JSON.stringify(facts.map(({ data }) => data));
    const known = (value) => source.includes(value);
    const years = answer.match(/\b(?:19|20)\d{2}\b/g) ?? [];
    const dates = answer.match(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g) ?? [];
    const spans = [...answer.matchAll(/\b(\d{1,4})\s+(?:ngày|tháng|tuần)\b/g)].map((match) => match[1]);
    const links = answer.match(/https?:\/\/\S+/g) ?? [];
    const allKnown = [...years, ...dates, ...links].every(known)
      && spans.every((number) => new RegExp(`(?<![\\d/])${number}(?![\\d/])`).test(source));
    return allKnown ? answer : null;
  }

  // Nhãn để người dùng chọn khi tên viết tắt trùng: "FSE (Công nghệ phần mềm) – ACM Joint European Software…".
  function labelOf(seriesKey) {
    const edition = editionsBySeries.get(seriesKey)?.at(-1);
    if (!edition) return '';
    const field = FIELD_NAMES[edition.fields?.[0]];
    return `${edition.acronym}${field ? ` (${field})` : ''} – ${edition.name}`;
  }

  return { resolve, findMentioned, hasSeries, acronymOf, describe, templateAnswer, checkAnswer, labelOf };
}

function toRows(data) {
  const rows = [{ label: 'Tên đầy đủ', value: `${data.name}${data.year ? `, kỳ ${data.year}` : ''}` }];
  const ranks = [data.core && `CORE ${data.core}`, data.ccf && `CCF ${data.ccf}`].filter(Boolean);
  if (data.field) rows.push({ label: 'Lĩnh vực', value: data.field });
  if (ranks.length) rows.push({ label: 'Hạng', value: ranks.join(' · ') });
  rows.push({ label: 'Địa điểm', value: data.place ?? 'Dữ liệu chưa có' });
  rows.push({ label: 'Hạn nộp', value: deadlineText(data) });
  rows.push({ label: 'Chủ đề', value: data.topics.length ? data.topics.join(', ') : 'Dữ liệu chưa có chủ đề chi tiết' });
  if (data.summary) rows.push({ label: 'Mô tả (tiếng Anh, từ trang CFP)', value: data.summary });
  if (data.cfp) rows.push({ label: 'Trang CFP', value: data.cfp, href: data.cfp });
  if (data.website) rows.push({ label: 'Website', value: data.website, href: data.website });
  return rows;
}

function deadlineText({ nextDeadline, deadlines, deadlineStatus }) {
  if (nextDeadline) {
    const upcoming = deadlines.filter((deadline) => !deadline.passed).map((deadline) => `${deadline.type} ${deadline.date}`);
    return `${upcoming.join(', ')} (hạn gần nhất còn ${nextDeadline.daysLeft} ngày)`;
  }
  return deadlineStatus === 'closed' ? 'Kỳ này đã đóng hạn, hãy theo dõi kỳ sau' : 'Hạn nộp chưa xác định';
}

function describeSentence(data) {
  const ranks = [data.core && `CORE ${data.core}`, data.ccf && `CCF ${data.ccf}`].filter(Boolean).join(', ');
  const parts = [`${data.acronym}${data.year ? ` ${data.year}` : ''} (${data.name})`];
  parts[0] += `${data.field ? ` thuộc lĩnh vực ${data.field}` : ''}${ranks ? `, hạng ${ranks}` : ''}${data.place ? `, tổ chức tại ${data.place}` : ''}.`;
  parts.push(`Hạn nộp: ${deadlineText(data)}.`);
  parts.push(data.topics.length ? `Chủ đề chính: ${data.topics.slice(0, 6).join(', ')}.` : 'Dữ liệu chưa có chủ đề chi tiết.');
  if (!data.topics.length && data.cfp) parts.push(`Xem thêm tại ${data.cfp}.`);
  return parts.join(' ');
}
