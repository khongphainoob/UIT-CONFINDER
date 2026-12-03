// Dự phòng bước 1: đọc câu hỏi bằng từ điển khi AI không dùng được.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateFilters } from '../src/filters.js';
import { parseByKeywords } from '../src/keyword-parser.js';
import { getCatalog } from './helpers.js';

const { countries } = await getCatalog();
const parse = (text) => parseByKeywords(text, { countries });

test('câu ví dụ chính: khu vực, hạng, thời gian, lĩnh vực và từ khóa tiếng Anh', () => {
  const filters = parse('Tôi làm bảo mật cho AI agent, phát hiện prompt injection, muốn nộp ở châu Á trong 3 tháng tới, CCF B trở lên.');
  assert.equal(filters.region, 'asia');
  assert.equal(filters.ccfMin, 'B');
  assert.equal(filters.withinDays, 90);
  assert.deepEqual(filters.fields, ['SC']);
  assert.ok(filters.keywords.includes('security') && filters.keywords.includes('prompt injection'));
});

test('"đông nam á" không bị đọc nhầm thành "đông á" hay "nam á"', () => {
  assert.equal(parse('hội nghị học máy ở Đông Nam Á').region, 'sea');
  assert.equal(parse('hội nghị học máy ở Đông Á').region, 'east-asia');
  assert.equal(parse('hội nghị học máy ở Nam Á').region, 'south-asia');
  assert.equal(parse('hội nghị học máy ở Việt Nam').region, 'vietnam');
});

test('quốc gia: "Nhật" có dấu là Nhật Bản, "nhất" không phải', () => {
  assert.deepEqual(parse('đề tài học máy, muốn nộp ở Nhật hoặc Singapore').countries.sort(), ['JP', 'SG']);
  assert.deepEqual(parse('hội nghị học máy tốt nhất cho người mới').countries, []);
});

test('hạng CCF, CORE và loại hạn nộp', () => {
  const filters = parse('kiểm thử phần mềm, cần CORE A* trở lên, còn hạn full paper');
  assert.equal(filters.coreMin, 'A*');
  assert.equal(filters.kind, 'paper');
  assert.equal(parse('hạng A về cơ sở dữ liệu').ccfMin, 'A');
  assert.equal(parse('mô tả có chữ abstract trong đề tài học sâu').kind, 'abstract');
});

test('thời gian: tháng, tuần, nửa năm; "năm sau" không phải giới hạn', () => {
  assert.equal(parse('học máy, còn 2 tháng để nộp').withinDays, 60);
  assert.equal(parse('học máy, trong 4 tuần tới').withinDays, 28);
  assert.equal(parse('học máy, nửa năm nữa').withinDays, 180);
  assert.equal(parse('học máy, muốn nộp vào năm sau').withinDays, null);
});

test('tên viết tắt hội nghị gõ hoa được đưa vào từ khóa; CCF/CORE thì không', () => {
  const filters = parse('Muốn nộp CVPR hoặc ICCV, hạng CCF A');
  assert.deepEqual(filters.keywords, ['cvpr', 'iccv']);
});

test('không nhận ra gì tiếng Việt thì lấy từ tiếng Anh trong câu làm từ khóa', () => {
  const filters = parse('Mình đang làm về quantum annealing optimization cho bài toán lập lịch');
  assert.ok(filters.keywords.includes('quantum') && filters.keywords.includes('annealing'));
});

test('englishFallback: false thì phần tinh chỉnh không sinh từ khóa đề tài', () => {
  const text = 'chỉ lấy CORE A thôi';
  assert.deepEqual(parseByKeywords(text, { countries, englishFallback: false }).keywords, []);
  assert.ok(parse(text).keywords.includes('core'), 'mặc định vẫn lấy từ tiếng Anh khi không nhận ra gì');
});

test('kết quả qua validateFilters luôn hợp lệ, kể cả với chữ lạ', () => {
  for (const text of ['', '   ', '🙂🙂🙂', '<script>alert(1)</script>', 'a'.repeat(1500), "'; DROP TABLE editions; --"]) {
    const clean = validateFilters(parse(text), { countries });
    assert.ok(Array.isArray(clean.keywords) && clean.keywords.length <= 10);
    assert.ok(clean.countries.length <= 5);
  }
});
