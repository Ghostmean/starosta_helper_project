const assert = require('node:assert/strict');
const test = require('node:test');
const { formatDaySchedule } = require('../dist/telegram/telegram-bot.service.js');

test('formats and sorts a selected day, including week and room details', () => {
  const schedule = {
    group_name: '02121-ДБ',
    sheet_name: '1 курс',
    lessons: [
      {
        day_of_week: 1,
        starts_at: '11:50:00',
        ends_at: '13:20:00',
        week_pattern: 'BOTTOM',
        subject: 'Геометрия',
        instructor_name: null,
        room: null,
      },
      {
        day_of_week: 1,
        starts_at: '08:30:00',
        ends_at: '10:00:00',
        week_pattern: 'TOP',
        subject: 'Алгебра',
        instructor_name: 'Иванов Иван Иванович',
        room: '203',
      },
    ],
  };

  const message = formatDaySchedule(schedule, 1);

  assert.ok(message.indexOf('Алгебра') < message.indexOf('Геометрия'));
  assert.match(message, /08:30–10:00 \(верхняя неделя\)/);
  assert.match(message, /Преподаватель: Иванов Иван Иванович/);
  assert.match(message, /Аудитория: 203/);
});

test('reports an empty day', () => {
  assert.equal(
    formatDaySchedule({ group_name: '02121-ДБ', sheet_name: '1 курс', lessons: [] }, 7),
    '02121-ДБ — Воскресенье\n\nПар нет.',
  );
});
