-- Apply once to an existing database after the earlier migrations.
-- Adds normalized schedule entities while preserving the existing attendance data.

CREATE TABLE instructors (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT instructors_name_unique UNIQUE (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE classrooms (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT classrooms_name_unique UNIQUE (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE schedule_weeks (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    week_start DATE NOT NULL,
    created_by_user_id BIGINT,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
        ON UPDATE CURRENT_TIMESTAMP(6),
    CONSTRAINT schedule_weeks_start_unique UNIQUE (week_start),
    CONSTRAINT schedule_weeks_created_by_fk
        FOREIGN KEY (created_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO instructors (name)
SELECT DISTINCT TRIM(legacy_names.name)
FROM (
    SELECT instructor_name AS name FROM teachers
    UNION ALL
    SELECT instructor_name AS name FROM lesson_templates
    UNION ALL
    SELECT instructor_name AS name FROM lesson_instances
) AS legacy_names
WHERE legacy_names.name IS NOT NULL AND TRIM(legacy_names.name) <> '';

INSERT IGNORE INTO classrooms (name)
SELECT DISTINCT TRIM(legacy_rooms.name)
FROM (
    SELECT room AS name FROM lesson_templates
    UNION ALL
    SELECT room AS name FROM lesson_instances
) AS legacy_rooms
WHERE legacy_rooms.name IS NOT NULL AND TRIM(legacy_rooms.name) <> '';

INSERT IGNORE INTO schedule_weeks (week_start)
SELECT DISTINCT DATE_SUB(lesson_date, INTERVAL WEEKDAY(lesson_date) DAY)
FROM lesson_instances;

ALTER TABLE teachers
    ADD COLUMN instructor_id BIGINT NULL AFTER app_user_id,
    ADD CONSTRAINT teachers_instructor_id_unique UNIQUE (instructor_id),
    ADD CONSTRAINT teachers_instructor_fk
        FOREIGN KEY (instructor_id) REFERENCES instructors(id) ON DELETE SET NULL;

UPDATE teachers AS t
JOIN instructors AS i ON i.name = TRIM(t.instructor_name)
SET t.instructor_id = i.id;

ALTER TABLE lesson_templates
    ADD COLUMN instructor_id BIGINT NULL AFTER ends_at,
    ADD COLUMN classroom_id BIGINT NULL AFTER instructor_id,
    ADD CONSTRAINT lesson_templates_instructor_fk
        FOREIGN KEY (instructor_id) REFERENCES instructors(id) ON DELETE RESTRICT,
    ADD CONSTRAINT lesson_templates_classroom_fk
        FOREIGN KEY (classroom_id) REFERENCES classrooms(id) ON DELETE RESTRICT,
    ADD INDEX lesson_templates_instructor_idx (instructor_id),
    ADD INDEX lesson_templates_classroom_idx (classroom_id);

UPDATE lesson_templates AS lt
LEFT JOIN instructors AS i ON i.name = TRIM(lt.instructor_name)
LEFT JOIN classrooms AS c ON c.name = TRIM(lt.room)
SET lt.instructor_id = i.id,
    lt.classroom_id = c.id;

ALTER TABLE lesson_instances
    MODIFY COLUMN source_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN schedule_week_id BIGINT NULL AFTER lesson_template_id,
    ADD COLUMN instructor_id BIGINT NULL AFTER schedule_week_id,
    ADD COLUMN classroom_id BIGINT NULL AFTER instructor_id,
    ADD CONSTRAINT lesson_instances_week_fk
        FOREIGN KEY (schedule_week_id) REFERENCES schedule_weeks(id) ON DELETE RESTRICT,
    ADD CONSTRAINT lesson_instances_instructor_fk
        FOREIGN KEY (instructor_id) REFERENCES instructors(id) ON DELETE RESTRICT,
    ADD CONSTRAINT lesson_instances_classroom_fk
        FOREIGN KEY (classroom_id) REFERENCES classrooms(id) ON DELETE RESTRICT,
    ADD INDEX lesson_instances_week_idx (schedule_week_id, lesson_date, starts_at),
    ADD INDEX lesson_instances_instructor_conflict_idx
        (instructor_id, lesson_date, starts_at, ends_at, status),
    ADD INDEX lesson_instances_classroom_conflict_idx
        (classroom_id, lesson_date, starts_at, ends_at, status);

UPDATE lesson_instances AS li
JOIN schedule_weeks AS sw
    ON sw.week_start = DATE_SUB(li.lesson_date, INTERVAL WEEKDAY(li.lesson_date) DAY)
LEFT JOIN instructors AS i ON i.name = TRIM(li.instructor_name)
LEFT JOIN classrooms AS c ON c.name = TRIM(li.room)
SET li.schedule_week_id = sw.id,
    li.instructor_id = i.id,
    li.classroom_id = c.id;
