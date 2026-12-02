/**
 * Danh sách migration theo phiên bản. Chỉ thêm migration mới vào cuối, không sửa migration cũ.
 * Thời gian lưu dạng ISO-8601 UTC (TEXT).
 */
export const migrations = [
  {
    version: 1,
    name: 'initial_schema',
    up: `
      CREATE TABLE admins (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT    NOT NULL COLLATE NOCASE UNIQUE,
        display_name  TEXT    NOT NULL,
        password_hash TEXT    NOT NULL,
        is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        last_login_at TEXT,
        created_at    TEXT    NOT NULL,
        updated_at    TEXT    NOT NULL
      );

      CREATE TABLE sites (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        name               TEXT    NOT NULL COLLATE NOCASE UNIQUE,
        base_url           TEXT    NOT NULL,
        login_path         TEXT    NOT NULL,
        get_path_prefix    TEXT    NOT NULL DEFAULT '',
        username           TEXT    NOT NULL,
        encrypted_password TEXT    NOT NULL,
        is_default         INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
        is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
        is_locked          INTEGER NOT NULL DEFAULT 0 CHECK (is_locked IN (0, 1)),
        created_at         TEXT    NOT NULL,
        updated_at         TEXT    NOT NULL
      );
      CREATE UNIQUE INDEX ux_sites_single_default ON sites (is_default) WHERE is_default = 1;

      CREATE TABLE sessions (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id_hash  TEXT    NOT NULL UNIQUE,
        admin_id         INTEGER REFERENCES admins (id) ON DELETE CASCADE,
        csrf_token       TEXT    NOT NULL,
        created_at       TEXT    NOT NULL,
        last_seen_at     TEXT    NOT NULL,
        expires_at       TEXT    NOT NULL
      );
      CREATE INDEX ix_sessions_admin ON sessions (admin_id);
      CREATE INDEX ix_sessions_expires ON sessions (expires_at);

      CREATE TABLE login_attempts (
        attempt_key     TEXT    PRIMARY KEY,
        fail_count      INTEGER NOT NULL DEFAULT 0,
        first_failed_at TEXT    NOT NULL,
        locked_until    TEXT
      );
    `,
  },
  {
    version: 2,
    name: 'test_patients',
    up: `
      ALTER TABLE sites ADD COLUMN environment TEXT NOT NULL DEFAULT 'UNKNOWN'
        CHECK (environment IN ('DEV', 'TEST', 'UAT', 'PROD', 'UNKNOWN'));
      ALTER TABLE sites ADD COLUMN allow_test_patients INTEGER NOT NULL DEFAULT 0 CHECK (allow_test_patients IN (0, 1));
      ALTER TABLE sites ADD COLUMN env_confirmed_at TEXT;
      ALTER TABLE sites ADD COLUMN env_confirmed_by INTEGER REFERENCES admins (id) ON DELETE SET NULL;
      ALTER TABLE sites ADD COLUMN test_patient_config TEXT;

      CREATE TABLE app_settings (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE test_patient_runs (
        id             TEXT    PRIMARY KEY,
        site_id        INTEGER REFERENCES sites (id) ON DELETE SET NULL,
        site_name      TEXT    NOT NULL,
        site_env       TEXT    NOT NULL,
        patient_type   TEXT    NOT NULL CHECK (patient_type IN ('BHYT', 'DV')),
        total          INTEGER NOT NULL,
        deposit_amount INTEGER NOT NULL,
        delay_ms       INTEGER NOT NULL,
        status         TEXT    NOT NULL
          CHECK (status IN ('queued', 'running', 'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
        success_count  INTEGER NOT NULL DEFAULT 0,
        fail_count     INTEGER NOT NULL DEFAULT 0,
        processed      INTEGER NOT NULL DEFAULT 0,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        owner_session_id INTEGER,
        message        TEXT,
        created_at     TEXT    NOT NULL,
        started_at     TEXT,
        finished_at    TEXT
      );
      CREATE INDEX ix_runs_status ON test_patient_runs (status);
      CREATE INDEX ix_runs_created ON test_patient_runs (created_at);

      CREATE TABLE test_patient_jobs (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id        TEXT    NOT NULL REFERENCES test_patient_runs (id) ON DELETE CASCADE,
        seq           INTEGER NOT NULL,
        ten_nb        TEXT    NOT NULL,
        gioi_tinh     INTEGER NOT NULL,
        ngay_sinh     TEXT    NOT NULL,
        ma_bh         TEXT,
        status        TEXT    NOT NULL CHECK (status IN ('pending', 'running', 'success', 'failed', 'skipped')),
        steps         TEXT    NOT NULL,
        result_ids    TEXT    NOT NULL DEFAULT '{}',
        failed_step   TEXT,
        error_status  INTEGER,
        error_message TEXT,
        started_at    TEXT,
        finished_at   TEXT,
        UNIQUE (run_id, seq)
      );

      CREATE TABLE used_insurance_codes (
        code       TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: 'compact_test_patient_history',
    /** Thu hồi dung lượng đã giải phóng (chạy một lần, ngoài transaction). */
    vacuumAfter: true,
    /*
     * Tối ưu lịch sử tạo NB test (giữ nguyên dữ liệu cũ, chỉ chuyển đổi):
     * - Lượt chạy: thêm cột `steps` (các bước đã cấu hình); bỏ cột tính lại được / chỉ dùng trong bộ nhớ
     *   (site_env, processed, cancel_requested).
     * - Người bệnh: chỉ lưu NB đã thực sự xử lý (bỏ các dòng "skipped"/"pending"), cột phẳng thay cho JSON
     *   (mã NB, mã hồ sơ, đợt điều trị, phiếu tạm ứng, lỗi), bỏ JSON từng bước & ngày sinh/giới tính.
     */
    up: `
      ALTER TABLE test_patient_runs ADD COLUMN steps TEXT NOT NULL DEFAULT 'reception,order,deposit';
      UPDATE test_patient_runs SET steps = 'kiosk,reception,order,deposit'
       WHERE EXISTS (SELECT 1 FROM test_patient_jobs j
                      WHERE j.run_id = test_patient_runs.id
                        AND json_extract(j.steps, '$.kiosk.status') NOT IN ('disabled'));

      CREATE TABLE test_patient_jobs_v3 (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id             TEXT    NOT NULL REFERENCES test_patient_runs (id) ON DELETE CASCADE,
        seq                INTEGER NOT NULL,
        ten_nb             TEXT    NOT NULL,
        ma_bh              TEXT,
        ma_nb              TEXT,
        ma_ho_so           TEXT,
        nb_dot_dieu_tri_id INTEGER,
        so_phieu_tam_ung   TEXT,
        status             TEXT    NOT NULL CHECK (status IN ('running', 'success', 'failed')),
        failed_step        TEXT,
        error_code         TEXT,
        error_message      TEXT,
        created_at         TEXT    NOT NULL,
        finished_at        TEXT,
        UNIQUE (run_id, seq)
      );
      INSERT INTO test_patient_jobs_v3
        (id, run_id, seq, ten_nb, ma_bh, ma_nb, ma_ho_so, nb_dot_dieu_tri_id, so_phieu_tam_ung,
         status, failed_step, error_code, error_message, created_at, finished_at)
      SELECT j.id, j.run_id, j.seq, j.ten_nb, j.ma_bh,
             json_extract(j.result_ids, '$.maNb'),
             json_extract(j.result_ids, '$.maHoSo'),
             json_extract(j.result_ids, '$.nbDotDieuTriId'),
             json_extract(j.result_ids, '$.soPhieuTamUng'),
             CASE j.status WHEN 'success' THEN 'success' ELSE 'failed' END,
             j.failed_step,
             CASE WHEN j.status = 'running' THEN 'INTERRUPTED'
                  WHEN instr(j.error_message, '(mã ') > 0
                    THEN 'API_' || rtrim(substr(j.error_message, instr(j.error_message, '(mã ') + 4), ')')
                  WHEN j.error_status IS NOT NULL AND j.error_status <> 200 THEN 'HTTP_' || j.error_status
                  WHEN j.status = 'failed' THEN 'API_ERROR' END,
             substr(j.error_message, 1, 500),
             COALESCE(j.started_at, j.finished_at, r.created_at),
             j.finished_at
        FROM test_patient_jobs j JOIN test_patient_runs r ON r.id = j.run_id
       WHERE j.status IN ('success', 'failed', 'running');
      DROP TABLE test_patient_jobs;
      ALTER TABLE test_patient_jobs_v3 RENAME TO test_patient_jobs;

      UPDATE test_patient_runs SET
        success_count = (SELECT COUNT(*) FROM test_patient_jobs j WHERE j.run_id = test_patient_runs.id AND j.status = 'success'),
        fail_count    = (SELECT COUNT(*) FROM test_patient_jobs j WHERE j.run_id = test_patient_runs.id AND j.status = 'failed');

      ALTER TABLE test_patient_runs DROP COLUMN site_env;
      ALTER TABLE test_patient_runs DROP COLUMN processed;
      ALTER TABLE test_patient_runs DROP COLUMN cancel_requested;

      CREATE INDEX ix_runs_site_created ON test_patient_runs (site_id, created_at);
    `,
  },
];
