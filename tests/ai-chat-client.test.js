// Kiểm thử phần thuần của khung hỏi tiếp (TV4): gọi /api/chat, kiểm tra phản hồi, lưu hội thoại trong sessionStorage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_MESSAGE_MAX, SESSION_TTL_MS, contextFromMatch, createChatStore, isValidChat, pickStorage, requestChat,
  safeHref, slimTurn, validateChatMessage,
} from '../site/js/ai-chat-client.js';

const BASE = 'http://localhost:3000';
const FILTERS = { region: 'asia', countries: [], ccfMin: 'B', coreMin: null, withinDays: null, kind: 'any', fields: ['SC'], keywords: ['security'] };
const EDITION = { id: 'ccs27', seriesKey: 'SC/ccs', acronym: 'CCS' };
const MATCH_DATA = {
  offTopic: false, parsedFilters: FILTERS, relaxed: [], exploreUrl: 'conferences.html', cached: false,
  results: [{ id: 'ccs27', score: 90, reason: 'ok', matchedTopics: [], edition: EDITION }],
};
const CONTEXT = { filters: FILTERS, conferences: ['SC/ccs'], topic: 'bảo mật', turn: 1 };

function jsonResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
}

test('validateChatMessage: 2–500 ký tự sau khi bỏ khoảng trắng', () => {
  assert.equal(validateChatMessage(' a ').ok, false);
  assert.equal(validateChatMessage('ok').ok, true);
  assert.equal(validateChatMessage('a'.repeat(CHAT_MESSAGE_MAX)).ok, true);
  assert.equal(validateChatMessage('a'.repeat(CHAT_MESSAGE_MAX + 1)).ok, false);
  assert.equal(validateChatMessage(undefined).ok, false);
});

test('safeHref: chỉ nhận http/https', () => {
  assert.equal(safeHref('https://cvpr.thecvf.com/x'), 'https://cvpr.thecvf.com/x');
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', '//evil.example', '', null, 'cvpr.org']) assert.equal(safeHref(bad), '');
});

test('contextFromMatch: lấy bộ lọc, hội nghị (tối đa 5), đề tài và đặt lượt = 1', () => {
  const many = { ...MATCH_DATA, results: Array.from({ length: 7 }, (_, i) => ({ id: `e${i}`, edition: { id: `e${i}`, seriesKey: `X/s${i}` } })) };
  const context = contextFromMatch(many, 'a'.repeat(2000));
  assert.equal(context.conferences.length, 5);
  assert.equal(context.topic.length, 800);
  assert.equal(context.turn, 1);
  assert.deepEqual(contextFromMatch(MATCH_DATA, 'bảo mật').filters, FILTERS);
});

test('isValidChat: từng loại phản hồi phải đủ trường cần để dựng giao diện', () => {
  const context = { turn: 2 };
  assert.ok(isValidChat({ type: 'results', ...MATCH_DATA, context }));
  assert.ok(isValidChat({ type: 'answer', answer: 'x', conferences: [{ id: 'a', rows: [{ label: 'l', value: 'v' }] }], context }));
  assert.ok(isValidChat({ type: 'offTopic', context }));
  assert.ok(isValidChat({ type: 'limit', maxTurns: 8, context }));
  assert.ok(isValidChat({ type: 'clarify', reason: 'notFound', queries: ['x'], context }));
  assert.ok(isValidChat({ type: 'clarify', reason: 'ambiguous', options: [{ seriesKey: 'A/b', label: 'B' }], context }));

  assert.ok(!isValidChat(null));
  assert.ok(!isValidChat({ type: 'khac', context }));
  assert.ok(!isValidChat({ type: 'offTopic' }), 'thiếu context');
  assert.ok(!isValidChat({ type: 'offTopic', context: { turn: 'x' } }));
  assert.ok(!isValidChat({ type: 'results', results: [{ id: 'a' }], context }), 'kết quả thiếu edition');
  assert.ok(!isValidChat({ type: 'answer', answer: 5, conferences: [], context }));
  assert.ok(!isValidChat({ type: 'answer', answer: 'x', conferences: [{ id: 'a', rows: [{ label: 'l' }] }], context }));
  assert.ok(!isValidChat({ type: 'clarify', reason: 'ambiguous', options: [{ label: 'thiếu key' }], context }));
});

test('slimTurn: lượt trả danh sách chỉ giữ số lượng, loại khác giữ nguyên', () => {
  assert.deepEqual(slimTurn({ type: 'results', ...MATCH_DATA, parseFailed: true, context: { turn: 2 } }),
    { type: 'results', count: 1, parseFailed: true, rerankFailed: false });
  const answer = { type: 'answer', answer: 'x', conferences: [], context: { turn: 2 } };
  assert.equal(slimTurn(answer), answer);
});

test('requestChat: gửi message + context, chỉ thêm filters/askSeries khi có', async () => {
  const bodies = [];
  const fetchImpl = async (url, init) => {
    bodies.push({ url, body: JSON.parse(init.body) });
    return jsonResponse(200, { type: 'offTopic', context: { turn: 2 } });
  };
  const plain = await requestChat({ apiBase: BASE, message: 'chỉ lấy CORE A', context: CONTEXT, fetchImpl });
  assert.equal(plain.ok, true);
  assert.equal(bodies[0].url, `${BASE}/api/chat`);
  assert.deepEqual(bodies[0].body, { message: 'chỉ lấy CORE A', context: CONTEXT });

  await requestChat({ apiBase: BASE, message: 'Bỏ x', context: CONTEXT, filters: FILTERS, askSeries: 'SC/fse', fetchImpl });
  assert.deepEqual(bodies[1].body.filters, FILTERS);
  assert.equal(bodies[1].body.askSeries, 'SC/fse');
});

test('requestChat: lỗi mạng, hết giờ, 429, phản hồi sai định dạng đều trả error, không throw', async () => {
  const network = await requestChat({ apiBase: BASE, message: 'xin chào', context: CONTEXT, fetchImpl: async () => { throw new TypeError('x'); } });
  assert.equal(network.error.code, 'NETWORK');
  const timeout = await requestChat({ apiBase: BASE, message: 'xin chào', context: CONTEXT, fetchImpl: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); } });
  assert.equal(timeout.error.code, 'TIMEOUT');

  const limited = await requestChat({ apiBase: BASE, message: 'xin chào', context: CONTEXT, fetchImpl: async () => jsonResponse(429, { error: 'RATE_LIMITED', retryAfter: 17 }) });
  assert.equal(limited.ok, false);
  assert.equal(limited.error.retryAfter, 17);

  const bad = await requestChat({ apiBase: BASE, message: 'xin chào', context: CONTEXT, fetchImpl: async () => jsonResponse(200, { type: 'results' }) });
  assert.equal(bad.error.code, 'BAD_RESPONSE');
  const none = await requestChat({ apiBase: '', message: 'xin chào', context: CONTEXT });
  assert.equal(none.error.code, 'NOT_CONFIGURED');
});

test('createChatStore: lưu rồi đọc lại đúng; hết 30 phút thì coi như cuộc trò chuyện mới', () => {
  let clock = 1_000_000;
  const store = createChatStore(fakeStorage(), { now: () => clock });
  const state = { description: 'bảo mật', current: MATCH_DATA, turns: [{ message: 'x', data: { type: 'offTopic', context: { turn: 2 } } }], context: CONTEXT };
  assert.equal(store.load(), null);
  store.save(state);
  assert.deepEqual(store.load().turns, state.turns);
  assert.equal(store.load().description, 'bảo mật');

  clock += SESSION_TTL_MS - 1;
  assert.ok(store.load());
  clock += 2;
  assert.equal(store.load(), null, 'quá 30 phút');
});

test('createChatStore: dữ liệu hỏng, sai phiên bản hoặc thiếu trường thì bị bỏ, không ném lỗi', () => {
  const key = 'k';
  for (const raw of ['{hỏng', 'null', '"x"', JSON.stringify({ v: 2, savedAt: Date.now() }),
    JSON.stringify({ v: 1, savedAt: Date.now(), description: 'x', current: { results: [{ id: 'a' }] }, turns: [], context: CONTEXT }),
    JSON.stringify({ v: 1, savedAt: Date.now(), description: 'x', current: MATCH_DATA, turns: 'sai', context: CONTEXT }),
    JSON.stringify({ v: 1, savedAt: Date.now(), description: 'x', current: MATCH_DATA, turns: [], context: { turn: 'a' } })]) {
    assert.equal(createChatStore(fakeStorage({ [key]: raw }), { key }).load(), null, raw.slice(0, 30));
  }
});

test('createChatStore: nơi lưu ném lỗi (đầy, bị chặn) thì nuốt lỗi', () => {
  const broken = { getItem: () => { throw new Error('chặn'); }, setItem: () => { throw new Error('đầy'); }, removeItem: () => { throw new Error('chặn'); } };
  const store = createChatStore(broken);
  assert.doesNotThrow(() => store.save({ description: 'x' }));
  assert.doesNotThrow(() => store.clear());
  assert.equal(store.load(), null);
});

test('clear xóa cuộc trò chuyện đã lưu', () => {
  const storage = fakeStorage();
  const store = createChatStore(storage);
  store.save({ description: 'x', current: MATCH_DATA, turns: [], context: CONTEXT });
  assert.ok(store.load());
  store.clear();
  assert.equal(store.load(), null);
});

test('pickStorage: dùng sessionStorage khi chạy được, nếu bị chặn thì lưu tạm trong bộ nhớ', () => {
  const working = fakeStorage();
  assert.equal(pickStorage({ sessionStorage: working }), working);

  const blocked = { get sessionStorage() { throw new Error('SecurityError'); } };
  const fallback = pickStorage(blocked);
  fallback.setItem('a', '1');
  assert.equal(fallback.getItem('a'), '1');
  fallback.removeItem('a');
  assert.equal(fallback.getItem('a'), null);
  // và vẫn dùng được làm nơi lưu cho createChatStore
  assert.doesNotThrow(() => createChatStore(fallback).save({ description: 'x' }));
});
