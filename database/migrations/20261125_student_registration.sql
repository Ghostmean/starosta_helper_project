-- Apply once to an existing database created from the previous schema.sql.
-- New databases should use database/schema.sql instead.

ALTER TABLE study_groups
    ADD COLUMN course_name VARCHAR(80) NOT NULL DEFAULT '' AFTER name,
    DROP INDEX study_groups_name_unique,
    ADD CONSTRAINT study_groups_course_name_unique UNIQUE (course_name, name);

ALTER TABLE students
    ADD COLUMN phone_number VARCHAR(32) NULL AFTER student_number,
    ADD COLUMN email VARCHAR(254) NULL AFTER phone_number,
    ADD COLUMN personal_data_consent_at DATETIME(6) NOT NULL
        DEFAULT CURRENT_TIMESTAMP(6) AFTER email,
    ADD CONSTRAINT students_email_unique UNIQUE (email);
