-- Apply once to an existing database created from the previous schema.

ALTER TABLE lesson_instances
    ADD COLUMN source_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD COLUMN subject VARCHAR(200) NULL,
    ADD COLUMN instructor_name VARCHAR(200) NULL,
    ADD COLUMN room VARCHAR(100) NULL,
    ADD CONSTRAINT lesson_instances_source_key_unique UNIQUE (source_key);

CREATE TABLE teachers (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    app_user_id BIGINT NOT NULL,
    full_name VARCHAR(200) NOT NULL,
    instructor_name VARCHAR(200) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT teachers_app_user_unique UNIQUE (app_user_id),
    CONSTRAINT teachers_instructor_name_unique UNIQUE (instructor_name),
    CONSTRAINT teachers_app_user_fk
        FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE teacher_activation_codes (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_by_user_id BIGINT NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    used_by_user_id BIGINT,
    used_at DATETIME(6),
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT teacher_activation_codes_hash_unique UNIQUE (code_hash),
    CONSTRAINT teacher_activation_codes_usage_check CHECK (
        (used_by_user_id IS NULL AND used_at IS NULL)
        OR (used_by_user_id IS NOT NULL AND used_at IS NOT NULL)
    ),
    CONSTRAINT teacher_activation_codes_created_by_fk
        FOREIGN KEY (created_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT,
    CONSTRAINT teacher_activation_codes_used_by_fk
        FOREIGN KEY (used_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT,
    INDEX teacher_activation_codes_expiry_idx (expires_at, used_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
