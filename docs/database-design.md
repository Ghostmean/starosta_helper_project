# Проектирование базы данных

База данных спроектирована для сервиса составления и просмотра расписания вуза. Основной пользователь — диспетчер: он формирует расписание на неделю, выбирая учебную группу, преподавателя, аудиторию, предмет и время. Студенты и преподаватели просматривают опубликованные занятия. MySQL 8.0.16+ или MariaDB 10.4+; InnoDB.

Конкретная пара хранится в `lesson_instances`, а её привязка к одной или нескольким группам — в `lesson_instance_groups`. Справочники `instructors` и `classrooms` дают парам нормализованные ссылки на преподавателя и аудиторию; строковые поля в занятии сохраняются как снимок названий. `schedule_weeks` представляет неделю и позволяет сериализовать изменения расписания одной недели.

В текущей версии приложения расписание пока читается из `.xls`; диспетчерский редактор и проверка накладок ещё не подключены к API. Новая схема задаёт целевую модель для этого функционала, сохраняя посещаемость как дополнительный модуль.

## ER-диаграмма

```mermaid
erDiagram
    SEMESTERS ||--o{ SEMESTER_WEEK_CALENDAR : defines
    SEMESTERS ||--o{ SCHEDULE_IMPORTS : receives
    APP_USERS o|--o{ SCHEDULE_WEEKS : creates
    SCHEDULE_WEEKS o|--o{ LESSON_INSTANCES : contains
    INSTRUCTORS o|--o{ LESSON_TEMPLATES : teaches
    CLASSROOMS o|--o{ LESSON_TEMPLATES : hosts
    SCHEDULE_IMPORTS ||--o{ LESSON_TEMPLATES : contains
    LESSON_TEMPLATES ||--o{ LESSON_TEMPLATE_GROUPS : applies_to
    STUDY_GROUPS ||--o{ LESSON_TEMPLATE_GROUPS : attends
    LESSON_TEMPLATES ||--o{ LESSON_INSTANCES : generates
    INSTRUCTORS o|--o{ LESSON_INSTANCES : teaches
    CLASSROOMS o|--o{ LESSON_INSTANCES : hosts
    LESSON_INSTANCES ||--o{ LESSON_INSTANCE_GROUPS : applies_to
    STUDY_GROUPS ||--o{ LESSON_INSTANCE_GROUPS : attends
    STUDY_GROUPS ||--o{ GROUP_MEMBERSHIPS : has
    STUDENTS ||--o{ GROUP_MEMBERSHIPS : joins
    GROUP_MEMBERSHIPS ||--o{ GROUP_ROLES : grants
    APP_USERS o|--o| STUDENTS : links
    APP_USERS ||--o| TEACHERS : links
    INSTRUCTORS o|--o| TEACHERS : account_for
    APP_USERS ||--o{ TEACHER_ACTIVATION_CODES : issues
    APP_USERS ||--o{ SCHEDULE_IMPORTS : uploads
    APP_USERS ||--o{ ATTENDANCE : reviews
    LESSON_INSTANCES ||--o{ ATTENDANCE : records
    STUDENTS ||--o{ ATTENDANCE : submits
    TELEGRAM_CHATS ||--o{ TELEGRAM_CHAT_GROUPS : connects
    STUDY_GROUPS ||--o{ TELEGRAM_CHAT_GROUPS : uses

    SEMESTERS {
        bigint id PK
        varchar name
        date starts_on
        date ends_on
    }
    SEMESTER_WEEK_CALENDAR {
        bigint semester_id PK, FK
        date calendar_date PK
        week_type week_type
    }
    STUDY_GROUPS {
        bigint id PK
        varchar name
        varchar course_name
    }
    APP_USERS {
        bigint id PK
        bigint telegram_user_id UK
    }
    INSTRUCTORS {
        bigint id PK
        varchar name UK
    }
    CLASSROOMS {
        bigint id PK
        varchar name UK
    }
    SCHEDULE_WEEKS {
        bigint id PK
        date week_start UK
        bigint created_by_user_id FK
    }
    STUDENTS {
        bigint id PK
        bigint app_user_id UK, FK
        varchar full_name
        varchar phone_number
        varchar email UK
    }
    TEACHERS {
        bigint id PK
        bigint app_user_id UK, FK
        bigint instructor_id UK, FK
        varchar full_name
        varchar instructor_name
    }
    TEACHER_ACTIVATION_CODES {
        bigint id PK
        char code_hash UK
        bigint created_by_user_id FK
        datetime expires_at
        bigint used_by_user_id FK
        datetime used_at
    }
    GROUP_MEMBERSHIPS {
        bigint id PK
        bigint group_id FK
        bigint student_id FK
        date starts_on
        date ends_on
    }
    GROUP_ROLES {
        bigint id PK
        bigint membership_id FK
        role_code role
        date starts_on
        date ends_on
    }
    SCHEDULE_IMPORTS {
        bigint id PK
        bigint semester_id FK
        import_status status
        varchar file_name
    }
    LESSON_TEMPLATES {
        bigint id PK
        bigint schedule_import_id FK
        smallint day_of_week
        week_pattern week_pattern
        time starts_at
        time ends_at
        bigint instructor_id FK
        bigint classroom_id FK
        varchar subject
    }
    LESSON_TEMPLATE_GROUPS {
        bigint lesson_template_id PK, FK
        bigint group_id PK, FK
    }
    LESSON_INSTANCES {
        bigint id PK
        char source_key UK, nullable
        bigint lesson_template_id FK
        bigint schedule_week_id FK
        bigint instructor_id FK
        bigint classroom_id FK
        date original_date
        date lesson_date
        time starts_at
        time ends_at
        varchar subject
        varchar instructor_name
        varchar room
        lesson_status status
    }
    LESSON_INSTANCE_GROUPS {
        bigint lesson_instance_id PK, FK
        bigint group_id PK, FK
    }
    ATTENDANCE {
        bigint id PK
        bigint lesson_instance_id FK
        bigint student_id FK
        student_mark student_mark
        absence_reason absence_reason
        reviewed_mark reviewed_mark
        bigint reviewed_by_user_id FK
    }
    TELEGRAM_CHATS {
        bigint id PK
        varchar title
    }
    TELEGRAM_CHAT_GROUPS {
        bigint telegram_chat_id PK, FK
        bigint group_id PK, FK
    }
```

## Основные правила

- Диспетчер — пользователь, включённый в серверный allowlist `ADMIN_TELEGRAM_IDS`; права проверяются backend, а не только скрытием пунктов интерфейса. Преподаватель связан с записью справочника `instructors` через `teachers.instructor_id`. Студент связан с группой через датированное членство.
- `schedule_weeks.week_start` хранит понедельник недели. Для расписания, созданного диспетчером, каждая запись `lesson_instances` должна быть связана с соответствующей неделей. Поле допускает `NULL` для совместимости со старым импортированным расписанием.
- Преподаватель и аудитория выбираются из справочников `instructors` и `classrooms`. Поля `instructor_name` и `room` в конкретной паре служат снимками отображаемых значений и сохраняют историю, если название в справочнике позднее изменится.
- Накладки по времени нельзя надёжно выразить обычным уникальным индексом: конфликт проверяется backend при создании и изменении пары. Для одинаковой даты пересечение интервалов есть, если `новое_начало < существующий_конец` и `новый_конец > существующее_начало`. Проверка выполняется и для совпадающего преподавателя, и для совпадающей аудитории; отменённые пары не блокируют слот. Backend должен выполнять проверку и запись в транзакции, блокируя строку `schedule_weeks` соответствующей недели, чтобы два одновременных запроса не создали накладку.
- `semester_week_calendar` содержит дату и тип недели (`TOP` — верхняя, `BOTTOM` — нижняя) для каждой даты семестра. Соответствие не выводится из чётности номера недели.
- Учебная группа уникальна в пределах листа курса по паре полей `(course_name, name)`.
- Шаблон занятия хранит день недели, время, `week_pattern` (`EVERY`, `TOP` или `BOTTOM`), преподавателя и аудиторию. В шаблонных занятиях участвуют одна или несколько групп.
- При публикации расписания шаблоны разворачиваются в `lesson_instances` на конкретные даты. В таблице конкретных занятий сохраняются группы, чтобы последующие изменения шаблона не меняли историю. У перенесённой пары `original_date` остаётся прежней, а `lesson_date` указывает новую дату. Для разовой пары шаблон и исходная дата не задаются.
- Отменённая пара остаётся в базе со статусом `CANCELLED`. Это сохраняет историю и позволяет не создавать отметки для отменённых занятий.
- Список студентов и Telegram-пользователи разделены. У студента может пока не быть связанного аккаунта; список можно заполнить вручную или загрузить из текстового файла.
- Студенческий профиль хранит контактный телефон и email; при регистрации Mini App связывает его с Telegram-аккаунтом и выбранной группой. Вход подтверждается серверной проверкой Telegram `initData`; назначение роли старосты или заместителя выполняется администратором через `group_roles`.
- Профиль преподавателя активируется одноразовым кодом, который выдаёт диспетчер; хранится только хеш кода. Учётная запись преподавателя связывается с каталогом `instructors`, по которому строится персональное расписание.
- Диспетчер определяется серверным allowlist `ADMIN_TELEGRAM_IDS` и не может назначить себя из интерфейса. Начальный Telegram ID берётся командой `/myid` в личном чате бота и добавляется владельцем в серверный конфиг.
- Членство в группе имеет даты действия. Не следует удалять бывших студентов: завершайте членство, чтобы сохранить историю посещаемости.
- Один чат Telegram можно связать с несколькими группами, а группа может иметь несколько чатов.
- Для каждого студента и конкретной пары допускается не более одной записи посещаемости. `student_mark` — самоотметка (`PRESENT`, `LATE`, `ABSENT`); причина отсутствия (`ILLNESS`, `OTHER`) необязательна. Болезнь — причина, не итоговый статус. Староста проверяет отметку и задаёт `reviewed_mark` (`PRESENT`, `LATE`, `EXCUSED`, `UNEXCUSED`).
- Диагнозы и медицинские документы не хранятся. Проверка полномочий старосты и доступ к персональным данным должны выполняться приложением.
- Excel-файл, если используется для начального импорта, хранится вне базы; `schedule_imports.storage_key` содержит ссылку на защищённое хранилище. История импорта позволяет отслеживать загрузки и ошибки. После перехода на редактор расписания источником расписания для пользователей становится БД.
- Для MySQL типы перечислений объявлены непосредственно в столбцах. Ограничение «одно опубликованное расписание на семестр» обеспечивается генерируемым столбцом `published_semester_id` и уникальным индексом: для неопубликованных импортов значение `NULL`, а опубликованный импорт получает ID семестра.
- MySQL выполняет не все DDL-операции транзакционно; создание схемы следует запускать как начальную миграцию, а последующие изменения оформлять отдельными миграциями.

## Сценарий составления расписания

1. Диспетчер выбирает неделю и создаёт пару, задавая дату, время, учебную группу, преподавателя, аудиторию и предмет.
2. Backend проверяет корректность интервала и наличие накладок по преподавателю и аудитории; только после успешной проверки сохраняет пару.
3. Диспетчер может изменить или отменить пару. Для редактирования проверяется, что новый слот не конфликтует с другими занятиями.
4. Студент получает занятия активной группы, преподаватель — занятия, связанные с его записью в `instructors`.
5. Импорт из Excel можно использовать как начальный источник данных, но ручное редактирование и проверка конфликтов должны работать с записями БД.

При обновлении действующей базы применяйте миграции по порядку, не удаляя таблицы посещаемости и не пересоздавая том БД.
