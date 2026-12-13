const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const test = require('node:test');
const {
  AuthService,
  parseRegistrationBody,
  parseTeacherRegistrationBody,
} = require('../dist/auth/auth.service.js');
const { isConfiguredAdmin } = require('../dist/common/admin-access.js');
const { DatabaseService } = require('../dist/database/database.service.js');
const {
  parseStudentProfileUpdate,
  ProfileService,
} = require('../dist/auth/profile.service.js');
const {
  addIsoDays,
  isIsoDate,
  isoWeekday,
  localSchoolDate,
} = require('../dist/common/school-calendar.js');
const {
  createSessionToken,
  verifySessionToken,
} = require('../dist/common/session-token.js');
const { verifyTelegramInitData } = require('../dist/auth/telegram-auth.js');

function signedInitData(botToken, user, authDate) {
  const parameters = new URLSearchParams({
    auth_date: String(authDate),
    query_id: 'sample-query',
    user: JSON.stringify(user),
  });
  const checkString = [...parameters.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(checkString).digest('hex');
  parameters.set('hash', hash);
  return parameters.toString();
}

test('validates signed Telegram init data and rejects tampering or expired data', () => {
  const botToken = 'test-bot-token';
  const now = 1_800_000_000;
  const initData = signedInitData(
    botToken,
    { id: 12345, first_name: 'Student', username: 'student' },
    now,
  );

  assert.deepEqual(verifyTelegramInitData(initData, botToken, now), {
    id: 12345,
    first_name: 'Student',
    username: 'student',
  });
  assert.throws(
    () => verifyTelegramInitData(initData.replace('Student', 'Attacker'), botToken, now),
    /Не удалось подтвердить аккаунт Telegram/,
  );
  assert.throws(
    () => verifyTelegramInitData(initData, botToken, now + 24 * 60 * 60 + 1),
    /Данные Telegram устарели/,
  );
});

test('accepts a valid student registration and rejects malformed contact data', () => {
  const registration = {
    full_name: 'Иванов Иван Иванович',
    phone: '+7 900 000-00-00',
    email: 'Student@example.com',
    course_name: '3 курс',
    group_name: '02371-ДБ',
    personal_data_consent: true,
  };

  assert.deepEqual(parseRegistrationBody(registration), {
    full_name: registration.full_name,
    phone: registration.phone,
    email: 'student@example.com',
    course_name: registration.course_name,
    group_name: registration.group_name,
  });
  assert.throws(
    () => parseRegistrationBody({ ...registration, email: 'not-an-email' }),
    /корректный адрес/,
  );
  assert.throws(
    () => parseRegistrationBody({ ...registration, full_name: 'Student123' }),
    /ФИО/,
  );
  assert.throws(
    () => parseRegistrationBody({ ...registration, personal_data_consent: false }),
    /согласие/,
  );
});

test('requires a valid activation code and consent for teacher registration', () => {
  const registration = {
    activation_code: 'single-use-code',
    full_name: 'Иванов Иван Иванович',
    instructor_name: 'Петров Петр Петрович',
    personal_data_consent: true,
  };
  assert.deepEqual(parseTeacherRegistrationBody(registration), {
    activation_code: registration.activation_code,
    full_name: registration.full_name,
    instructor_name: registration.instructor_name,
  });
  assert.throws(
    () => parseTeacherRegistrationBody({ ...registration, personal_data_consent: false }),
    /согласие/,
  );
  assert.throws(
    () => parseTeacherRegistrationBody({ ...registration, full_name: 'Teacher 7' }),
    /ФИО/,
  );
});

test('links a registered teacher account to the instructor directory', async () => {
  const botTokenKey = 'TELEGRAM_BOT_TOKEN';
  const sessionSecretKey = 'AUTH_SESSION_SECRET';
  const adminIdsKey = 'ADMIN_TELEGRAM_IDS';
  const previous = {
    [botTokenKey]: process.env[botTokenKey],
    [sessionSecretKey]: process.env[sessionSecretKey],
    [adminIdsKey]: process.env[adminIdsKey],
  };
  const botToken = 'test-bot-token';
  const now = Math.floor(Date.now() / 1000);
  const fullName = 'Иванов Иван Иванович';
  const instructorName = 'Петров Петр Петрович';
  const teacherInserts = [];

  process.env[botTokenKey] = botToken;
  process.env[sessionSecretKey] = 'test-session-secret-with-more-than-32-characters';
  delete process.env[adminIdsKey];

  const connection = {
    async beginTransaction() {},
    async execute(query, parameters) {
      if (query.includes('SELECT id') && query.includes('teacher_activation_codes')) {
        return [[{ id: '90' }]];
      }
      if (query.includes('INSERT INTO app_users')) return [{ insertId: '51' }];
      if (query.includes('SELECT id FROM students')) return [[]];
      if (query.includes('INSERT INTO instructors')) return [{ insertId: '73' }];
      if (query.includes('INSERT INTO teachers')) {
        teacherInserts.push({ query, parameters });
        return [{ affectedRows: 1 }];
      }
      if (query.includes('UPDATE teacher_activation_codes')) {
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected connection query: ${query}`);
    },
    async commit() {},
    async rollback() {},
    release() {},
  };
  const database = {
    getPool: () => ({ getConnection: async () => connection }),
  };
  const scheduleService = { getInstructors: () => [instructorName] };
  const service = new AuthService(database, scheduleService, {});
  const initData = signedInitData(
    botToken,
    { id: 12345, first_name: 'Иван' },
    now,
  );

  try {
    await service.registerTeacher(initData, {
      activation_code: 'single-use-code',
      full_name: fullName,
      instructor_name: instructorName,
    });
    assert.equal(teacherInserts.length, 1);
    assert.match(teacherInserts[0].query, /instructor_id/);
    assert.deepEqual(teacherInserts[0].parameters, [
      '51',
      '73',
      fullName,
      instructorName,
    ]);
  } finally {
    for (const key of [botTokenKey, sessionSecretKey, adminIdsKey]) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test('student profile updates validate and only modify name and email', async () => {
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';
  const updates = [];
  const pool = {
    async execute(query, parameters) {
      if (query.includes('SELECT telegram_user_id, first_name, last_name')) {
        return [[{ telegram_user_id: '12345', first_name: 'Иван', last_name: 'Иванов' }]];
      }
      if (query.includes('JOIN students s ON s.app_user_id = au.id')) {
        return [[{
          app_user_id: '42',
          full_name: updates[0]?.[0] ?? 'Иван Иванов',
          phone_number: '+7 900 000-00-00',
          email: updates[0]?.[1] ?? 'ivan@example.com',
          course_name: '3 курс',
          group_name: '02371-ДБ',
        }]];
      }
      if (query.includes('UPDATE students')) {
        updates.push(parameters);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected query: ${query}`);
    },
  };
  const service = new ProfileService({ getPool: () => pool });

  try {
    const update = parseStudentProfileUpdate({
      full_name: 'Петров Пётр Иванович',
      email: 'PETROV@example.com',
      course_name: 'другая группа',
    });
    assert.deepEqual(update, {
      full_name: 'Петров Пётр Иванович',
      email: 'petrov@example.com',
    });
    assert.deepEqual(await service.updateStudentProfile('42', update), {
      role: 'STUDENT',
      is_admin: false,
      full_name: 'Петров Пётр Иванович',
      phone: '+7 900 000-00-00',
      email: 'petrov@example.com',
      course_name: '3 курс',
      group_name: '02371-ДБ',
    });
    assert.deepEqual(updates, [['Петров Пётр Иванович', 'petrov@example.com', '42']]);
    assert.throws(
      () => parseStudentProfileUpdate({ full_name: 'Invalid 123', email: 'bad' }),
      /корректное ФИО/,
    );
  } finally {
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

test('only server-configured Telegram IDs are administrators', () => {
  const previous = process.env.ADMIN_TELEGRAM_IDS;
  process.env.ADMIN_TELEGRAM_IDS = '12345, 67890';
  try {
    assert.equal(isConfiguredAdmin(12345), true);
    assert.equal(isConfiguredAdmin('67890'), true);
    assert.equal(isConfiguredAdmin('99999'), false);
    process.env.ADMIN_TELEGRAM_IDS = '12345,invalid';
    assert.throws(() => isConfiguredAdmin('12345'), /ADMIN_TELEGRAM_IDS/);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
    else process.env.ADMIN_TELEGRAM_IDS = previous;
  }
});

test('allows an administrator with an active student profile to use student mode', async () => {
  const previousAdminIds = process.env.ADMIN_TELEGRAM_IDS;
  const previousTimezone = process.env.APP_TIMEZONE;
  process.env.ADMIN_TELEGRAM_IDS = '12345';
  process.env.APP_TIMEZONE = 'Asia/Irkutsk';

  const pool = {
    async execute(query) {
      if (query.includes('SELECT telegram_user_id, first_name, last_name')) {
        return [[{ telegram_user_id: '12345', first_name: 'Иван', last_name: 'Иванов' }]];
      }
      if (query.includes('JOIN students s ON s.app_user_id = au.id')) {
        return [[{
          app_user_id: '42',
          full_name: 'Иван Иванов',
          phone_number: '+7 900 000-00-00',
          email: 'ivan@example.com',
          course_name: '3 курс',
          group_name: '02371-ДБ',
        }]];
      }
      throw new Error(`Unexpected query: ${query}`);
    },
  };
  const database = { getPool: () => pool };
  const authService = new AuthService(database, {}, new ProfileService(database));

  try {
    const profile = await authService.getProfile('42');
    assert.equal(profile.role, 'STUDENT');
    assert.equal(profile.is_admin, true);
    assert.equal(profile.group_name, '02371-ДБ');
  } finally {
    if (previousAdminIds === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
    else process.env.ADMIN_TELEGRAM_IDS = previousAdminIds;
    if (previousTimezone === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previousTimezone;
  }
});

test('validates academic dates and maps ISO weekdays correctly', () => {
  assert.equal(isIsoDate('2026-11-30'), true);
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(isoWeekday('2026-11-30'), 1);
  assert.equal(addIsoDays('2026-11-30', 1), '2026-12-01');
});

test('uses the configured school timezone for the current calendar date', () => {
  const previous = process.env.APP_TIMEZONE;
  process.env.APP_TIMEZONE = 'Asia/Yekaterinburg';
  try {
    assert.equal(
      localSchoolDate(new Date('2025-12-31T20:00:00.000Z')),
      '2026-01-01',
    );
  } finally {
    if (previous === undefined) delete process.env.APP_TIMEZONE;
    else process.env.APP_TIMEZONE = previous;
  }
});

test('signs expiring sessions and rejects tampered or expired tokens', () => {
  process.env.AUTH_SESSION_SECRET = 'test-session-secret-with-more-than-32-characters';
  const now = 1_800_000_000;
  const token = createSessionToken('42', now);

  assert.equal(verifySessionToken(token, now), '42');
  assert.throws(() => verifySessionToken(`${token.slice(0, -1)}x`, now), /недействительна/);
  assert.throws(
    () => verifySessionToken(token, now + 7 * 24 * 60 * 60),
    /недействительна/,
  );
});

test('reports an explicit unavailable response when database settings are missing', () => {
  const keys = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];

  try {
    assert.throws(
      () => new DatabaseService().getPool(),
      /Регистрация пока недоступна/,
    );
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
