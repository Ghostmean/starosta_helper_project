<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import './App.css'

type Screen = 'welcome' | 'register' | 'teacher-register' | 'guest-group' | 'schedule' | 'admin'
type WeekPattern = 'EVERY' | 'TOP' | 'BOTTOM'
type ProfileRole = 'STUDENT' | 'TEACHER' | 'ADMIN'
type StudentMark = 'PRESENT' | 'LATE' | 'ABSENT'
type AbsenceReason = 'ILLNESS' | 'OTHER'
type GroupRole = 'STAROSTA' | 'DEPUTY'
type StudentSection = 'schedule' | 'profile' | 'attendance' | 'group' | 'register' | 'weekly-report'

type Lesson = {
  day_of_week: number
  starts_at: string
  ends_at: string
  week_pattern: WeekPattern
  subject: string
  instructor_name: string | null
  room: string | null
  course_name?: string
  group_name?: string
}

type AttendanceRegister = {
  date: string
  current_date: string
  semester_start: string
  week_type: 'TOP' | 'BOTTOM'
  course_name: string
  group_name: string
  lessons: Array<Lesson & {
    instance_id: string
    students: Array<GroupStudent & {
      student_mark: StudentMark | null
      marked_by_representative: boolean
    }>
  }>
}

type StudentAttendanceSummary = {
  current_date: string
  semester_start: string
  total_lessons: number
  attended_lessons: number
  missed_lessons: number
  attendance_percentage: number
}

type WeeklyAttendanceReport = {
  week_start: string
  week_end: string
  current_date: string
  semester_start: string
  course_name: string
  group_name: string
  lessons: Array<Lesson & {
    date: string
    instance_id: string
    present_count: number
    late_count: number
    absent_count: number
    unmarked_count: number
    total_students: number
  }>
}

type ScheduleGroup = {
  course_name: string
  group_name: string
}

type Schedule = {
  course_name: string
  group_name: string
  weekdays: Record<number, string>
  lessons: Lesson[]
}

type TeacherSchedule = {
  instructor_name: string
  weekdays: Record<number, string>
  lessons: Lesson[]
}

type StudentProfile = {
  role: ProfileRole
  is_admin?: boolean
  full_name: string
  phone: string | null
  email: string | null
  course_name: string
  group_name: string
  instructor_name?: string
}

type TodayAttendance = {
  date: string
  current_time: string
  week_type: 'TOP' | 'BOTTOM'
  lessons: Array<Lesson & {
    instance_id: string
    attendance_id: string | null
    student_mark: StudentMark | null
    absence_reason: AbsenceReason | null
    reviewed_mark: 'EXCUSED' | 'UNEXCUSED' | null
    marked_by_representative: boolean
  }>
}

type ReviewQueueItem = {
  attendance_id: string
  full_name: string
  course_name: string
  group_name: string
  lesson_date: string
  starts_at: string
  ends_at: string
  subject: string
  student_mark: StudentMark
  absence_reason: AbsenceReason | null
}

type GroupStudent = {
  student_id: string
  full_name: string
  roles: GroupRole[]
}

type GroupRoster = {
  course_name: string
  group_name: string
  students: GroupStudent[]
}

const weekLabels: Record<WeekPattern, string> = {
  EVERY: 'Каждую неделю',
  TOP: 'Верхняя неделя',
  BOTTOM: 'Нижняя неделя',
}

const dayLabels: Record<number, string> = {
  1: 'Пн',
  2: 'Вт',
  3: 'Ср',
  4: 'Чт',
  5: 'Пт',
  6: 'Сб',
  7: 'Вс',
}

const screen = ref<Screen>('welcome')
const schedule = ref<Schedule | null>(null)
const profile = ref<StudentProfile | null>(null)
const groups = ref<ScheduleGroup[]>([])
const selectedCourseName = ref('')
const selectedGroupKey = ref('')
const registrationStep = ref<1 | 2>(1)
const studentSection = ref<StudentSection>('schedule')
const menuOpen = ref(false)
const selectedDay = ref(currentDayOfWeek())
const fullName = ref('')
const phone = ref('')
const email = ref('')
const activationCode = ref('')
const instructors = ref<string[]>([])
const selectedInstructor = ref('')
const consentGiven = ref(false)
const loadingGroups = ref(false)
const loadingInstructors = ref(false)
const submitting = ref(false)
const scheduleLoading = ref(false)
const error = ref('')
const attendance = ref<TodayAttendance | null>(null)
const attendanceError = ref('')
const absenceReasons = ref<Record<string, AbsenceReason>>({})
const groupRoster = ref<GroupRoster | null>(null)
const rosterAccess = ref<'checking' | 'allowed' | 'denied' | 'error'>('checking')
const rosterLoading = ref(false)
const rosterError = ref('')
const attendanceRegister = ref<AttendanceRegister | null>(null)
const attendanceRegisterDate = ref('')
const attendanceRegisterLoading = ref(false)
const attendanceRegisterError = ref('')
const selectedRegisterLessonId = ref('')
const markingGroupStudent = ref('')
const attendanceSummary = ref<StudentAttendanceSummary | null>(null)
const attendanceSummaryLoading = ref(false)
const attendanceSummaryError = ref('')
const weeklyReport = ref<WeeklyAttendanceReport | null>(null)
const weeklyReportDate = ref('')
const weeklyReportLoading = ref(false)
const weeklyReportError = ref('')
const profileFullName = ref('')
const profileEmail = ref('')
const profileSaving = ref(false)
const profileError = ref('')
const profileMessage = ref('')
const reviewQueue = ref<ReviewQueueItem[]>([])
const adminGroups = ref<ScheduleGroup[]>([])
const selectedAdminGroupKey = ref('')
const adminStudents = ref<GroupStudent[]>([])
const teacherCode = ref('')
const adminMessage = ref('')
const semesterName = ref('')
const semesterStartsOn = ref('')
const semesterEndsOn = ref('')
const weekAnchorDate = ref('')
const firstWeekType = ref<'TOP' | 'BOTTOM'>('TOP')
const overrideDate = ref('')
const overrideWeekType = ref<'TOP' | 'BOTTOM'>('TOP')
const controller = new AbortController()

const selectedGroup = computed(
  () => groups.value.find((group) => groupKey(group) === selectedGroupKey.value) ?? null,
)

const selectedRegisterLesson = computed(
  () =>
    attendanceRegister.value?.lessons.find(
      (lesson) => lesson.instance_id === selectedRegisterLessonId.value,
    ) ?? null,
)

const attendanceChartStyle = computed(() => {
  const percentage = attendanceSummary.value?.attendance_percentage ?? 0
  return {
    background: `conic-gradient(var(--green-dark) ${percentage}%, var(--line) ${percentage}% 100%)`,
  }
})

function shiftIsoDate(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days, 12))
    .toISOString()
    .slice(0, 10)
}

const dateForPreviousWeek = computed(() =>
  weeklyReport.value ? shiftIsoDate(weeklyReport.value.week_start, -7) : '',
)
const dateForNextWeek = computed(() =>
  weeklyReport.value ? shiftIsoDate(weeklyReport.value.week_start, 7) : '',
)

const courses = computed(() =>
  [...new Set(groups.value.map((group) => group.course_name))].sort((a, b) =>
    a.localeCompare(b, 'ru'),
  ),
)

const registrationGroups = computed(() =>
  groups.value.filter((group) => group.course_name === selectedCourseName.value),
)

const selectedAdminGroup = computed(
  () => adminGroups.value.find((group) => groupKey(group) === selectedAdminGroupKey.value) ?? null,
)

const lessons = computed(
  () =>
    schedule.value?.lessons
      .filter((lesson) => lesson.day_of_week === selectedDay.value)
      .sort((left, right) => left.starts_at.localeCompare(right.starts_at)) ?? [],
)

const todayLessons = computed(
  () =>
    [...(attendance.value?.lessons ?? [])].sort((left, right) =>
      left.starts_at.localeCompare(right.starts_at),
    ),
)

const nextTodayLesson = computed(
  () =>
    todayLessons.value.find(
      (lesson) => lesson.ends_at > (attendance.value?.current_time ?? ''),
    ) ?? null,
)

function currentDayOfWeek(): number {
  const day = new Date().getDay()
  return day === 0 ? 7 : day
}

function formatSchoolDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)))
}

function attendanceStatusLabel(mark: StudentMark): string {
  switch (mark) {
    case 'PRESENT': return 'Был(а)'
    case 'LATE': return 'Опоздал(а)'
    case 'ABSENT': return 'Отсутствовал(а)'
  }
}

function reviewedStatusLabel(mark: 'EXCUSED' | 'UNEXCUSED'): string {
  return mark === 'EXCUSED' ? 'Причина подтверждена' : 'Причина не подтверждена'
}

function groupRoleLabel(role: GroupRole): string {
  return role === 'STAROSTA' ? 'Староста' : 'Заместитель'
}

function groupKey(group: ScheduleGroup): string {
  return `${group.course_name}\u0000${group.group_name}`
}

function lessonCountLabel(count: number): string {
  const lastTwoDigits = count % 100
  if (lastTwoDigits >= 11 && lastTwoDigits <= 14) return 'пар'
  const lastDigit = count % 10
  if (lastDigit === 1) return 'пара'
  if (lastDigit >= 2 && lastDigit <= 4) return 'пары'
  return 'пар'
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: string | { message?: string }
      detail?: string
    }
    if (typeof body.detail === 'string') return body.detail
    if (typeof body.message === 'string') return body.message
    if (body.message && typeof body.message.message === 'string') {
      return body.message.message
    }
  } catch {
    return fallback
  }
  return fallback
}

async function loadGroups(): Promise<void> {
  if (groups.value.length) return
  loadingGroups.value = true
  error.value = ''
  try {
    const response = await fetch('/api/schedule/groups', { signal: controller.signal })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить список групп.'))
    }
    groups.value = (await response.json()) as ScheduleGroup[]
    if (groups.value.length === 0) throw new Error('В расписании не найдены группы.')
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось загрузить группы.'
  } finally {
    loadingGroups.value = false
  }
}

async function showRegistration(): Promise<void> {
  screen.value = 'register'
  registrationStep.value = 1
  selectedCourseName.value = ''
  selectedGroupKey.value = ''
  await loadGroups()
}

function continueRegistration(): void {
  if (!selectedCourseName.value || !selectedGroup.value) {
    error.value = 'Сначала выберите курс и группу.'
    return
  }
  error.value = ''
  registrationStep.value = 2
}

async function showTeacherRegistration(): Promise<void> {
  screen.value = 'teacher-register'
  if (instructors.value.length) return
  loadingInstructors.value = true
  error.value = ''
  try {
    const response = await fetch('/api/schedule/instructors', { signal: controller.signal })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить список преподавателей.'))
    }
    instructors.value = (await response.json()) as string[]
    if (instructors.value.length === 0) throw new Error('В расписании не найдены преподаватели.')
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось загрузить преподавателей.'
  } finally {
    loadingInstructors.value = false
  }
}

async function showGuestGroups(): Promise<void> {
  screen.value = 'guest-group'
  await loadGroups()
}

function telegramInitData(): string {
  return window.Telegram?.WebApp?.initData ?? ''
}

async function login(): Promise<void> {
  error.value = ''
  submitting.value = true
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ initData: telegramInitData() }),
      signal: controller.signal,
    })
    if (!response.ok) {
      if (response.status === 404) {
        await showRegistration()
        error.value = 'Профиль не найден. Заполните анкету студента.'
        return
      }
      throw new Error(await responseError(response, 'Не удалось войти.'))
    }
    const result = (await response.json()) as { profile: StudentProfile }
    profile.value = result.profile
    await loadProfileHome()
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось войти.'
  } finally {
    submitting.value = false
  }
}

async function register(): Promise<void> {
  if (!selectedGroup.value || !consentGiven.value) return
  error.value = ''
  submitting.value = true
  try {
    const response = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        initData: telegramInitData(),
        full_name: fullName.value,
        phone: phone.value,
        email: email.value,
        personal_data_consent: consentGiven.value,
        course_name: selectedGroup.value.course_name,
        group_name: selectedGroup.value.group_name,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось завершить регистрацию.'))
    }
    const result = (await response.json()) as { profile: StudentProfile }
    profile.value = result.profile
    await loadProfileHome()
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось завершить регистрацию.'
  } finally {
    submitting.value = false
  }
}

async function registerTeacher(): Promise<void> {
  if (!consentGiven.value || !selectedInstructor.value) return
  error.value = ''
  submitting.value = true
  try {
    const response = await fetch('/api/auth/register/teacher', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        initData: telegramInitData(),
        activation_code: activationCode.value,
        full_name: fullName.value,
        instructor_name: selectedInstructor.value,
        personal_data_consent: consentGiven.value,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось завершить регистрацию преподавателя.'))
    }
    const result = (await response.json()) as { profile: StudentProfile }
    profile.value = result.profile
    await loadProfileHome()
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error
      ? reason.message
      : 'Не удалось завершить регистрацию преподавателя.'
  } finally {
    submitting.value = false
  }
}

async function loadProfileHome(): Promise<void> {
  if (profile.value?.role === 'ADMIN') {
    await loadAdminHome()
  } else if (profile.value?.role === 'TEACHER') {
    await loadTeacherSchedule()
  } else {
    await loadStudentSchedule()
  }
}

async function loadStudentSchedule(): Promise<void> {
  screen.value = 'schedule'
  studentSection.value = 'schedule'
  scheduleLoading.value = true
  error.value = ''
  try {
    const response = await fetch('/api/schedule', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить расписание.'))
    }
    schedule.value = (await response.json()) as Schedule
    screen.value = 'schedule'
    void loadTodayAttendance()
    void loadReviewQueue()
    void loadGroupRoster()
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось загрузить расписание.'
  } finally {
    scheduleLoading.value = false
  }
}

async function loadGroupRoster(): Promise<void> {
  if (profile.value?.role !== 'STUDENT') return
  rosterLoading.value = true
  rosterAccess.value = 'checking'
  groupRoster.value = null
  rosterError.value = ''
  try {
    const response = await fetch('/api/attendance/group-roster', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (response.status === 403) {
      rosterAccess.value = 'denied'
      groupRoster.value = null
      return
    }
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить состав группы.'))
    }
    groupRoster.value = (await response.json()) as GroupRoster
    rosterAccess.value = 'allowed'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    rosterAccess.value = 'error'
    rosterError.value = reason instanceof Error ? reason.message : 'Не удалось загрузить состав группы.'
  } finally {
    rosterLoading.value = false
  }
}

async function showGroupRoster(): Promise<void> {
  await loadGroupRoster()
  if (rosterAccess.value === 'allowed') studentSection.value = 'group'
}

async function loadAttendanceRegister(preserveCurrent = false): Promise<void> {
  if (profile.value?.role !== 'STUDENT') return
  attendanceRegisterLoading.value = true
  attendanceRegisterError.value = ''
  if (!preserveCurrent) attendanceRegister.value = null
  try {
    const query = attendanceRegisterDate.value
      ? `?${new URLSearchParams({ date: attendanceRegisterDate.value })}`
      : ''
    const response = await fetch(`/api/attendance/register${query}`, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить журнал посещаемости.'))
    }
    const result = (await response.json()) as AttendanceRegister
    attendanceRegister.value = result
    attendanceRegisterDate.value = result.date
    if (!result.lessons.some((lesson) => lesson.instance_id === selectedRegisterLessonId.value)) {
      selectedRegisterLessonId.value = result.lessons[0]?.instance_id ?? ''
    }
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    attendanceRegisterError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось загрузить журнал посещаемости.'
  } finally {
    attendanceRegisterLoading.value = false
  }
}

async function loadAttendanceSummary(): Promise<void> {
  attendanceSummaryLoading.value = true
  attendanceSummaryError.value = ''
  try {
    const response = await fetch('/api/attendance/summary', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить сводку посещаемости.'))
    }
    attendanceSummary.value = (await response.json()) as StudentAttendanceSummary
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    attendanceSummaryError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось загрузить сводку посещаемости.'
  } finally {
    attendanceSummaryLoading.value = false
  }
}

async function loadWeeklyReport(): Promise<void> {
  weeklyReportLoading.value = true
  weeklyReportError.value = ''
  try {
    const query = weeklyReportDate.value
      ? `?${new URLSearchParams({ date: weeklyReportDate.value })}`
      : ''
    const response = await fetch(`/api/attendance/weekly-report${query}`, {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить недельный отчёт.'))
    }
    const result = (await response.json()) as WeeklyAttendanceReport
    weeklyReport.value = result
    if (!weeklyReportDate.value) weeklyReportDate.value = result.current_date
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    weeklyReportError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось загрузить недельный отчёт.'
  } finally {
    weeklyReportLoading.value = false
  }
}

function moveReportWeek(offset: number): void {
  if (!weeklyReport.value) return
  const candidate = shiftIsoDate(weeklyReport.value.week_start, offset * 7)
  if (candidate < weeklyReport.value.semester_start || candidate > weeklyReport.value.current_date) return
  weeklyReportDate.value = candidate
  void loadWeeklyReport()
}

async function saveProfile(): Promise<void> {
  profileError.value = ''
  profileMessage.value = ''
  profileSaving.value = true
  try {
    const response = await fetch('/api/auth/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        full_name: profileFullName.value,
        email: profileEmail.value,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось сохранить профиль.'))
    }
    const result = (await response.json()) as { profile: StudentProfile }
    profile.value = result.profile
    profileFullName.value = result.profile.full_name
    profileEmail.value = result.profile.email ?? ''
    profileMessage.value = 'Профиль сохранён.'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    profileError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось сохранить профиль.'
  } finally {
    profileSaving.value = false
  }
}

async function selectStudentSection(section: StudentSection): Promise<void> {
  menuOpen.value = false
  if (section === 'group') {
    await showGroupRoster()
    return
  }
  studentSection.value = section
  if (section === 'profile' && profile.value) {
    profileFullName.value = profile.value.full_name
    profileEmail.value = profile.value.email ?? ''
    profileError.value = ''
    profileMessage.value = ''
  } else if (section === 'attendance') {
    await loadAttendanceSummary()
  } else if (section === 'register') {
    await loadAttendanceRegister()
  } else if (section === 'weekly-report') {
    await loadWeeklyReport()
  }
}

async function markGroupStudent(
  student: AttendanceRegister['lessons'][number]['students'][number],
  studentMark: StudentMark,
): Promise<void> {
  const lesson = selectedRegisterLesson.value
  const date = attendanceRegister.value?.date
  if (!lesson || !date) return

  const markingKey = `${lesson.instance_id}:${student.student_id}`
  markingGroupStudent.value = markingKey
  attendanceRegisterError.value = ''
  try {
    const response = await fetch('/api/attendance/register/mark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        date,
        instance_id: lesson.instance_id,
        student_id: student.student_id,
        student_mark: studentMark,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось сохранить отметку.'))
    }
    await loadAttendanceRegister(true)
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    attendanceRegisterError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось сохранить отметку.'
  } finally {
    markingGroupStudent.value = ''
  }
}

async function loadTeacherSchedule(): Promise<void> {
  scheduleLoading.value = true
  error.value = ''
  try {
    const response = await fetch('/api/schedule/teacher', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить расписание преподавателя.'))
    }
    const result = (await response.json()) as TeacherSchedule
    schedule.value = {
      course_name: 'Расписание преподавателя',
      group_name: result.instructor_name,
      weekdays: result.weekdays,
      lessons: result.lessons,
    }
    selectedDay.value = currentDayOfWeek()
      studentSection.value = 'schedule'
    screen.value = 'schedule'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось загрузить расписание преподавателя.'
    screen.value = 'schedule'
  } finally {
    scheduleLoading.value = false
  }
}

async function loadTodayAttendance(): Promise<void> {
  if (profile.value?.role !== 'STUDENT') return
  attendanceError.value = ''
  try {
    const response = await fetch('/api/attendance/today', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить посещаемость на сегодня.'))
    }
    attendance.value = (await response.json()) as TodayAttendance
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    attendanceError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось загрузить посещаемость на сегодня.'
  }
}

async function markAttendance(
  lesson: TodayAttendance['lessons'][number],
  studentMark: StudentMark,
): Promise<void> {
  const reason = studentMark === 'ABSENT' ? absenceReasons.value[lesson.instance_id] : null
  if (studentMark === 'ABSENT' && !reason) {
    attendanceError.value = 'Выберите причину отсутствия.'
    return
  }
  attendanceError.value = ''
  try {
    const response = await fetch('/api/attendance/mark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        instance_id: lesson.instance_id,
        student_mark: studentMark,
        absence_reason: reason,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось сохранить отметку.'))
    }
    await loadTodayAttendance()
  } catch (reasonValue: unknown) {
    if (reasonValue instanceof DOMException && reasonValue.name === 'AbortError') return
    attendanceError.value = reasonValue instanceof Error
      ? reasonValue.message
      : 'Не удалось сохранить отметку.'
  }
}

async function loadReviewQueue(): Promise<void> {
  if (profile.value?.role !== 'STUDENT') return
  try {
    const response = await fetch('/api/attendance/review-queue', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) return
    reviewQueue.value = (await response.json()) as ReviewQueueItem[]
  } catch (reason: unknown) {
    if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
      attendanceError.value = 'Не удалось загрузить отметки на проверку.'
    }
  }
}

async function reviewAttendance(item: ReviewQueueItem, reviewedMark: 'EXCUSED' | 'UNEXCUSED') {
  attendanceError.value = ''
  try {
    const response = await fetch(`/api/attendance/${item.attendance_id}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ reviewed_mark: reviewedMark }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось проверить отметку.'))
    }
    await loadReviewQueue()
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    attendanceError.value = reason instanceof Error
      ? reason.message
      : 'Не удалось проверить отметку.'
  }
}

async function loadAdminHome(): Promise<void> {
  screen.value = 'admin'
  adminMessage.value = ''
  try {
    const response = await fetch('/api/admin/groups', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить группы для управления.'))
    }
    adminGroups.value = (await response.json()) as ScheduleGroup[]
    if (!selectedAdminGroupKey.value && adminGroups.value.length) {
      selectedAdminGroupKey.value = groupKey(adminGroups.value[0])
    }
    await Promise.all([loadAdminStudents(), loadReviewQueueForAdmin()])
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось открыть панель администратора.'
  }
}

async function loadAdminStudents(): Promise<void> {
  if (!selectedAdminGroup.value) {
    adminStudents.value = []
    return
  }
  const query = new URLSearchParams({
    course: selectedAdminGroup.value.course_name,
    group: selectedAdminGroup.value.group_name,
  })
  const response = await fetch(`/api/admin/students?${query}`, {
    credentials: 'same-origin',
    signal: controller.signal,
  })
  if (!response.ok) {
    throw new Error(await responseError(response, 'Не удалось загрузить студентов группы.'))
  }
  adminStudents.value = (await response.json()) as GroupStudent[]
}

async function loadReviewQueueForAdmin(): Promise<void> {
  const response = await fetch('/api/attendance/review-queue', {
    credentials: 'same-origin',
    signal: controller.signal,
  })
  if (!response.ok) {
    throw new Error(await responseError(response, 'Не удалось загрузить отметки на проверку.'))
  }
  reviewQueue.value = (await response.json()) as ReviewQueueItem[]
}

async function assignGroupRole(student: GroupStudent, role: GroupRole, assigned: boolean) {
  if (!selectedAdminGroup.value) return
  adminMessage.value = ''
  try {
    const response = await fetch('/api/admin/group-role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        student_id: student.student_id,
        course_name: selectedAdminGroup.value.course_name,
        group_name: selectedAdminGroup.value.group_name,
        role,
        assigned,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось изменить роль студента.'))
    }
    await loadAdminStudents()
    adminMessage.value = 'Роль обновлена.'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    adminMessage.value = reason instanceof Error ? reason.message : 'Не удалось изменить роль.'
  }
}

async function createTeacherCode() {
  adminMessage.value = ''
  try {
    const response = await fetch('/api/admin/teacher-codes', {
      method: 'POST',
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось создать код преподавателя.'))
    }
    const result = (await response.json()) as { code: string }
    teacherCode.value = result.code
    adminMessage.value = 'Одноразовый код действует 24 часа. Скопируйте и передайте преподавателю.'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    adminMessage.value = reason instanceof Error ? reason.message : 'Не удалось создать код.'
  }
}

async function saveSemesterCalendar() {
  adminMessage.value = ''
  try {
    const response = await fetch('/api/admin/semester-calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        name: semesterName.value,
        starts_on: semesterStartsOn.value,
        ends_on: semesterEndsOn.value,
        week_anchor_date: weekAnchorDate.value,
        first_week_type: firstWeekType.value,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось сохранить учебный календарь.'))
    }
    const result = (await response.json()) as { dates_created: number }
    adminMessage.value = `Сохранён календарь на ${result.dates_created} дней.`
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    adminMessage.value = reason instanceof Error
      ? reason.message
      : 'Не удалось сохранить учебный календарь.'
  }
}

async function saveCalendarOverride() {
  adminMessage.value = ''
  try {
    const response = await fetch('/api/admin/calendar-date', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        date: overrideDate.value,
        week_type: overrideWeekType.value,
      }),
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось изменить тип недели.'))
    }
    adminMessage.value = 'Тип недели для даты изменён.'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    adminMessage.value = reason instanceof Error ? reason.message : 'Не удалось изменить дату.'
  }
}

async function loadGuestSchedule(): Promise<void> {
  if (!selectedGroup.value) return
  scheduleLoading.value = true
  error.value = ''
  const query = new URLSearchParams({
    course: selectedGroup.value.course_name,
    group: selectedGroup.value.group_name,
  })
  try {
    const response = await fetch(`/api/schedule?${query}`, { signal: controller.signal })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось загрузить расписание.'))
    }
    schedule.value = (await response.json()) as Schedule
    screen.value = 'schedule'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось загрузить расписание.'
  } finally {
    scheduleLoading.value = false
  }
}

async function retrySchedule(): Promise<void> {
  if (profile.value) {
    await loadProfileHome()
    return
  }
  await loadGuestSchedule()
}

async function restoreSession(): Promise<void> {
  try {
    const response = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) return
    const result = (await response.json()) as { profile: StudentProfile }
    profile.value = result.profile
    await loadProfileHome()
  } catch (reason: unknown) {
    if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
      error.value = 'Не удалось проверить сохранённый вход.'
    }
  }
}

async function logout(): Promise<void> {
  submitting.value = true
  error.value = ''
  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(await responseError(response, 'Не удалось выйти из аккаунта.'))
    }
    profile.value = null
    schedule.value = null
    attendance.value = null
    reviewQueue.value = []
    screen.value = 'welcome'
  } catch (reason: unknown) {
    if (reason instanceof DOMException && reason.name === 'AbortError') return
    error.value = reason instanceof Error ? reason.message : 'Не удалось выйти.'
  } finally {
    submitting.value = false
  }
}

function backToWelcome(): void {
  error.value = ''
  screen.value = 'welcome'
}

onMounted(() => {
  const webApp = window.Telegram?.WebApp
  webApp?.ready()
  webApp?.expand()
  void restoreSession()
})

onBeforeUnmount(() => controller.abort())
</script>

<template>
  <main class="app-shell">
    <header class="topbar">
      <div class="brand-mark" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <span class="brand-name">Староста</span>
      <span class="beta-badge">ТЕСТ</span>
      <button
        v-if="profile && screen === 'schedule'"
        class="menu-trigger"
        type="button"
        :aria-expanded="menuOpen"
        aria-label="Открыть меню"
        @click="menuOpen = true"
      >
        <span aria-hidden="true">☰</span>
      </button>
    </header>

    <section v-if="screen !== 'schedule'" class="welcome">
      <p class="eyebrow">УЧЁБА ПОД КОНТРОЛЕМ</p>
      <h1>Учёба —<br />по плану.</h1>
      <p class="welcome-copy">Расписание, посещаемость и роли группы.</p>
    </section>

    <section v-if="screen === 'welcome'" class="entry-panel" aria-label="Вход в приложение">
      <h2>Добро пожаловать</h2>
      <p class="entry-copy">Войдите в Mini App через Telegram.</p>
      <button class="primary-button" type="button" :disabled="submitting" @click="login">
        {{ submitting ? 'Проверяем…' : 'Войти через Telegram' }}
      </button>
      <button class="secondary-button" type="button" @click="showRegistration">
        Зарегистрироваться как студент
      </button>
      <button class="secondary-button" type="button" @click="showTeacherRegistration">
        Регистрация преподавателя
      </button>
      <button class="text-button" type="button" @click="showGuestGroups">
        Посмотреть без входа
      </button>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <p class="admin-note">Старосту назначает администратор приложения.</p>
    </section>

    <section v-else-if="screen === 'register'" class="entry-panel" aria-label="Регистрация студента">
      <button class="back-button" type="button" @click="backToWelcome">← Назад</button>
      <h2>Регистрация студента</h2>
      <div class="registration-progress" aria-label="Шаг регистрации">
        <span :class="{ active: registrationStep === 1, complete: registrationStep === 2 }">
          1 <span>Курс и группа</span>
        </span>
        <i :class="{ complete: registrationStep === 2 }" aria-hidden="true" />
        <span :class="{ active: registrationStep === 2 }">
          2 <span>Ваши данные</span>
        </span>
      </div>
      <p class="entry-copy">
        {{ registrationStep === 1 ? 'Сначала выберите курс и учебную группу.' : 'Укажите контакты для профиля студента.' }}
      </p>

      <form class="registration-form" @submit.prevent="registrationStep === 1 ? continueRegistration() : register()">
        <template v-if="registrationStep === 1">
        <label>
          Курс
          <select
            v-model="selectedCourseName"
            required
            :disabled="loadingGroups"
            @change="selectedGroupKey = ''"
          >
            <option value="" disabled>
              {{ loadingGroups ? 'Загружаем курсы…' : 'Сначала выберите курс' }}
            </option>
            <option v-for="course in courses" :key="course" :value="course">
              {{ course }}
            </option>
          </select>
        </label>
        <label>
          Группа
          <select
            v-model="selectedGroupKey"
            required
            :disabled="loadingGroups || !selectedCourseName"
          >
            <option value="" disabled>
              {{
                loadingGroups
                  ? 'Загружаем группы…'
                  : selectedCourseName
                    ? 'Выберите группу'
                    : 'Сначала выберите курс'
              }}
            </option>
            <option
              v-for="group in registrationGroups"
              :key="groupKey(group)"
              :value="groupKey(group)"
            >
              {{ group.group_name }}
            </option>
          </select>
        </label>
        <button
          class="primary-button"
          type="submit"
          :disabled="loadingGroups || !selectedGroupKey"
        >
          Продолжить
        </button>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        </template>
        <template v-else>
        <div class="selected-study-group">
          <span>{{ selectedCourseName }}</span>
          <strong>{{ selectedGroup?.group_name }}</strong>
          <button class="text-button" type="button" @click="registrationStep = 1">Изменить</button>
        </div>
        <label>
          ФИО
          <input
            v-model.trim="fullName"
            autocomplete="name"
            maxlength="200"
            placeholder="Иванов Иван Иванович"
            required
          />
        </label>
        <label>
          Номер телефона
          <input
            v-model.trim="phone"
            autocomplete="tel"
            inputmode="tel"
            maxlength="32"
            placeholder="+7 900 000-00-00"
            required
          />
        </label>
        <label>
          Электронная почта
          <input
            v-model.trim="email"
            autocomplete="email"
            type="email"
            maxlength="254"
            placeholder="name@example.com"
            required
          />
        </label>
        <label class="consent-label">
          <input v-model="consentGiven" type="checkbox" required />
          <span>Согласен(на) на сохранение указанных данных для работы приложения.</span>
        </label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <p class="admin-note">Назначить старостой может только администратор.</p>
        <button
          class="primary-button"
          type="submit"
          :disabled="submitting || loadingGroups || !selectedGroupKey || !consentGiven"
        >
          {{ submitting ? 'Регистрируем…' : 'Создать профиль' }}
        </button>
        </template>
      </form>
    </section>

    <section
      v-else-if="screen === 'teacher-register'"
      class="entry-panel"
      aria-label="Регистрация преподавателя"
    >
      <button class="back-button" type="button" @click="backToWelcome">← Назад</button>
      <h2>Регистрация преподавателя</h2>
      <p class="entry-copy">Попросите администратора выдать одноразовый код активации.</p>
      <form class="registration-form" @submit.prevent="registerTeacher">
        <label>
          Код активации
          <input v-model.trim="activationCode" autocomplete="one-time-code" required maxlength="128" />
        </label>
        <label>
          ФИО
          <input
            v-model.trim="fullName"
            autocomplete="name"
            maxlength="200"
            placeholder="Иванов Иван Иванович"
            required
          />
        </label>
        <label>
          Имя в расписании
          <select v-model="selectedInstructor" required :disabled="loadingInstructors">
            <option value="" disabled>
              {{ loadingInstructors ? 'Загружаем преподавателей…' : 'Выберите себя в расписании' }}
            </option>
            <option v-for="instructor in instructors" :key="instructor" :value="instructor">
              {{ instructor }}
            </option>
          </select>
        </label>
        <label class="consent-label">
          <input v-model="consentGiven" type="checkbox" required />
          <span>Согласен(на) на сохранение указанных данных для работы приложения.</span>
        </label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <button
          class="primary-button"
          type="submit"
          :disabled="submitting || loadingInstructors || !selectedInstructor || !consentGiven"
        >
          {{ submitting ? 'Активируем…' : 'Активировать профиль' }}
        </button>
      </form>
    </section>

    <section v-else-if="screen === 'guest-group'" class="entry-panel" aria-label="Выбор группы">
      <button class="back-button" type="button" @click="backToWelcome">← Назад</button>
      <h2>Просмотр расписания</h2>
      <p class="entry-copy">Выберите группу — вход для просмотра не нужен.</p>
      <label class="registration-form">
        Учебная группа
        <select v-model="selectedGroupKey" :disabled="loadingGroups">
          <option value="" disabled>
            {{ loadingGroups ? 'Загружаем группы…' : 'Выберите группу' }}
          </option>
          <option
            v-for="group in groups"
            :key="groupKey(group)"
            :value="groupKey(group)"
          >
            {{ group.course_name }} · {{ group.group_name }}
          </option>
        </select>
      </label>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <button
        class="primary-button"
        type="button"
        :disabled="scheduleLoading || !selectedGroupKey"
        @click="loadGuestSchedule"
      >
        {{ scheduleLoading ? 'Загружаем…' : 'Показать расписание' }}
      </button>
    </section>

    <section v-else-if="screen === 'admin'" class="entry-panel admin-panel" aria-label="Панель администратора">
      <h2>Администрирование</h2>
      <p class="entry-copy">Высший уровень доступа. Назначайте роли, активируйте преподавателей и настройте календарь.</p>
      <div class="admin-mode-bar">
        <span class="mode-badge">Режим администратора</span>
        <button
          v-if="profile?.role === 'STUDENT'"
          class="mode-switch-button"
          type="button"
          @click="loadStudentSchedule"
        >
          К расписанию студента
        </button>
        <button
          v-else-if="profile?.role === 'ADMIN'"
          class="mode-switch-button"
          type="button"
          @click="showRegistration"
        >
          Создать профиль студента
        </button>
      </div>

      <section class="admin-section">
        <h3>Роли студентов</h3>
        <label>
          Учебная группа
          <select v-model="selectedAdminGroupKey" @change="loadAdminStudents">
            <option v-for="group in adminGroups" :key="groupKey(group)" :value="groupKey(group)">
              {{ group.course_name }} · {{ group.group_name }}
            </option>
          </select>
        </label>
        <article v-for="student in adminStudents" :key="student.student_id" class="admin-list-item">
          <span>{{ student.full_name }} <small>{{ student.roles.length ? student.roles.join(', ') : 'Студент' }}</small></span>
          <div class="admin-actions">
            <button type="button" class="small-button" @click="assignGroupRole(student, 'STAROSTA', !student.roles.includes('STAROSTA'))">
              {{ student.roles.includes('STAROSTA') ? 'Снять старосту' : 'Назначить старостой' }}
            </button>
            <button type="button" class="small-button" @click="assignGroupRole(student, 'DEPUTY', !student.roles.includes('DEPUTY'))">
              {{ student.roles.includes('DEPUTY') ? 'Снять зам.' : 'Назначить зам.' }}
            </button>
          </div>
        </article>
        <p v-if="adminStudents.length === 0" class="entry-copy">В группе пока нет зарегистрированных студентов.</p>
      </section>

      <details class="admin-section admin-disclosure">
        <summary>
          <span>Доступ преподавателям</span>
          <span class="disclosure-hint">одноразовый код</span>
        </summary>
        <div class="disclosure-content">
          <p class="entry-copy">Код действует 24 часа и используется один раз.</p>
          <button class="secondary-button" type="button" @click="createTeacherCode">
            Создать код активации
          </button>
          <p v-if="teacherCode" class="activation-code">{{ teacherCode }}</p>
        </div>
      </details>

      <details class="admin-section admin-disclosure" open>
        <summary>
          <span>Календарь семестра</span>
          <span class="disclosure-hint">нужен для посещаемости</span>
        </summary>
        <div class="disclosure-content">
          <p class="entry-copy">Укажите даты семестра и понедельник первой недели. Исключения можно настроить отдельно.</p>
          <form class="registration-form" @submit.prevent="saveSemesterCalendar">
            <label>Название семестра<input v-model.trim="semesterName" required maxlength="50" /></label>
            <label>Начало семестра<input v-model="semesterStartsOn" type="date" required /></label>
            <label>Конец семестра<input v-model="semesterEndsOn" type="date" required /></label>
            <label>Понедельник первой недели<input v-model="weekAnchorDate" type="date" required /></label>
            <label>
              Тип первой недели
              <select v-model="firstWeekType">
                <option value="TOP">Верхняя</option>
                <option value="BOTTOM">Нижняя</option>
              </select>
            </label>
            <button class="primary-button" type="submit">Сохранить календарь</button>
          </form>
          <form class="registration-form calendar-override" @submit.prevent="saveCalendarOverride">
            <label>Изменить тип недели для даты<input v-model="overrideDate" type="date" required /></label>
            <label>
              Тип недели
              <select v-model="overrideWeekType">
                <option value="TOP">Верхняя</option>
                <option value="BOTTOM">Нижняя</option>
              </select>
            </label>
            <button class="small-button" type="submit">Изменить дату</button>
          </form>
        </div>
      </details>

      <details v-if="reviewQueue.length" class="admin-section admin-disclosure" open>
        <summary>
          <span>Отсутствия на проверку</span>
          <span class="disclosure-count">{{ reviewQueue.length }}</span>
        </summary>
        <article v-for="item in reviewQueue" :key="item.attendance_id" class="admin-list-item">
          <span>{{ item.lesson_date }} · {{ item.group_name }} · {{ item.full_name }} · {{ item.subject }}</span>
          <div class="admin-actions">
            <button class="small-button" type="button" @click="reviewAttendance(item, 'EXCUSED')">Уважительная</button>
            <button class="small-button" type="button" @click="reviewAttendance(item, 'UNEXCUSED')">Неуважительная</button>
          </div>
        </article>
      </details>
      <p v-if="adminMessage" class="entry-copy" role="status">{{ adminMessage }}</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <button class="text-button" type="button" :disabled="submitting" @click="logout">Выйти из аккаунта</button>
    </section>

    <section v-else class="schedule-panel" aria-label="Расписание группы">
      <template v-if="schedule">
      <div v-if="profile" class="profile-mode-bar">
        <div>
          <span class="mode-badge">
            {{ profile.role === 'STUDENT' ? 'Студенческий режим' : 'Расписание преподавателя' }}
          </span>
          <span class="mode-user">{{ profile.full_name }}</span>
        </div>
        <button
          v-if="profile.is_admin"
          class="mode-switch-button"
          type="button"
          @click="loadAdminHome"
        >
          Администрирование
        </button>
      </div>
      <div class="group-heading">
        <div>
          <p class="eyebrow muted">{{ schedule?.course_name }}</p>
          <h2>{{ schedule?.group_name }}</h2>
        </div>
        <span class="calendar-icon" aria-hidden="true">▦</span>
      </div>

      <div v-if="rosterAccess === 'error'" class="roster-error" role="alert">
        <span>{{ rosterError }}</span>
        <button type="button" class="text-button" :disabled="rosterLoading" @click="loadGroupRoster">
          {{ rosterLoading ? 'Загружаем…' : 'Повторить' }}
        </button>
      </div>

      <section
        v-if="profile?.role === 'STUDENT' && studentSection === 'group' && groupRoster"
        class="group-roster"
        aria-labelledby="roster-heading"
      >
        <div class="roster-heading">
          <div>
            <p class="eyebrow muted">СОСТАВ ГРУППЫ</p>
            <h3 id="roster-heading">{{ groupRoster.group_name }}</h3>
          </div>
          <span class="roster-count">{{ groupRoster.students.length }}</span>
        </div>
        <p class="roster-note">Контактные данные участников здесь не отображаются.</p>
        <article
          v-for="student in groupRoster.students"
          :key="student.student_id"
          class="roster-student"
        >
          <span class="roster-avatar" aria-hidden="true">
            {{ student.full_name.slice(0, 1).toLocaleUpperCase('ru-RU') }}
          </span>
          <div class="roster-student-info">
            <strong>{{ student.full_name }}</strong>
            <div class="roster-roles">
              <span v-if="student.roles.length === 0" class="roster-role">Студент</span>
              <span
                v-for="role in student.roles"
                :key="role"
                :class="['roster-role', `roster-role-${role.toLowerCase()}`]"
              >
                {{ groupRoleLabel(role) }}
              </span>
            </div>
          </div>
        </article>
        <p v-if="groupRoster.students.length === 0" class="today-empty">
          В группе пока нет зарегистрированных студентов.
        </p>
      </section>

      <section
        v-else-if="profile?.role === 'STUDENT' && studentSection === 'profile'"
        class="profile-page"
        aria-labelledby="student-profile-heading"
      >
        <div class="section-heading">
          <div>
            <p class="eyebrow muted">ЛИЧНЫЕ ДАННЫЕ</p>
            <h3 id="student-profile-heading">Профиль</h3>
          </div>
          <span class="profile-avatar" aria-hidden="true">
            {{ profileFullName.slice(0, 1).toLocaleUpperCase('ru-RU') }}
          </span>
        </div>
        <form class="registration-form profile-form" @submit.prevent="saveProfile">
          <label>
            ФИО
            <input v-model.trim="profileFullName" autocomplete="name" maxlength="200" required />
          </label>
          <label>
            Email
            <input v-model.trim="profileEmail" type="email" autocomplete="email" maxlength="254" required />
          </label>
          <div class="profile-readonly">
            <span>Учебная группа</span>
            <strong>{{ profile.course_name }} · {{ profile.group_name }}</strong>
          </div>
          <p v-if="profileError" class="form-error" role="alert">{{ profileError }}</p>
          <p v-if="profileMessage" class="profile-success" role="status">{{ profileMessage }}</p>
          <button class="primary-button" type="submit" :disabled="profileSaving">
            {{ profileSaving ? 'Сохраняем…' : 'Сохранить профиль' }}
          </button>
        </form>
      </section>

      <section
        v-else-if="profile?.role === 'STUDENT' && studentSection === 'attendance'"
        class="attendance-summary"
        aria-labelledby="attendance-summary-heading"
      >
        <div class="section-heading">
          <div>
            <p class="eyebrow muted">ТЕКУЩИЙ СЕМЕСТР</p>
            <h3 id="attendance-summary-heading">Посещаемость</h3>
          </div>
        </div>
        <p v-if="attendanceSummaryError" class="form-error" role="alert">{{ attendanceSummaryError }}</p>
        <p v-if="attendanceSummaryLoading" class="today-loading">Считаем посещаемость…</p>
        <template v-if="attendanceSummary">
          <div class="attendance-chart-wrap">
            <div
              class="attendance-chart"
              :style="attendanceChartStyle"
              role="img"
              :aria-label="`Посещаемость ${attendanceSummary.attendance_percentage} процентов`"
            >
              <div class="attendance-chart-center">
                <strong>{{ attendanceSummary.attendance_percentage }}%</strong>
                <span>посещаемость</span>
              </div>
            </div>
          </div>
          <div class="attendance-summary-stats">
            <div>
              <span class="summary-dot attended" />
              <span>Посещено</span>
              <strong>{{ attendanceSummary.attended_lessons }}</strong>
            </div>
            <div>
              <span class="summary-dot missed" />
              <span>Пропущено</span>
              <strong>{{ attendanceSummary.missed_lessons }}</strong>
            </div>
          </div>
          <p class="roster-note">
            Учтено {{ attendanceSummary.total_lessons }} пар с {{ formatSchoolDate(attendanceSummary.semester_start) }}.
            Пары без отметки считаются пропущенными; опоздание считается посещением.
          </p>
          <p v-if="attendanceSummary.total_lessons === 0" class="today-empty">
            За этот семестр пока нет занятий по расписанию.
          </p>
        </template>
      </section>

      <section
        v-else-if="profile?.role === 'STUDENT' && studentSection === 'register'"
        class="attendance-register"
        aria-labelledby="attendance-register-heading"
      >
        <div class="register-heading">
          <div>
            <p class="eyebrow muted">ПЕРЕКЛИЧКА ГРУППЫ</p>
            <h3 id="attendance-register-heading">Посещаемость</h3>
          </div>
          <span v-if="attendanceRegister" class="week-tag">
            {{ attendanceRegister.week_type === 'TOP' ? 'Верхняя неделя' : 'Нижняя неделя' }}
          </span>
        </div>
        <form class="register-date-form" @submit.prevent="loadAttendanceRegister()">
          <label>
            Дата занятия
            <input
              v-model="attendanceRegisterDate"
              type="date"
              :min="attendanceRegister?.semester_start"
              :max="attendanceRegister?.current_date"
              required
            />
          </label>
          <button class="small-button" type="submit" :disabled="attendanceRegisterLoading">
            {{ attendanceRegisterLoading ? 'Загружаем…' : 'Показать' }}
          </button>
        </form>
        <p v-if="attendanceRegisterError" class="form-error" role="alert">
          {{ attendanceRegisterError }}
        </p>
        <p v-if="!attendanceRegister && attendanceRegisterLoading" class="today-loading">
          Загружаем журнал…
        </p>
        <template v-if="attendanceRegister">
          <p class="today-date">
            {{ formatSchoolDate(attendanceRegister.date) }} · {{ attendanceRegister.group_name }}
          </p>
          <p v-if="attendanceRegisterLoading" class="today-loading">Обновляем отметки…</p>
          <p v-if="attendanceRegister.lessons.length === 0" class="today-empty">
            На выбранную дату занятий по расписанию нет.
          </p>
          <template v-else>
            <nav class="register-lesson-picker" aria-label="Выбрать пару">
              <button
                v-for="lesson in attendanceRegister.lessons"
                :key="lesson.instance_id"
                type="button"
                :class="{ selected: selectedRegisterLessonId === lesson.instance_id }"
                :aria-pressed="selectedRegisterLessonId === lesson.instance_id"
                @click="selectedRegisterLessonId = lesson.instance_id"
              >
                {{ lesson.starts_at.slice(0, 5) }} · {{ lesson.subject }}
              </button>
            </nav>
            <div v-if="selectedRegisterLesson" class="register-lesson-heading">
              <strong>{{ selectedRegisterLesson.subject }}</strong>
              <span>
                {{ selectedRegisterLesson.starts_at.slice(0, 5) }}–{{ selectedRegisterLesson.ends_at.slice(0, 5) }}
                <template v-if="selectedRegisterLesson.room"> · {{ selectedRegisterLesson.room }}</template>
              </span>
            </div>
            <p v-if="selectedRegisterLesson?.students.length === 0" class="today-empty">
              На эту дату в группе нет зарегистрированных студентов.
            </p>
            <article
              v-for="student in selectedRegisterLesson?.students ?? []"
              :key="student.student_id"
              class="register-student"
            >
              <div class="register-student-heading">
                <span class="roster-avatar" aria-hidden="true">
                  {{ student.full_name.slice(0, 1).toLocaleUpperCase('ru-RU') }}
                </span>
                <strong>{{ student.full_name }}</strong>
                <span
                  v-if="student.student_mark"
                  class="attendance-status"
                  :class="`status-${student.student_mark.toLowerCase()}`"
                >
                  {{ attendanceStatusLabel(student.student_mark) }}
                </span>
                <span v-else class="register-unmarked">Не отмечен(а)</span>
              </div>
              <div class="register-mark-actions">
                <button
                  v-for="mark in (['PRESENT', 'LATE', 'ABSENT'] as StudentMark[])"
                  :key="mark"
                  type="button"
                  class="small-button"
                  :class="{ 'register-mark-selected': student.student_mark === mark }"
                  :aria-pressed="student.student_mark === mark"
                  :disabled="Boolean(markingGroupStudent)"
                  @click="markGroupStudent(student, mark)"
                >
                  {{ attendanceStatusLabel(mark) }}
                </button>
              </div>
            </article>
          </template>
        </template>
      </section>

      <section
        v-else-if="profile?.role === 'STUDENT' && studentSection === 'weekly-report'"
        class="weekly-report"
        aria-labelledby="weekly-report-heading"
      >
        <div class="section-heading">
          <div>
            <p class="eyebrow muted">ОТЧЁТ СТАРОСТЫ</p>
            <h3 id="weekly-report-heading">Недельная посещаемость</h3>
          </div>
        </div>
        <form class="register-date-form" @submit.prevent="loadWeeklyReport">
          <label>
            Выберите дату недели
            <input
              v-model="weeklyReportDate"
              type="date"
              :min="weeklyReport?.semester_start"
              :max="weeklyReport?.current_date"
              required
            />
          </label>
          <button class="small-button" type="submit" :disabled="weeklyReportLoading">
            Показать
          </button>
        </form>
        <p v-if="weeklyReportError" class="form-error" role="alert">{{ weeklyReportError }}</p>
        <p v-if="weeklyReportLoading" class="today-loading">Загружаем отчёт…</p>
        <template v-if="weeklyReport">
          <div class="report-week-nav">
            <button
              class="small-button"
              type="button"
              aria-label="Предыдущая неделя"
              :disabled="dateForPreviousWeek < weeklyReport.semester_start || weeklyReportLoading"
              @click="moveReportWeek(-1)"
            >
              ←
            </button>
            <strong>{{ formatSchoolDate(weeklyReport.week_start) }} — {{ formatSchoolDate(weeklyReport.week_end) }}</strong>
            <button
              class="small-button"
              type="button"
              aria-label="Следующая неделя"
              :disabled="dateForNextWeek > weeklyReport.current_date || weeklyReportLoading"
              @click="moveReportWeek(1)"
            >
              →
            </button>
          </div>
          <article
            v-for="lesson in weeklyReport.lessons"
            :key="lesson.instance_id"
            class="weekly-report-lesson"
          >
            <div class="report-lesson-title">
              <div>
                <strong>{{ lesson.subject }}</strong>
                <span>{{ formatSchoolDate(lesson.date) }} · {{ lesson.starts_at.slice(0, 5) }}–{{ lesson.ends_at.slice(0, 5) }}</span>
              </div>
              <span class="report-total">{{ lesson.total_students }} чел.</span>
            </div>
            <div class="report-counts">
              <span><i class="report-present" />Были <strong>{{ lesson.present_count }}</strong></span>
              <span><i class="report-late" />Опоздали <strong>{{ lesson.late_count }}</strong></span>
              <span><i class="report-absent" />Не были <strong>{{ lesson.absent_count }}</strong></span>
              <span><i class="report-unmarked" />Без отметки <strong>{{ lesson.unmarked_count }}</strong></span>
            </div>
          </article>
          <p v-if="weeklyReport.lessons.length === 0" class="today-empty">
            На этой неделе занятий по расписанию нет.
          </p>
        </template>
      </section>

      <template v-else>
      <section v-if="profile?.role === 'STUDENT'" class="today-section" aria-labelledby="today-heading">
        <div class="today-heading">
          <div>
            <p class="eyebrow muted">ВАШ ДЕНЬ</p>
            <h3 id="today-heading">Сегодня</h3>
          </div>
          <span v-if="attendance" class="week-tag">
            {{ attendance.week_type === 'TOP' ? 'Верхняя неделя' : 'Нижняя неделя' }}
          </span>
        </div>
        <p v-if="attendance" class="today-date">{{ formatSchoolDate(attendance.date) }}</p>
        <p v-if="attendanceError" class="form-error" role="alert">{{ attendanceError }}</p>
        <p v-if="!attendance && !attendanceError" class="today-loading">Загружаем занятия на сегодня…</p>
        <div v-if="attendance && nextTodayLesson" class="next-lesson-card">
          <div class="next-lesson-time">
            <strong>{{ nextTodayLesson.starts_at.slice(0, 5) }}</strong>
            <span>до {{ nextTodayLesson.ends_at.slice(0, 5) }}</span>
          </div>
          <div>
            <span class="next-lesson-label">
              {{
                nextTodayLesson.starts_at <= attendance.current_time
                  ? 'Сейчас идёт'
                  : 'Следующая пара'
              }}
            </span>
            <strong class="next-lesson-subject">{{ nextTodayLesson.subject }}</strong>
            <span v-if="nextTodayLesson.room" class="next-lesson-room">{{ nextTodayLesson.room }}</span>
          </div>
        </div>
        <p v-else-if="attendance && attendance.lessons.length === 0" class="today-empty">
          На сегодня занятий по расписанию нет.
        </p>
        <p v-else-if="attendance" class="today-empty">На сегодня все пары завершены.</p>

        <div v-if="attendance && todayLessons.length" class="today-attendance-list">
          <p class="today-actions-label">Отметки посещаемости</p>
          <article
            v-for="lesson in todayLessons"
            :key="lesson.instance_id"
            class="attendance-card"
          >
            <div class="attendance-card-heading">
              <div>
                <strong>{{ lesson.starts_at.slice(0, 5) }} · {{ lesson.subject }}</strong>
                <p v-if="lesson.instructor_name">{{ lesson.instructor_name }}</p>
              </div>
              <span
                v-if="lesson.student_mark"
                class="attendance-status"
                :class="`status-${lesson.student_mark.toLowerCase()}`"
              >
                {{ attendanceStatusLabel(lesson.student_mark) }}
              </span>
            </div>
            <p v-if="lesson.reviewed_mark" class="reviewed-status">
              {{ reviewedStatusLabel(lesson.reviewed_mark) }}
            </p>
            <p v-else-if="lesson.marked_by_representative" class="reviewed-status">
              Отметку внёс староста или заместитель.
            </p>
            <template v-else>
              <label class="absence-reason-label">
                Причина отсутствия (если отсутствуете)
                <select v-model="absenceReasons[lesson.instance_id]">
                  <option value="" disabled>Выберите причину</option>
                  <option value="ILLNESS">Болезнь</option>
                  <option value="OTHER">Другая причина</option>
                </select>
              </label>
              <div class="admin-actions attendance-actions">
                <button type="button" class="small-button" @click="markAttendance(lesson, 'PRESENT')">Был(а)</button>
                <button type="button" class="small-button" @click="markAttendance(lesson, 'LATE')">Опоздал(а)</button>
                <button type="button" class="small-button" @click="markAttendance(lesson, 'ABSENT')">Отсутствовал(а)</button>
              </div>
            </template>
          </article>
        </div>

        <details v-if="reviewQueue.length" class="review-queue-disclosure">
          <summary>Отметки группы на проверку <span>{{ reviewQueue.length }}</span></summary>
          <article v-for="item in reviewQueue" :key="item.attendance_id" class="admin-list-item">
            <span>{{ item.full_name }} · {{ item.subject }} · {{ item.absence_reason === 'ILLNESS' ? 'болезнь' : 'другая причина' }}</span>
            <div class="admin-actions">
              <button class="small-button" type="button" @click="reviewAttendance(item, 'EXCUSED')">Уважительная</button>
              <button class="small-button" type="button" @click="reviewAttendance(item, 'UNEXCUSED')">Неуважительная</button>
            </div>
          </article>
        </details>
      </section>

      <div class="weekly-schedule-heading">
        <div>
          <p class="eyebrow muted">ПЛАН НА НЕДЕЛЮ</p>
          <h3>Расписание</h3>
        </div>
      </div>
      <nav class="day-picker" aria-label="Выбрать день недели">
        <button
          v-for="(name, day) in schedule?.weekdays"
          :key="day"
          :class="['day-button', { selected: selectedDay === Number(day) }]"
          type="button"
          :aria-pressed="selectedDay === Number(day)"
          :aria-label="name"
          @click="selectedDay = Number(day)"
        >
          {{ dayLabels[Number(day)] }}
        </button>
      </nav>

      <div class="lesson-list">
        <div class="day-title">
          <h3>{{ schedule?.weekdays[selectedDay] }}</h3>
          <span>{{ lessons.length }} {{ lessonCountLabel(lessons.length) }}</span>
        </div>

        <article
          v-for="(lesson, index) in lessons"
          :key="`${lesson.starts_at}-${index}`"
          class="lesson-card"
        >
          <div class="lesson-time" :aria-label="`Время: ${lesson.starts_at.slice(0, 5)}–${lesson.ends_at.slice(0, 5)}`">
            <time :datetime="lesson.starts_at">{{ lesson.starts_at.slice(0, 5) }}</time>
            <span class="lesson-time-separator" aria-hidden="true">–</span>
            <time :datetime="lesson.ends_at">{{ lesson.ends_at.slice(0, 5) }}</time>
          </div>
          <div class="lesson-details">
            <span :class="`week-tag week-${lesson.week_pattern.toLowerCase()}`">
              {{ weekLabels[lesson.week_pattern] }}
            </span>
            <p v-if="lesson.group_name" class="lesson-meta">
              {{ lesson.course_name }} · {{ lesson.group_name }}
            </p>
            <h4>{{ lesson.subject }}</h4>
            <p v-if="lesson.instructor_name" class="lesson-meta">
              {{ lesson.instructor_name }}
            </p>
            <p v-if="lesson.room" class="room-tag">⌖ {{ lesson.room }}</p>
          </div>
        </article>

        <div v-if="lessons.length === 0" class="empty-state">
          <span aria-hidden="true">✳</span>
          <p>В этот день пар нет.<br />Можно выдохнуть.</p>
        </div>
      </div>
      </template>
      <p v-if="error" class="form-error schedule-error" role="alert">{{ error }}</p>
      <div class="schedule-actions">
        <button v-if="profile" class="text-button" type="button" :disabled="submitting" @click="logout">
          Выйти из аккаунта
        </button>
        <button v-else class="text-button" type="button" @click="showGuestGroups">
          Выбрать другую группу
        </button>
        <button class="back-button" type="button" @click="backToWelcome">На главную</button>
      </div>
      </template>
      <div v-else class="error-state" role="alert">
        <h2>Расписание временно недоступно</h2>
        <p>{{ error || 'Не удалось загрузить расписание.' }}</p>
        <button class="retry-button" type="button" :disabled="scheduleLoading" @click="retrySchedule">
          {{ scheduleLoading ? 'Загружаем…' : 'Попробовать ещё раз' }}
        </button>
        <button
          v-if="profile"
          class="text-button"
          type="button"
          :disabled="submitting"
          @click="logout"
        >
          Выйти из аккаунта
        </button>
        <button v-else class="text-button" type="button" @click="showGuestGroups">
          Выбрать другую группу
        </button>
      </div>
    </section>

    <div
      v-if="menuOpen && profile && screen === 'schedule'"
      class="menu-overlay"
      @click.self="menuOpen = false"
    >
      <section
        class="menu-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="menu-sheet-heading"
      >
        <div class="menu-sheet-handle" aria-hidden="true" />
        <div class="menu-sheet-heading">
          <div>
            <p class="eyebrow muted">{{ profile.full_name }}</p>
            <h2 id="menu-sheet-heading">Меню</h2>
          </div>
          <button
            class="menu-close"
            type="button"
            aria-label="Закрыть меню"
            @click="menuOpen = false"
          >
            ×
          </button>
        </div>
        <nav v-if="profile.role === 'STUDENT'" class="menu-items" aria-label="Разделы приложения">
          <button
            type="button"
            :class="{ active: studentSection === 'schedule' }"
            @click="selectStudentSection('schedule')"
          >
            <span class="menu-item-icon" aria-hidden="true">▦</span>
            <span>Расписание</span>
          </button>
          <button
            type="button"
            :class="{ active: studentSection === 'profile' }"
            @click="selectStudentSection('profile')"
          >
            <span class="menu-item-icon" aria-hidden="true">○</span>
            <span>Профиль</span>
          </button>
          <button
            type="button"
            :class="{ active: studentSection === 'attendance' }"
            @click="selectStudentSection('attendance')"
          >
            <span class="menu-item-icon" aria-hidden="true">◔</span>
            <span>Посещаемость</span>
          </button>
          <template v-if="rosterAccess === 'allowed'">
            <button
              type="button"
              :class="{ active: studentSection === 'group' }"
              @click="selectStudentSection('group')"
            >
              <span class="menu-item-icon" aria-hidden="true">♧</span>
              <span>Список группы</span>
            </button>
            <button
              type="button"
              :class="{ active: studentSection === 'register' }"
              @click="selectStudentSection('register')"
            >
              <span class="menu-item-icon" aria-hidden="true">☑</span>
              <span>Список посещаемости</span>
            </button>
            <button
              type="button"
              :class="{ active: studentSection === 'weekly-report' }"
              @click="selectStudentSection('weekly-report')"
            >
              <span class="menu-item-icon" aria-hidden="true">▤</span>
              <span>Недельный отчёт</span>
            </button>
          </template>
        </nav>
        <nav v-else class="menu-items" aria-label="Разделы преподавателя">
          <button
            type="button"
            :class="{ active: studentSection === 'schedule' }"
            @click="selectStudentSection('schedule')"
          >
            <span class="menu-item-icon" aria-hidden="true">▦</span>
            <span>Моё расписание</span>
          </button>
        </nav>
        <div class="menu-footer">
          <button
            v-if="profile.is_admin && profile.role === 'STUDENT'"
            class="menu-secondary-action"
            type="button"
            @click="menuOpen = false; loadAdminHome()"
          >
            Администрирование
          </button>
          <button class="menu-logout" type="button" :disabled="submitting" @click="logout">
            Выйти из аккаунта
          </button>
        </div>
      </section>
    </div>

    <footer class="app-footer">
      <span class="footer-dot" />
      Версия для учебной группы
    </footer>
  </main>
</template>
