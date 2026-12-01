-- Apply once to an existing database to support roll-call recorded by group representatives.

ALTER TABLE attendance
    ADD COLUMN marked_by_user_id BIGINT NULL AFTER absence_reason,
    ADD CONSTRAINT attendance_marked_by_fk
        FOREIGN KEY (marked_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT;
