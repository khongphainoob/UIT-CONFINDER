// Hỏi đáp về một hội nghị: tìm theo tên, dựng bảng thông tin từ dữ liệu, kiểm tra câu AI viết.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConferenceQa } from '../src/conference-qa.js';
import { FIXED_NOW, getEnrichedCatalog } from './helpers.js';

const qa = createConferenceQa(await getEnrichedCatalog());
const cvpr = qa.describe('AI/cvpr', FIXED_NOW);

test('tìm theo tên viết tắt (không phân biệt hoa thường), theo tên đầy đủ, và báo mơ hồ khi trùng', () => {
  assert.deepEqual(qa.resolve('CVPR'), ['AI/cvpr']);
  assert.deepEqual(qa.resolve('cvpr'), ['AI/cvpr']);
  assert.deepEqual(qa.resolve('Computer Vision and Pattern Recognition').sort(), ['AI/cvpr', 'CG/prcv']);
  assert.deepEqual(qa.resolve('FSE').sort(), ['SC/fse', 'SE/fse']);
  assert.deepEqual(qa.resolve('khong-co-hoi-nghi-nay'), []);
  assert.deepEqual(qa.resolve('international conference'), [], 'tên chung chung khớp quá nhiều thì coi như không tìm thấy');
  assert.deepEqual(qa.resolve('  '), []);
});

test('findMentioned: chỉ nhận tên viết tắt từ 3 ký tự trong câu', () => {
  assert.deepEqual(qa.findMentioned('CVPR hạn khi nào, so sánh với ICCV nhé, và ai'), ['cvpr', 'iccv']);
  assert.deepEqual(qa.findMentioned('tôi muốn tìm hội nghị về học máy'), []);
});

test('describe: dữ liệu và các dòng hiển thị lấy từ catalog, kèm chủ đề và link CFP khi có', () => {
  assert.equal(cvpr.data.acronym, 'CVPR');
  assert.equal(cvpr.data.core, 'A*');
  assert.equal(cvpr.data.nextDeadline.date, '11/11/2026');
  assert.equal(cvpr.data.deadlineStatus, 'upcoming');
  assert.deepEqual(cvpr.data.topics, ['object detection', '3d vision', 'image segmentation']);
  const rows = Object.fromEntries(cvpr.rows.map((row) => [row.label, row]));
  assert.match(rows['Hạn nộp'].value, /abstract 11\/11\/2026, full paper 17\/11\/2026 \(hạn gần nhất còn 11 ngày\)/);
  assert.equal(rows['Chủ đề'].value, 'object detection, 3d vision, image segmentation');
  assert.equal(rows['Trang CFP'].href, 'https://cvpr.thecvf.com/cfp');
});

test('thiếu dữ liệu thì nói "dữ liệu chưa có", không điền chữ đoán', () => {
  const bare = createConferenceQa({ editions: [{
    id: 'x1', seriesKey: 'AI/x', acronym: 'XCONF', name: 'X Conference', year: 2030, fields: ['AI'], ranks: {}, rounds: [], links: {},
  }] });
  const fact = bare.describe('AI/x', FIXED_NOW);
  const values = fact.rows.map((row) => row.value);
  assert.ok(values.includes('Dữ liệu chưa có'));
  assert.ok(values.includes('Hạn nộp chưa xác định'));
  assert.ok(values.includes('Dữ liệu chưa có chủ đề chi tiết'));
  assert.ok(!fact.rows.some((row) => row.label === 'Hạng' || row.label === 'Trang CFP'));
  assert.match(bare.templateAnswer([fact]), /Dữ liệu chưa có chủ đề chi tiết/);
});

test('kỳ cũ đã đóng và không còn kỳ mới: báo đã đóng hạn', () => {
  const late = qa.describe('AI/cvpr', Date.parse('2030-01-01T00:00:00Z'));
  assert.equal(late.data.nextDeadline, null);
  assert.ok(late.rows.some((row) => row.value.includes('đã đóng hạn') || row.value.includes('chưa xác định')));
});

test('checkAnswer nhận câu chỉ dùng năm, ngày, số có trong dữ liệu', () => {
  const ok = 'CVPR 2027 thuộc lĩnh vực trí tuệ nhân tạo, hạn abstract 11/11/2026, còn 11 ngày nữa.';
  assert.equal(qa.checkAnswer(ok, [cvpr]), ok);
});

test('checkAnswer loại câu có năm, ngày, số ngày hoặc link bịa; câu rỗng hoặc quá dài', () => {
  const bad = [
    'CVPR 2031 sẽ ở Seattle.',
    'Hạn full paper là 05/05/2030.',
    'Hạn là 11/12.',
    'Còn 99 ngày nữa là hết hạn.',
    'Xem tại https://gia-mao.example/cfp',
    '',
    'a '.repeat(400),
    undefined,
    { answer: 'không phải chuỗi' },
  ];
  for (const text of bad) assert.equal(qa.checkAnswer(text, [cvpr]), null, String(text).slice(0, 40));
});

test('labelOf: nhãn có lĩnh vực để người dùng phân biệt hai hội nghị trùng tên', () => {
  assert.notEqual(qa.labelOf('SC/fse'), qa.labelOf('SE/fse'));
  assert.match(qa.labelOf('SE/fse'), /^FSE \(/);
});
