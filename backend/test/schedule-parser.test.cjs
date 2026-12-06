const assert = require('node:assert/strict');
const test = require('node:test');
const { parseSheet } = require('../dist/schedule/schedule-parser.js');

function makeSheet(subjectRows, merges = []) {
  const sheet = { '!ref': 'A1:E10', '!merges': merges };
  const put = (row, column, value) => {
    const address = String.fromCharCode(65 + column) + String(row + 1);
    sheet[address] = { t: 's', v: value, w: value };
  };
  put(0, 0, 'Дни');
  put(0, 1, 'Часы');
  put(0, 2, '02121-ДБ');
  put(1, 0, 'ПОНЕДЕЛЬНИК');
  put(1, 1, '08.30-10.00');
  put(5, 1, '10.20-11.50');
  for (const [row, subject] of Object.entries(subjectRows)) {
    put(Number(row), 2, subject);
    put(Number(row), 3, 'Преподаватель');
    put(Number(row), 4, '101');
  }
  return sheet;
}

test('parses weekly and alternating-week lessons from a four-row block', () => {
  const sheet = makeSheet(
    { 1: 'Лекция', 5: 'Алгебра', 7: 'Геометрия' },
    [{ s: { r: 1, c: 2 }, e: { r: 4, c: 2 } }],
  );

  const result = parseSheet(sheet, '1 курс', '02121-ДБ');

  assert.deepEqual(
    result.lessons.map(({ week_pattern: pattern }) => pattern),
    ['EVERY', 'TOP', 'BOTTOM'],
  );
  assert.equal(result.lessons[0].starts_at, '08:30:00');
  assert.equal(result.lessons[1].instructor_name, 'Преподаватель');
  assert.equal(result.lessons[1].room, '101');
});

test('normalizes dashes in requested group names and rejects ambiguous positions', () => {
  const normalized = parseSheet(makeSheet({ 1: 'Лекция' }), '1 курс', '02121–ДБ');
  assert.equal(normalized.group_name, '02121-ДБ');
  assert.throws(
    () => parseSheet(makeSheet({ 2: 'Лекция' }), '1 курс', '02121-ДБ'),
    /неоднозначное расположение/,
  );
});
