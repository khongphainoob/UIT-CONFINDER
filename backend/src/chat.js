// Luồng chatbot của POST /api/chat. Đọc từ trên xuống:
//   1. đọc và kiểm tra ngữ cảnh client gửi lên (server không lưu hội thoại);
//   2. AI (hoặc luật nếu AI lỗi) quyết định ý định: tìm / tinh chỉnh / hỏi về một hội nghị / lạc đề;
//   3. mỗi ý định có một nhánh xử lý riêng ở dưới.
// Mọi con số hiển thị (hạn, hạng, địa điểm) lấy từ dữ liệu, AI chỉ chọn và diễn đạt lại.
import { HttpError } from './errors.js';
import { createEmptyFilters, mergeFilters, validateFilters } from './filters.js';
import { cleanDescription, fromParseOutput } from './match.js';
import { parseByKeywords } from './keyword-parser.js';
import {
  ANSWER_SCHEMA, ANSWER_SYSTEM, INTENTS, MAX_ASK_CONFERENCES, ROUTER_SCHEMA, ROUTER_SYSTEM,
  buildAnswerUser, buildRouterUser,
} from './prompts.js';

const TOPIC_MAX = 800;
const REMEMBERED_CONFERENCES = 5;
const SHORT_FOLLOW_UP = 100; // câu ngắn từng này ký tự sau một lần tìm thì coi là tinh chỉnh (khi không có AI)

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * @param {{ config: object, ai: ReturnType<import('./ai-client.js').createAiClient>,
 *           matchService: ReturnType<import('./match.js').createMatchService>,
 *           qa: ReturnType<import('./conference-qa.js').createConferenceQa>,
 *           countries: string[], now?: () => number }} deps
 */
export function createChatService({ config, ai, matchService, qa, countries, now = Date.now }) {
  const { limits } = config;

  // Ngữ cảnh do client giữ và gửi lại mỗi lượt; coi như dữ liệu không đáng tin nên đọc lại từng trường.
  function readContext(raw) {
    const input = isPlainObject(raw) ? raw : {};
    const turn = Number.parseInt(input.turn, 10);
    return {
      filters: isPlainObject(input.filters) ? validateFilters(input.filters, { countries }) : null,
      conferences: (Array.isArray(input.conferences) ? input.conferences : [])
        .filter((key) => typeof key === 'string' && qa.hasSeries(key)).slice(0, REMEMBERED_CONFERENCES),
      topic: typeof input.topic === 'string' ? input.topic.slice(0, TOPIC_MAX) : '',
      turn: Number.isInteger(turn) ? Math.min(Math.max(turn, 0), 99) : 0,
    };
  }

  // ---------- Bước 2: ý định ----------

  async function route(text, context, at) {
    try {
      const raw = await ai.call({
        system: ROUTER_SYSTEM,
        user: buildRouterUser(text, { filters: context.filters, acronyms: context.conferences.map(qa.acronymOf) }, at),
        schema: ROUTER_SCHEMA,
        temperature: 0,
      }, limits.parseTimeoutMs);
      return {
        intent: INTENTS.includes(raw?.intent) ? raw.intent : 'find',
        filters: validateFilters(fromParseOutput(raw), { countries }),
        queries: (Array.isArray(raw?.conferences) ? raw.conferences : []).filter((name) => typeof name === 'string'),
        parseFailed: false,
      };
    } catch (error) {
      if (!ai.isDown(error)) throw error;
      return { ...routeByRules(text, context), parseFailed: true };
    }
  }

  // AI không dùng được: đoán ý định bằng từ điển. Kém thông minh hơn AI nhưng không để người dùng trắng tay.
  function routeByRules(text, context) {
    const isFollowUp = Boolean(context.filters) && text.length <= SHORT_FOLLOW_UP;
    const parsed = validateFilters(parseByKeywords(text, { countries, englishFallback: !isFollowUp }), { countries });
    const named = qa.findMentioned(text);
    const hasCondition = Boolean(parsed.region || parsed.countries.length || parsed.ccfMin || parsed.coreMin || parsed.withinDays);
    // Nhắc tên hội nghị mà không kèm điều kiện lọc nào: người dùng đang hỏi về hội nghị đó.
    if (named.length && !hasCondition) return { intent: 'ask', queries: named, filters: createEmptyFilters() };
    if (isFollowUp) {
      return { intent: 'refine', queries: [], filters: mergeFilters(context.filters, parsed) };
    }
    const understood = hasCondition || parsed.fields.length > 0 || parsed.keywords.length > 0;
    return { intent: understood ? 'find' : 'unclear', queries: [], filters: parsed };
  }

  // ---------- Bước 3: nhánh theo ý định ----------

  // Tìm hoặc tinh chỉnh: dùng lại luồng 5 bước của /api/match từ bước 3.
  // topic: đề tài dùng cho bước xếp hạng; tinh chỉnh thì nối vào đề tài lần trước để AI không quên đề tài ban đầu.
  async function find(topic, filters, { context, at, parseFailed }) {
    const { result } = await matchService.suggest(topic, filters, { at, parseFailed });
    return {
      type: 'results',
      ...result,
      context: {
        filters: result.parsedFilters,
        conferences: result.results.map((item) => item.edition.seriesKey).slice(0, REMEMBERED_CONFERENCES),
        topic,
        turn: context.turn + 1,
      },
    };
  }

  // Hỏi về hội nghị cụ thể. seriesKeys đã biết (người dùng bấm chọn khi tên bị trùng) thì không tra lại tên.
  async function ask(text, { queries, seriesKeys = [], context, at, aiDown }) {
    const next = { ...context, turn: context.turn + 1 };
    const keys = [...seriesKeys];
    const notFound = [];
    for (const query of queries.slice(0, MAX_ASK_CONFERENCES)) {
      const found = qa.resolve(query);
      if (found.length > 1) {
        // Tên trùng (FSE, SEC): hỏi lại thay vì đoán.
        return { type: 'clarify', reason: 'ambiguous', options: found.map((seriesKey) => ({ seriesKey, label: qa.labelOf(seriesKey) })), context: next };
      }
      if (found.length === 1) keys.push(found[0]);
      else notFound.push(query);
    }
    const facts = [...new Set(keys)].slice(0, MAX_ASK_CONFERENCES).map((key) => qa.describe(key, at)).filter(Boolean);
    if (!facts.length) return { type: 'clarify', reason: 'notFound', queries: notFound, context: next };

    let answer = null;
    if (!aiDown) {
      try {
        const raw = await ai.call({
          system: ANSWER_SYSTEM, user: buildAnswerUser(text, facts.map((fact) => fact.data), at), schema: ANSWER_SCHEMA, temperature: 0.2,
        }, limits.answerTimeoutMs);
        answer = qa.checkAnswer(raw?.answer, facts);
      } catch (error) {
        // 422 (bị chặn) cũng dùng câu mẫu: bảng thông tin là dữ liệu tĩnh, không có gì để chặn.
        if (!ai.isDown(error) && !(error instanceof HttpError && error.status === 422)) throw error;
      }
    }
    return {
      type: 'answer',
      answer: answer ?? qa.templateAnswer(facts),
      answerSource: answer ? 'ai' : 'template',
      conferences: facts.map(({ id, seriesKey, rows }) => ({ id, seriesKey, rows })),
      context: { ...next, conferences: facts.map((fact) => fact.seriesKey) },
    };
  }

  /**
   * @param {{ message: string, context?: object, filters?: object|null, askSeries?: string|null }} input
   *   filters: người dùng sửa chip nên bỏ qua bước AI; askSeries: người dùng bấm chọn một hội nghị bị trùng tên.
   */
  async function chat({ message, context: rawContext, filters: presetFilters = null, askSeries = null }) {
    const at = now();
    const text = cleanDescription(message);
    const context = readContext(rawContext);
    if (context.turn >= limits.chatMaxTurns) return { type: 'limit', maxTurns: limits.chatMaxTurns, context };

    if (presetFilters) {
      // Bỏ chip: bộ lọc đã sửa, đề tài giữ nguyên ("Bỏ Châu Á" không phải đề tài).
      return find(context.topic || text, validateFilters(presetFilters, { countries }), { context, at, parseFailed: false });
    }
    if (typeof askSeries === 'string' && qa.hasSeries(askSeries)) {
      return ask(text, { queries: [], seriesKeys: [askSeries], context, at, aiDown: false });
    }

    const routed = await route(text, context, at);
    switch (routed.intent) {
      case 'offTopic':
        return { type: 'offTopic', context: { ...context, turn: context.turn + 1 } };
      case 'ask':
        return { ...(await ask(text, { queries: routed.queries, context, at, aiDown: routed.parseFailed })), ...(routed.parseFailed && { parseFailed: true }) };
      case 'unclear':
        return { type: 'clarify', reason: 'unclear', parseFailed: true, context: { ...context, turn: context.turn + 1 } };
      default: { // find, refine
        const topic = routed.intent === 'refine' && context.topic ? `${context.topic} ${text}`.slice(-TOPIC_MAX) : text;
        return find(topic, routed.filters, { context, at, parseFailed: routed.parseFailed });
      }
    }
  }

  return { chat };
}
