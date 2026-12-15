// Các hàm trong file này chỉ lo phần tìm, lọc, sắp xếp và chia trang.
// Phần giao diện sẽ gọi các hàm này, còn common.js vẫn dành cho UI dùng chung.
import { COUNTRIES, REGION_CODES, regionMatches } from '../place-utils.js';
import { FIELD_LABELS, countryName } from '../catalog-labels.js';

export const DEFAULT_STATE = Object.freeze({
  q: '', fields: Object.freeze([]), ccf: Object.freeze([]), core: Object.freeze([]),
  mode: Object.freeze([]), region: Object.freeze([]), country: '', kind: 'any', window: 'all', past: false,
  sort: 'deadline', page: 1,
});

export const PAGE_SIZE = 12;

const CCF_VALUES = Object.freeze(['A', 'B', 'C']);
const CORE_VALUES = Object.freeze(['A*', 'A', 'B', 'C']);
const MODE_VALUES = Object.freeze(['online', 'offline', 'hybrid']);
const KIND_VALUES = Object.freeze(['any', 'abstract', 'paper']);
const WINDOW_VALUES = Object.freeze(['all', '7', '14', '30', '90', '180']);
const SORT_VALUES = Object.freeze(['deadline', 'name', 'ccf', 'core']);
const DAY_MS = 24 * 60 * 60 * 1000;

function unique(values) {
  return [...new Set(values)];
}

function canonicalValues(values, allowed, { caseInsensitive = false } = {}) {
  const input = Array.isArray(values) ? values : [];
  const canonical = new Map(allowed.map((value) => [
    caseInsensitive ? value.toLocaleLowerCase('vi') : value,
    value,
  ]));
  const accepted = [];
  for (const value of input) {
    const text = String(value ?? '').trim();
    if (!text) continue;
    const key = caseInsensitive ? text.toLocaleLowerCase('vi') : text;
    const match = canonical.get(key);
    if (match !== undefined) accepted.push(match);
  }
  const selected = new Set(unique(accepted));
  return allowed.filter((value) => selected.has(value));
}

function positiveInteger(value, fallback = 1) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function oneOf(value, allowed, fallback, { caseInsensitive = false } = {}) {
  const text = String(value ?? '').trim();
  const key = caseInsensitive ? text.toLocaleLowerCase('vi') : text;
  return allowed.find((item) => (
    caseInsensitive ? item.toLocaleLowerCase('vi') === key : item === key
  )) ?? fallback;
}

function toSearchParams(value) {
  if (value instanceof URLSearchParams) return value;
  const text = String(value ?? '');
  return new URLSearchParams(text.startsWith('?') ? text.slice(1) : text);
}

function deadlineInstant(submission) {
  const value = submission?.deadline?.instant;
  const instant = value == null ? Number.NaN : Date.parse(value);
  return Number.isFinite(instant) ? instant : Number.NaN;
}

function unwrapEdition(item) {
  return item?.edition ?? item;
}

function submissionOf(item) {
  return item?.submission ?? null;
}

function compareText(left, right) {
  return String(left ?? '').localeCompare(String(right ?? ''), 'vi', {
    sensitivity: 'base',
    numeric: true,
  });
}

function compareId(left, right) {
  return compareText(unwrapEdition(left)?.id, unwrapEdition(right)?.id);
}

function compareDeadline(left, right) {
  const aSubmission = submissionOf(left);
  const bSubmission = submissionOf(right);
  const group = { upcoming: 0, unknown: 1, closed: 2 };
  const aGroup = group[aSubmission?.status] ?? 1;
  const bGroup = group[bSubmission?.status] ?? 1;
  if (aGroup !== bGroup) return aGroup - bGroup;

  const aInstant = deadlineInstant(aSubmission);
  const bInstant = deadlineInstant(bSubmission);
  if (Number.isFinite(aInstant) && Number.isFinite(bInstant) && aInstant !== bInstant) {
    return aGroup === group.closed ? bInstant - aInstant : aInstant - bInstant;
  }
  if (Number.isFinite(aInstant) !== Number.isFinite(bInstant)) {
    return Number.isFinite(aInstant) ? -1 : 1;
  }

  const nameResult = compareText(
    unwrapEdition(left)?.acronym || unwrapEdition(left)?.name,
    unwrapEdition(right)?.acronym || unwrapEdition(right)?.name,
  );
  return nameResult || compareId(left, right);
}

function compareName(left, right) {
  const a = unwrapEdition(left);
  const b = unwrapEdition(right);
  const nameResult = compareText(a?.acronym || a?.name, b?.acronym || b?.name);
  if (nameResult) return nameResult;
  const yearResult = Number(b?.year ?? 0) - Number(a?.year ?? 0);
  return yearResult || compareId(left, right);
}

function compareRank(left, right, rankName, order) {
  const a = unwrapEdition(left);
  const b = unwrapEdition(right);
  const weights = new Map(order.map((rank, index) => [rank, index]));
  const aWeight = weights.get(a?.ranks?.[rankName]) ?? order.length;
  const bWeight = weights.get(b?.ranks?.[rankName]) ?? order.length;
  return aWeight - bWeight || compareDeadline(left, right) || compareId(left, right);
}

export function normalizeSearchText(value) {
  // Bỏ dấu để người dùng gõ "tri tue nhan tao" vẫn tìm được "Trí tuệ nhân tạo".
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLocaleLowerCase('vi')
    .trim()
    .replace(/\s+/g, ' ');
}

// Catalog editions are immutable between loads; each entry is indexed once.
const searchIndex = new WeakMap();
const compact = value => normalizeSearchText(value).replace(/[^\p{L}\p{N}]+/gu, '');
const countriesOf = edition => edition.countries ?? [edition.country].filter(Boolean);
const regionsOf = edition => edition.regions ?? [edition.region].filter(Boolean);

function indexEntry(edition) {
  if (searchIndex.has(edition)) return searchIndex.get(edition);
  const acronym = compact(edition.acronym);
  const keys = new Set([compact(edition.id)].filter(Boolean));
  if (acronym && edition.year) {
    keys.add(acronym + edition.year);
    keys.add(acronym + String(edition.year).slice(-2));
  }
  const text = normalizeSearchText([
    edition.id, edition.seriesKey, edition.acronym, edition.name, edition.place, edition.year,
    ...(edition.fields ?? []),
    ...countriesOf(edition).map(countryName),
  ].filter(Boolean).join(' '));
  const fieldNames = (edition.fields ?? []).map(f => normalizeSearchText(FIELD_LABELS[f]?.split(' — ')[1])).filter(Boolean);
  const entry = { acronym, keys, text, fieldNames };
  searchIndex.set(edition, entry);
  return entry;
}

// Dấu phẩy tách các lựa chọn. Trong mỗi lựa chọn, mọi từ đều phải khớp.
function searchGroups(query) {
  return normalizeSearchText(query).split(',').map(s => s.trim()).filter(Boolean).map(text => {
    const words = text.split(' ').map(word => ({ word, key: compact(word) })).filter(t => t.key);
    return { text, key: compact(text), words };
  });
}

// -1: không khớp, 0: văn bản, 1: tên viết tắt, 2: đúng kỳ hội nghị.
function searchScore(entry, groups) {
  let best = -1;
  for (const { text, key, words } of groups) {
    if (!key) continue;
    if (entry.keys.has(key)) return 2;
    if (key === entry.acronym) {
      best = 1;
      continue;
    }
    if (entry.fieldNames.includes(text)) best = Math.max(best, 0);
    let specific = false;
    let matches = true;
    for (let i = 0; i < words.length; i++) {
      const token = words[i];
      const next = words[i + 1]?.key;
      if (token.key === entry.acronym && /^(?:\d{2}|\d{4})$/.test(next)) {
        matches = entry.keys.has(token.key + next);
        specific = true;
        i++;
      } else if (entry.keys.has(token.key)) {
        specific = true;
      } else {
        matches = token.key === entry.acronym || entry.text.includes(token.word);
      }
      if (!matches) break;
    }
    if (matches && specific) return 2;
    if (matches) best = Math.max(best, 0);
  }
  return best;
}

export function suggestAcronym(query, editions) {
  const key = compact(query);
  if (!/^[a-z]{3,10}$/.test(key)) return null;
  const names = new Map(editions.filter(e => e.acronym).map(e => [compact(e.acronym), e.acronym]));
  const matches = new Set();
  for (let i = 0; i < key.length - 1; i++) {
    const swapped = key.slice(0, i) + key[i + 1] + key[i] + key.slice(i + 2);
    if (swapped !== key && names.has(swapped)) matches.add(names.get(swapped));
  }
  return matches.size === 1 ? [...matches][0] : null;
}

// Mã quốc gia ISO 2 chữ có trong bảng tra (place-utils.js); giá trị lạ thì bỏ.
function normalizeCountry(value) {
  const code = String(value ?? '').trim().toUpperCase();
  return Object.hasOwn(COUNTRIES, code) ? code : '';
}

export function normalizeState(input = {}, { validFields = [] } = {}) {
  // URL có thể bị sửa bằng tay nên mọi giá trị đều được kiểm tra trước khi dùng.
  const fieldValues = unique((Array.isArray(validFields) ? validFields : [])
    .map((value) => String(value ?? '').trim())
    .filter(Boolean));
  const rawFields = Array.isArray(input.fields) ? input.fields : [];
  const fields = fieldValues.length
    ? canonicalValues(rawFields, fieldValues, { caseInsensitive: true })
    : unique(rawFields.map((value) => String(value ?? '').trim()).filter(Boolean));

  return {
    q: String(input.q ?? '').trim().slice(0, 100),
    fields,
    ccf: canonicalValues(input.ccf, CCF_VALUES, { caseInsensitive: true }),
    core: canonicalValues(input.core, CORE_VALUES, { caseInsensitive: true }),
    mode: canonicalValues(input.mode, MODE_VALUES, { caseInsensitive: true }),
    region: canonicalValues(input.region, REGION_CODES, { caseInsensitive: true }),
    country: normalizeCountry(input.country),
    kind: oneOf(input.kind, KIND_VALUES, DEFAULT_STATE.kind, { caseInsensitive: true }),
    window: oneOf(input.window, WINDOW_VALUES, DEFAULT_STATE.window),
    past: input.past === true || input.past === 1 || input.past === '1',
    sort: oneOf(input.sort, SORT_VALUES, DEFAULT_STATE.sort, { caseInsensitive: true }),
    page: positiveInteger(input.page, DEFAULT_STATE.page),
  };
}

export function parseState(searchParams, options = {}) {
  // Multi-select dùng params lặp, ví dụ: field=AI&field=Software%20Engineering.
  const params = toSearchParams(searchParams);
  return normalizeState({
    q: params.get('q') ?? DEFAULT_STATE.q,
    fields: params.getAll('field'),
    ccf: params.getAll('ccf'),
    core: params.getAll('core'),
    mode: params.getAll('mode'),
    region: params.getAll('region'),
    country: params.get('country') ?? DEFAULT_STATE.country,
    kind: params.get('kind') ?? DEFAULT_STATE.kind,
    window: params.get('window') ?? DEFAULT_STATE.window,
    past: params.get('past') === '1',
    sort: params.get('sort') ?? DEFAULT_STATE.sort,
    page: params.get('page') ?? DEFAULT_STATE.page,
  }, options);
}

export function serializeState(input, options = {}) {
  // Chỉ ghi những giá trị khác mặc định để đường link chia sẻ không quá dài.
  const state = normalizeState(input, options);
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  state.fields.forEach((value) => params.append('field', value));
  state.ccf.forEach((value) => params.append('ccf', value));
  state.core.forEach((value) => params.append('core', value));
  state.mode.forEach((value) => params.append('mode', value));
  state.region.forEach((value) => params.append('region', value));
  if (state.country) params.set('country', state.country);
  if (state.kind !== DEFAULT_STATE.kind) params.set('kind', state.kind);
  if (state.window !== DEFAULT_STATE.window) params.set('window', state.window);
  if (state.past) params.set('past', '1');
  if (state.sort !== DEFAULT_STATE.sort) params.set('sort', state.sort);
  if (state.page !== DEFAULT_STATE.page) params.set('page', String(state.page));
  return params;
}

export function applyFilters(editions, inputState, {
  now = Date.now(),
  validFields = [],
  getNextSubmission,
} = {}) {
  if (!Array.isArray(editions)) return [];
  if (typeof getNextSubmission !== 'function') {
    throw new TypeError('applyFilters cần options.getNextSubmission là một hàm.');
  }

  const state = normalizeState(inputState, { validFields });
  const groups = searchGroups(state.q);
  const selectedFields = new Set(state.fields.map(normalizeSearchText));
  const selectedCcf = new Set(state.ccf);
  const selectedCore = new Set(state.core);
  const selectedModes = new Set(state.mode);
  const selectedRegions = state.region;
  const windowDays = state.window === 'all' ? null : Number(state.window);
  const windowEnd = windowDays == null ? null : now + windowDays * DAY_MS;
  // Khi đang tìm theo tên, vẫn hiện kỳ MỚI NHẤT của mỗi hội nghị dù đã đóng hạn:
  // tìm "cvpr" phải thấy CVPR 2027 (đã đóng) thay vì danh sách trống. Các kỳ cũ hơn vẫn ẩn.
  const latestYears = groups.length && !state.past ? latestYearBySeries(editions) : null;

  const output = [];
  for (const edition of editions) {
    if (!edition || typeof edition !== 'object') continue;
    const score = groups.length ? searchScore(indexEntry(edition), groups) : 0;
    if (score < 0) continue;
    const specificEdition = score === 2;
    // Khu vực và quốc gia cộng dồn (OR): "châu Âu" + "Nhật Bản" ra cả hai. Chọn châu Á gồm cả Việt Nam.
    if (selectedRegions.length || state.country) {
      const inRegion = regionsOf(edition).some(r => selectedRegions.some(selected => regionMatches(r, selected)));
      const inCountry = Boolean(state.country) && countriesOf(edition).includes(state.country);
      if (!inRegion && !inCountry) continue;
    }
    // Nhiều lựa chọn trong cùng nhóm là OR; các khối if khác nhau tạo thành AND.
    if (selectedFields.size) {
      const editionFields = Array.isArray(edition.fields)
        ? edition.fields.map(normalizeSearchText)
        : [];
      if (!editionFields.some((value) => selectedFields.has(value))) continue;
    }
    if (selectedCcf.size && !selectedCcf.has(edition.ranks?.ccf)) continue;
    if (selectedCore.size && !selectedCore.has(edition.ranks?.core)) continue;
    if (selectedModes.size) {
      const mode = String(edition.format ?? '').toLocaleLowerCase('vi');
      if (!selectedModes.has(mode)) continue;
    }

    // Việc chọn deadline thuộc TV1; TV3 chỉ dùng kết quả để lọc danh sách.
    const submission = getNextSubmission(edition, { kind: state.kind, now });
    if (state.kind !== 'any' && !submission?.deadline) continue;
    if (!state.past && !specificEdition && submission?.status === 'closed') {
      const isLatest = latestYears && edition.year === latestYears.get(seriesOf(edition));
      if (!isLatest) continue;
    }
    if (windowEnd != null) {
      const matchesWindow = Array.isArray(submission?.futureDeadlines)
        && submission.futureDeadlines.some((deadline) => {
          const instant = Date.parse(deadline?.instant);
          return Number.isFinite(instant) && now < instant && instant <= windowEnd;
        });
      if (!matchesWindow) continue;
    }
    output.push({ edition, submission });
  }
  return output;
}

function seriesOf(edition) {
  return edition.seriesKey ?? edition.id;
}

function latestYearBySeries(editions) {
  const latest = new Map();
  for (const edition of editions) {
    if (!edition || typeof edition !== 'object') continue;
    const key = seriesOf(edition);
    if ((edition.year ?? 0) > (latest.get(key) ?? 0)) latest.set(key, edition.year);
  }
  return latest;
}

/**
 * Số kỳ khớp mọi điều kiện nhưng đang bị ẩn vì đã hết hạn (để báo "Có N kỳ đã hết hạn" kèm nút xem).
 * Bật "Hiện hạn đã qua" thì không còn gì bị ẩn.
 */
export function countHiddenPast(editions, inputState, options) {
  const state = normalizeState(inputState, options);
  if (state.past) return 0;
  return applyFilters(editions, { ...state, past: true }, options).length
    - applyFilters(editions, state, options).length;
}

/**
 * Đếm số kỳ theo từng khu vực và quốc gia, áp dụng mọi bộ lọc khác trừ chính khu vực/quốc gia
 * (đếm kiểu "facet": người dùng biết chọn khu vực nào sẽ ra bao nhiêu kết quả).
 * @returns {{ regions: Record<string, number>, countries: Record<string, number> }}
 */
export function countByPlace(editions, inputState, options) {
  const base = applyFilters(editions, { ...inputState, region: [], country: '' }, options);
  const regions = Object.fromEntries(REGION_CODES.map((code) => [code, 0]));
  const countries = {};
  for (const { edition } of base) {
    for (const code of REGION_CODES) if (regionsOf(edition).some(r => regionMatches(r, code))) regions[code] += 1;
    for (const code of countriesOf(edition)) countries[code] = (countries[code] ?? 0) + 1;
  }
  return { regions, countries };
}

export function sortEditions(items, inputState = DEFAULT_STATE) {
  // Tạo mảng mới để thao tác sắp xếp không làm đổi catalog ban đầu.
  const state = normalizeState(inputState);
  const sorted = Array.isArray(items) ? [...items] : [];
  const comparator = {
    deadline: compareDeadline,
    name: compareName,
    ccf: (left, right) => compareRank(left, right, 'ccf', CCF_VALUES),
    core: (left, right) => compareRank(left, right, 'core', CORE_VALUES),
  }[state.sort] ?? compareDeadline;
  const groups = searchGroups(state.q);
  const scores = new Map();
  function relevance(item) {
    if (!groups.length || state.sort !== 'deadline') return 0;
    if (!scores.has(item)) scores.set(item, searchScore(indexEntry(unwrapEdition(item)), groups));
    return scores.get(item);
  }
  return sorted.sort((left, right) => relevance(right) - relevance(left) || comparator(left, right) || compareId(left, right));
}

export function findNextDeadlineTime(editions, kind, now, getNextSubmission) {
  if (!Array.isArray(editions) || typeof getNextSubmission !== 'function') return null;

  let nearestTime = null;

  for (const edition of editions) {
    const submission = getNextSubmission(edition, { kind, now });
    for (const deadline of submission?.futureDeadlines || []) {
      const targetTime = Number.isFinite(deadline.targetTime)
        ? deadline.targetTime
        : Date.parse(deadline.instant);

      const isNearer = nearestTime === null || targetTime < nearestTime;
      if (Number.isFinite(targetTime) && targetTime > now && isNearer) {
        nearestTime = targetTime;
      }
    }
  }

  return nearestTime;
}

export function paginate(items, page, pageSize = PAGE_SIZE) {
  // Trang vượt giới hạn sẽ tự quay về trang cuối đang có dữ liệu.
  const source = Array.isArray(items) ? items : [];
  const safeSize = positiveInteger(pageSize, PAGE_SIZE);
  const total = source.length;
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(positiveInteger(page, 1), totalPages);
  const start = (safePage - 1) * safeSize;
  return {
    items: source.slice(start, start + safeSize),
    total,
    totalPages,
    page: safePage,
    pageSize: safeSize,
    start,
    end: Math.min(start + safeSize, total),
  };
}
