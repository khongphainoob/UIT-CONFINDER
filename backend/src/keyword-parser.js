// Dự phòng cho bước 1 của luồng gợi ý: đọc câu hỏi bằng luật và từ điển, KHÔNG gọi AI.
// Dùng khi Gemini lỗi, hết giờ, hết ngân sách hoặc chưa cấu hình, để người dùng vẫn có kết quả.
// Kết quả có cùng dạng với bộ lọc AI trả về, nên đi qua validateFilters như bình thường.
import { COUNTRIES, normalizeText } from './normalize.js';

// ---------- Từ điển đề tài ----------
// vi: cụm tiếng Việt không dấu (hoặc cụm tiếng Anh người dùng hay gõ nguyên văn).
// en: từ khóa tiếng Anh đưa vào BM25. Gõ đúng một trong các cụm vi/en là khớp.
// field: mã lĩnh vực CCF (xem FIELDS trong filters.js).
const TOPICS = [
  { vi: 'bao mat', en: ['security', 'privacy'], field: 'SC' },
  { vi: 'an toan thong tin', en: ['information security', 'security'], field: 'SC' },
  { vi: 'an ninh mang', en: ['network security', 'security'], field: 'SC' },
  { vi: 'mat ma', en: ['cryptography'], field: 'SC' },
  { vi: 'quyen rieng tu', en: ['privacy'], field: 'SC' },
  { vi: 'tan cong doi khang', en: ['adversarial attacks', 'adversarial machine learning'], field: 'SC' },
  { vi: 'prompt injection', en: ['prompt injection', 'llm security'], field: 'SC' },
  { vi: 'blockchain', en: ['blockchain', 'distributed ledger'], field: 'DS' },
  { vi: 'tri tue nhan tao', en: ['artificial intelligence'], field: 'AI' },
  { vi: 'hoc may', en: ['machine learning'], field: 'AI' },
  { vi: 'hoc sau', en: ['deep learning', 'neural networks'], field: 'AI' },
  { vi: 'hoc tang cuong', en: ['reinforcement learning'], field: 'AI' },
  { vi: 'hoc lien ket', en: ['federated learning'], field: 'AI' },
  { vi: 'mo hinh ngon ngu lon', en: ['large language models', 'llm'], field: 'AI' },
  { vi: 'llm', en: ['large language models', 'llm'], field: 'AI' },
  { vi: 'xu ly ngon ngu tu nhien', en: ['natural language processing'], field: 'AI' },
  { vi: 'thi giac may tinh', en: ['computer vision'], field: 'AI' },
  { vi: 'xu ly anh', en: ['image processing', 'computer vision'], field: 'AI' },
  { vi: 'nhan dang', en: ['pattern recognition'], field: 'AI' },
  { vi: 'robot', en: ['robotics'], field: 'AI' },
  { vi: 'xe tu lai', en: ['autonomous driving'], field: 'AI' },
  { vi: 'khai pha du lieu', en: ['data mining'], field: 'DB' },
  { vi: 'co so du lieu', en: ['database', 'data management'], field: 'DB' },
  { vi: 'du lieu lon', en: ['big data'], field: 'DB' },
  { vi: 'truy xuat thong tin', en: ['information retrieval'], field: 'DB' },
  { vi: 'he goi y', en: ['recommender systems'], field: 'DB' },
  { vi: 'ky thuat phan mem', en: ['software engineering'], field: 'SE' },
  { vi: 'phan mem', en: ['software engineering'], field: 'SE' },
  { vi: 'kiem thu', en: ['software testing', 'testing'], field: 'SE' },
  { vi: 'ngon ngu lap trinh', en: ['programming languages'], field: 'SE' },
  { vi: 'mang may tinh', en: ['computer networks', 'networking'], field: 'NW' },
  { vi: 'mang khong day', en: ['wireless networks'], field: 'NW' },
  { vi: 'internet van vat', en: ['internet of things', 'iot'], field: 'NW' },
  { vi: 'iot', en: ['internet of things', 'iot'], field: 'NW' },
  { vi: 'di dong', en: ['mobile computing', 'mobile'], field: 'NW' },
  { vi: 'he thong phan tan', en: ['distributed systems'], field: 'DS' },
  { vi: 'dien toan dam may', en: ['cloud computing'], field: 'DS' },
  { vi: 'tinh toan hieu nang cao', en: ['high performance computing', 'parallel computing'], field: 'DS' },
  { vi: 'he dieu hanh', en: ['operating systems'], field: 'DS' },
  { vi: 'do hoa', en: ['computer graphics'], field: 'CG' },
  { vi: 'truc quan hoa', en: ['visualization'], field: 'CG' },
  { vi: 'thuc te ao', en: ['virtual reality', 'augmented reality'], field: 'CG' },
  { vi: 'tuong tac nguoi may', en: ['human computer interaction'], field: 'HI' },
  { vi: 'trai nghiem nguoi dung', en: ['user experience', 'user interface'], field: 'HI' },
  { vi: 'thuat toan', en: ['algorithms'], field: 'CT' },
  { vi: 'tin sinh hoc', en: ['bioinformatics'], field: 'MX' },
  { vi: 'giao duc', en: ['education technology'], field: 'MX' },
];

// ---------- Khu vực và quốc gia ----------
// Cụm dài đứng trước để "dong nam a" không bị "dong a" hay "nam a" bắt nhầm (mỗi cụm đã khớp bị xóa khỏi câu).
const REGION_PHRASES = [
  ['dong nam a', 'sea'],
  ['trung dong', 'west-asia'],
  ['chau dai duong', 'oceania'],
  ['my latinh', 'latin-america'],
  ['bac my', 'north-america'],
  ['viet nam', 'vietnam'],
  ['truc tuyen', 'online'],
  ['chau phi', 'africa'],
  ['chau au', 'europe'],
  ['chau my', 'america'],
  ['chau a', 'asia'],
  ['dong a', 'east-asia'],
  ['nam a', 'south-asia'],
  ['online', 'online'],
];

// Tên nước người dùng hay gõ bằng tiếng Việt (COUNTRIES chỉ có tên tiếng Anh).
const VI_COUNTRY_NAMES = {
  JP: ['nhat ban'], KR: ['han quoc'], CN: ['trung quoc'], SG: ['singapore'],
  US: ['hoa ky', 'nuoc my', 'o my', 'tai my'], AU: ['uc', 'australia'], GB: ['nuoc anh', 'o anh', 'tai anh'],
  DE: ['duc'], FR: ['phap'], CA: ['canada'], IN: ['an do'], TH: ['thai lan'],
};

const NOT_ACRONYMS = new Set(['CCF', 'CORE', 'A', 'B', 'C', 'VN']);

const has = (text, phrase) => ` ${text} `.includes(` ${phrase} `);

function findTopics(text) {
  const keywords = [];
  const fields = [];
  for (const topic of TOPICS) {
    if (![topic.vi, ...topic.en].some((phrase) => has(text, phrase))) continue;
    for (const word of topic.en) if (!keywords.includes(word)) keywords.push(word);
    if (!fields.includes(topic.field)) fields.push(topic.field);
  }
  return { keywords, fields };
}

function findRegion(text) {
  let rest = text;
  let region = null;
  for (const [phrase, code] of REGION_PHRASES) {
    if (!has(rest, phrase)) continue;
    region ??= code;
    rest = ` ${rest} `.replace(` ${phrase} `, ' ').trim();
  }
  return { region, rest };
}

function findCountries(text, countries) {
  const found = [];
  for (const [code, info] of Object.entries(COUNTRIES)) {
    // VN đã là khu vực "vietnam"; tên ngắn như "us", "uk" dễ khớp nhầm nên chỉ nhận tên dài hơn 2 ký tự.
    if (code === 'VN' || !countries.includes(code)) continue;
    const names = [...info.names.filter((name) => name.length > 2), ...(VI_COUNTRY_NAMES[code] ?? [])];
    if (names.some((name) => has(text, name))) found.push(code);
  }
  return found;
}

function findWithinDays(text) {
  if (has(text, 'nua nam')) return 180;
  if (has(text, 'thang nay')) return 30;
  const match = /(\d+) (thang|tuan|ngay)\b/.exec(text);
  if (!match) return null;
  const days = Number(match[1]) * { thang: 30, tuan: 7, ngay: 1 }[match[2]];
  return days > 0 ? days : null;
}

// Tên viết tắt hội nghị người dùng gõ hoa ("CVPR", "NeurIPS" gõ thường thì bỏ qua): BM25 cộng điểm khi khớp.
function findAcronyms(description) {
  const found = description.match(/\b[A-Z][A-Z0-9]{2,9}\b/g) ?? [];
  return [...new Set(found)].filter((word) => !NOT_ACRONYMS.has(word)).map((word) => word.toLowerCase());
}

// Phương án cuối khi không nhận ra gì: lấy các từ chỉ có chữ cái ASCII, nhiều khả năng là từ tiếng Anh.
function englishWords(description) {
  const words = description.match(/\b[A-Za-z]{4,}\b/g) ?? [];
  return [...new Set(words.map((word) => word.toLowerCase()))];
}

/**
 * @param {string} description câu hỏi đã làm sạch
 * @param {{ countries?: string[], englishFallback?: boolean }} [options] countries: mã quốc gia có trong catalog;
 *   englishFallback: false khi câu chỉ là phần tinh chỉnh ("chỉ lấy CORE A"), để chữ "CORE" không bị coi là từ khóa đề tài
 * @returns {object} bộ lọc thô (chưa validate), cùng dạng bộ lọc AI trả về
 */
export function parseByKeywords(description, { countries = [], englishFallback = true } = {}) {
  const text = normalizeText(description);
  const topics = findTopics(text);
  const { region, rest } = findRegion(text);
  const acronyms = findAcronyms(description);

  const ccf = /\bccf\s*([abc])\b/i.exec(description) ?? /\bhang\s+([abc])\b/i.exec(text);
  const core = /\bcore\s*(a\*|a|b|c)(?![a-z0-9])/i.exec(description);
  const keywords = [...new Set([...acronyms, ...topics.keywords])];
  if (englishFallback && !keywords.length && !topics.fields.length) keywords.push(...englishWords(description));

  return {
    region,
    // "Nhật" đứng một mình mà bỏ dấu thì trùng "nhất" (tốt nhất), nên chỉ nhận khi còn dấu.
    countries: findCountries(rest, countries).concat(/(?<!\p{L})nhật(?!\p{L})/iu.test(description) && countries.includes('JP') ? ['JP'] : []).slice(0, 5),
    ccfMin: ccf ? ccf[1].toUpperCase() : null,
    coreMin: core ? core[1].toUpperCase() : null,
    withinDays: findWithinDays(text),
    kind: /\babstract\b/i.test(description) ? 'abstract' : has(text, 'full paper') ? 'paper' : 'any',
    fields: topics.fields.slice(0, 3),
    keywords,
  };
}
