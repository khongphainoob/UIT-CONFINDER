// Công cụ dùng chung cho test backend: catalog thật nạp một lần, Gemini giả, server tạm.
import { createApp } from '../src/app.js';
import { loadCatalog } from '../src/catalog.js';
import { loadConfig } from '../src/config.js';
import { createServices } from '../src/services.js';

// Mốc cố định: snapshot tạo ngày 27/10/2026, nên 01/11/2026 còn nhiều hạn tương lai để test.
export const FIXED_NOW = Date.parse('2026-11-01T00:00:00Z');
export const ORIGIN = 'http://127.0.0.1:5500';

let catalogPromise;
export function getCatalog() {
  // Luôn dùng snapshot cố định, kể cả khi máy đã có data/catalog.enriched.json từ lần chạy ingest.
  catalogPromise ??= loadCatalog({ enrichedPath: null });
  return catalogPromise;
}

export function testConfig(env = {}) {
  return loadConfig({ ALLOWED_ORIGIN: ORIGIN, GEMINI_API_KEY: 'test-key', GEMINI_MODEL: 'test-model', ...env });
}

/**
 * Gemini giả: mỗi lần gọi lấy phần tử tiếp theo trong hàng đợi.
 * Phần tử là object (trả về), Error (throw) hoặc hàm (request) => kết quả.
 * Ghi lại mọi request để test kiểm tra prompt đã gửi.
 */
export function fakeGemini(queue) {
  const calls = [];
  const models = []; // model mỗi lần gọi, để test kiểm tra việc chuyển sang model dự phòng
  const generate = async (gemini, request) => {
    calls.push(request);
    models.push(gemini.model);
    if (!queue.length) throw new Error('Gemini giả: hết kết quả trong hàng đợi');
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(request) : structuredClone(next);
  };
  return { generate, calls, models };
}

// Lấy danh sách ứng viên mà backend gửi cho Gemini ở bước 5.
export function candidatesOf(request) {
  const match = /<candidates>\n([\s\S]*)\n<\/candidates>/.exec(request.user);
  return match ? JSON.parse(match[1]) : [];
}

export async function createTestServices({ generate, env, now = () => FIXED_NOW, catalog: customCatalog } = {}) {
  const config = testConfig(env);
  const catalog = customCatalog ?? await getCatalog();
  const services = createServices({ config, catalog, generate, now });
  return { config, catalog, ...services };
}

export async function startServer(options = {}) {
  const deps = await createTestServices(options);
  const server = createApp(deps).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return { ...deps, server, base: `http://127.0.0.1:${server.address().port}` };
}

export function postJson(url, body, headers = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// Câu trả lời mẫu của bước 1 (đã theo PARSE_SCHEMA: "none"/0 thay cho null).
export const PARSE_SECURITY_ASIA = {
  offTopic: false,
  region: 'asia',
  countries: [],
  ccfMin: 'B',
  coreMin: 'none',
  withinDays: 0,
  kind: 'any',
  fields: ['SC'],
  keywords: ['LLM security', 'prompt injection', 'adversarial machine learning'],
};

// Câu trả lời mẫu của bước phân loại ý định trong /api/chat (đã theo ROUTER_SCHEMA).
export function routed(intent, extra = {}) {
  return {
    intent, region: 'none', countries: [], ccfMin: 'none', coreMin: 'none', withinDays: 0,
    kind: 'any', fields: [], keywords: [], conferences: [], ...extra,
  };
}

// Catalog thật nhưng CVPR có thêm mô tả và chủ đề, như sau khi chạy crawl + enrich.
export async function getEnrichedCatalog() {
  const catalog = await getCatalog();
  const editions = catalog.editions.map((edition) => (edition.seriesKey === 'AI/cvpr'
    ? { ...edition, summary: 'Premier computer vision conference.', topics: ['object detection', '3d vision', 'image segmentation'], links: { ...edition.links, cfp: 'https://cvpr.thecvf.com/cfp' } }
    : edition));
  return { ...catalog, editions };
}
