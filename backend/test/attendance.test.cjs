const assert = require('node:assert/strict');
const test = require('node:test');
const { AttendanceService } = require('../dist/attendance.service.js');

function createAttendanceService({ isRepresentative }) {
  const queriedRoster = { value: false };
  const pool = {
    async execute(query) {
      if (query.includes('SELECT s.id AS student_id, sg.id AS group_id')) {
        return [[{ student_id: '17', group_id: '3' }]];
      }
      if (query.includes('SELECT gr.id')) {
        return [isRepresentative ? [{ id: '9' }] : []];
      }
      if (query.includes('GROUP_CONCAT(DISTINCT gr.role')) {
        queriedRoster.value = true;
        return [[
          { student_id: '17', full_name: 'Иван Иванов', roles: 'STAROSTA' },
          { student_id: '18', full_name: 'Пётр Петров', roles: null },
        ]];
      }
      throw new Error(`Unexpected query: ${query}`);
    },
  };
  const authService = {
    async getProfile() {
      return {
        role: 'STUDENT',
        full_name: 'Иван Иванов',
        course_name: '3 курс',
        group_name: '02371-ДБ',
      };
    },
  };
  return {
    service: new AttendanceService({ getPool: () => pool }, authService, {}),
    queriedRoster,
  };
}

test('only an active group representative can read their own group roster', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const { service, queriedRoster } = createAttendanceService({ isRepresentative: false });

  try {
    await assert.rejects(
      service.getGroupRoster('42'),
      /Состав группы доступен только старосте и заместителю/,
    );
    assert.equal(queriedRoster.value, false);
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

test('returns only names and roles for the representative active group', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const { service } = createAttendanceService({ isRepresentative: true });

  try {
    assert.deepEqual(await service.getGroupRoster('42'), {
      course_name: '3 курс',
      group_name: '02371-ДБ',
      students: [
        { student_id: '17', full_name: 'Иван Иванов', roles: ['STAROSTA'] },
        { student_id: '18', full_name: 'Пётр Петров', roles: [] },
      ],
    });
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});
