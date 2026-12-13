const assert = require('node:assert/strict');
const test = require('node:test');
const { AttendanceService } = require('../dist/attendance/attendance.service.js');
const { isoWeekday, localSchoolDate } = require('../dist/common/school-calendar.js');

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
      /Функция доступна только старосте и заместителю/,
    );
    await assert.rejects(
      service.getAttendanceRegister('42'),
      /Функция доступна только старосте и заместителю/,
    );
    assert.equal(queriedRoster.value, false);
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

function createRegisterService({ isRepresentative = true, semesterStart, saveResult } = {}) {
  const date = localSchoolDate();
  const weekday = isoWeekday(date);
  const saves = [];
  const pool = {
    async execute(query, parameters) {
      if (query.includes('SELECT s.id AS student_id, sg.id AS group_id')) {
        return [[{ student_id: '17', group_id: '3' }]];
      }
      if (query.includes('SELECT gr.id')) {
        return [isRepresentative ? [{ id: '9' }] : []];
      }
      if (query.includes('DATE_FORMAT(sem.starts_on')) {
        return [[{
          semester_start: semesterStart ?? '2020-01-01',
          semester_end: '2099-12-31',
          week_type: 'TOP',
        }]];
      }
      if (query.includes("WHERE status = 'SCHEDULED'")) {
        return [[{ id: '801' }]];
      }
      if (query.includes('GROUP_CONCAT(DISTINCT gr.role')) {
        return [[
          { student_id: '17', full_name: 'Алексей Иванов', roles: 'STAROSTA' },
          { student_id: '19', full_name: 'Борис Петров', roles: null },
          { student_id: '18', full_name: 'Василий Волков', roles: null },
        ]];
      }
      if (query.includes('SELECT lesson_instance_id, student_id')) {
        return [[
          {
            lesson_instance_id: '801',
            student_id: '17',
            student_mark: 'PRESENT',
            marked_by_user_id: null,
          },
          {
            lesson_instance_id: '801',
            student_id: '18',
            student_mark: 'LATE',
            marked_by_user_id: '42',
          },
        ]];
      }
      if (query.includes('INSERT INTO attendance')) {
        assert.equal(
          (query.match(/\?/g) ?? []).length,
          parameters.length,
          'attendance statement placeholders must match bound parameters',
        );
        saves.push({ query, parameters });
        return [{ affectedRows: saveResult ?? 1 }];
      }
      throw new Error(`Unexpected query: ${query}`);
    },
    async getConnection() {
      return {
        async beginTransaction() {},
        async execute(query) {
          if (query.includes('INSERT INTO schedule_weeks')) {
            return [{ insertId: '44' }];
          }
          if (query.includes('INSERT INTO lesson_instances')) {
            return [{ insertId: '801' }];
          }
          if (query.includes('INSERT IGNORE INTO lesson_instance_groups')) {
            return [{ affectedRows: 1 }];
          }
          throw new Error(`Unexpected connection query: ${query}`);
        },
        async commit() {},
        async rollback() {},
        release() {},
      };
    },
  };
  const scheduleService = {
    getSchedule() {
      return {
        lessons: [{
          day_of_week: weekday,
          starts_at: '00:00:00',
          ends_at: '01:30:00',
          week_pattern: 'EVERY',
          subject: 'Математика',
          instructor_name: null,
          room: null,
        }],
      };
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
    date,
    saves,
    service: new AttendanceService({ getPool: () => pool }, authService, scheduleService),
  };
}

test('attendance register returns the dated lesson and sorted group roster', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const { date, service } = createRegisterService();

  try {
    const register = await service.getAttendanceRegister('42', date);
    assert.equal(register.date, date);
    assert.equal(register.lessons.length, 1);
    assert.deepEqual(
      register.lessons[0].students.map(({ full_name, student_mark }) => [full_name, student_mark]),
      [
        ['Алексей Иванов', 'PRESENT'],
        ['Борис Петров', null],
        ['Василий Волков', 'LATE'],
      ],
    );
    assert.equal(register.lessons[0].students[0].marked_by_representative, false);
    assert.equal(register.lessons[0].students[2].marked_by_representative, true);
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

test('attendance register rejects dates before the current semester and in the future', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const date = localSchoolDate();
  const { service } = createRegisterService({ semesterStart: date });
  const beforeSemester = dateAfter(date, -1);

  try {
    await assert.rejects(
      service.getAttendanceRegister('42', beforeSemester),
      /Выберите дату текущего семестра/,
    );
    await assert.rejects(
      service.getAttendanceRegister('42', '2999-01-01'),
      /будущую дату/,
    );
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

test('representative can save and later replace a group attendance mark', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const { date, saves, service } = createRegisterService();

  try {
    await service.markGroupAttendance('42', '801', '18', date, 'ABSENT');
    assert.equal(saves.length, 1);
    assert.match(saves[0].query, /ON DUPLICATE KEY UPDATE/);
    assert.match(saves[0].query, /marked_by_user_id = VALUES\(marked_by_user_id\)/);
    assert.equal(saves[0].parameters[0], '18');
    assert.equal(saves[0].parameters[1], 'ABSENT');
    assert.equal(saves[0].parameters[2], '42');
    assert.match(saves[0].query, /representative_role\.role IN \('STAROSTA', 'DEPUTY'\)/);
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

function createAnalyticsService() {
  const currentDate = localSchoolDate();
  const weekday = isoWeekday(currentDate);
  const weekStart = dateAfter(currentDate, 1 - weekday);
  const scheduleLesson = {
    day_of_week: weekday,
    starts_at: '00:00:00',
    ends_at: '01:30:00',
    week_pattern: 'EVERY',
    subject: 'Математика',
    instructor_name: null,
    room: null,
  };
  const pool = {
    async execute(query, parameters = []) {
      if (query.includes('SELECT s.id AS student_id, sg.id AS group_id')) {
        return [[{
          student_id: '17',
          group_id: '3',
          membership_starts_on: weekStart,
        }]];
      }
      if (query.includes('SELECT gr.id')) return [[{ id: '9' }]];
      if (query.includes('FROM semesters')) {
        return [[{
          id: '5',
          semester_start: weekStart,
          semester_end: '2099-12-31',
        }]];
      }
      if (query.includes('SELECT DATE_FORMAT(calendar_date')) {
        const days = [];
        for (let date = parameters[1]; date <= parameters[2]; date = dateAfter(date, 1)) {
          days.push({ calendar_date: date, week_type: 'TOP' });
        }
        return [days];
      }
      if (query.includes('SELECT DATE_FORMAT(li.lesson_date')) {
        return [[{
          lesson_date: currentDate,
          starts_at: scheduleLesson.starts_at,
          ends_at: scheduleLesson.ends_at,
          subject: scheduleLesson.subject,
          instructor_name: null,
          room: null,
          student_mark: 'PRESENT',
        }]];
      }
      if (query.includes("WHERE status = 'SCHEDULED'")) return [[{ id: '801' }]];
      if (query.includes('FROM group_memberships') && query.includes('WHERE group_id = ?')) {
        return [[
          { student_id: '17', starts_on: weekStart, ends_on: null },
          { student_id: '18', starts_on: weekStart, ends_on: null },
          { student_id: '19', starts_on: weekStart, ends_on: null },
        ]];
      }
      if (query.includes('SELECT a.lesson_instance_id, a.student_id, a.student_mark')) {
        return [[
          { lesson_instance_id: '801', student_id: '17', student_mark: 'PRESENT' },
          { lesson_instance_id: '801', student_id: '18', student_mark: 'ABSENT' },
        ]];
      }
      throw new Error(`Unexpected query: ${query}`);
    },
    async getConnection() {
      return {
        async beginTransaction() {},
        async execute(query) {
          if (query.includes('INSERT INTO schedule_weeks')) return [{ insertId: '44' }];
          if (query.includes('INSERT INTO lesson_instances')) return [{ insertId: '801' }];
          if (query.includes('INSERT IGNORE INTO lesson_instance_groups')) {
            return [{ affectedRows: 1 }];
          }
          throw new Error(`Unexpected connection query: ${query}`);
        },
        async commit() {},
        async rollback() {},
        release() {},
      };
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
  const scheduleService = {
    getSchedule() {
      return { lessons: [scheduleLesson] };
    },
  };
  return {
    currentDate,
    service: new AttendanceService({ getPool: () => pool }, authService, scheduleService),
  };
}

test('student summary counts unmarked scheduled lessons as missed', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const { service } = createAnalyticsService();
  try {
    assert.deepEqual(await service.getStudentAttendanceSummary('42'), {
      current_date: localSchoolDate(),
      semester_start: dateAfter(localSchoolDate(), 1 - isoWeekday(localSchoolDate())),
      total_lessons: 1,
      attended_lessons: 1,
      missed_lessons: 0,
      attendance_percentage: 100,
    });
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

test('weekly report summarizes present, absent, and unmarked students for each lesson', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const { currentDate, service } = createAnalyticsService();
  try {
    const report = await service.getWeeklyAttendanceReport('42', currentDate);
    const lesson = report.lessons.find((item) => item.date === currentDate);
    assert.ok(lesson);
    assert.equal(lesson.total_students, 3);
    assert.equal(lesson.present_count, 1);
    assert.equal(lesson.absent_count, 1);
    assert.equal(lesson.late_count, 0);
    assert.equal(lesson.unmarked_count, 1);
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

function dateAfter(date, days) {
  const result = new Date(`${date}T00:00:00.000Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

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
