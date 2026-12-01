import { Pool } from 'pg';
import { hash } from 'bcryptjs';

console.log('[db] creating pool, PGHOST:', process.env.PGHOST ?? '(not set)');

const pool = new Pool({
  host: process.env.PGHOST,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
  ssl: { rejectUnauthorized: false },
  max: 5,
});

pool.on('error', (err) => {
  console.error('[db] pool error:', err.message);
});

export async function initDb(): Promise<void> {
  console.log('[db] initDb: ensuring schema...');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(100) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL CHECK (role IN ('Admin', 'AppUser')),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Add preference columns (safe to run repeatedly)
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS theme VARCHAR(10) DEFAULT 'light'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS llm_provider VARCHAR(20) DEFAULT 'gemini'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS gemini_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS claude_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS openai_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS gemini_model VARCHAR(100) DEFAULT 'gemini-2.5-flash'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS claude_model VARCHAR(100) DEFAULT 'claude-haiku-4-5-20251001'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS openai_model VARCHAR(100) DEFAULT 'gpt-4o-mini'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS claude_effort VARCHAR(10) DEFAULT 'medium'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS grok_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS grok_model VARCHAR(100) DEFAULT 'grok-4.3'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_provider VARCHAR(10) DEFAULT NULL`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_bucket VARCHAR(500) DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_region VARCHAR(100) DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_access_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_secret_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_azure_connection TEXT DEFAULT ''`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS llm_usage_logs (
      id            SERIAL PRIMARY KEY,
      user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider      VARCHAR(20) NOT NULL,
      model         VARCHAR(100) NOT NULL,
      input_tokens  INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd      NUMERIC(12, 8) NOT NULL DEFAULT 0,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  // Idempotent column additions for tables that pre-date these commits
  await pool.query(`ALTER TABLE llm_usage_logs ADD COLUMN IF NOT EXISTS accelerator VARCHAR(100) NOT NULL DEFAULT 'Other'`);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_llm_usage_logs_user_provider
    ON llm_usage_logs(user_id, provider)
  `);

  // ── Companies ──────────────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS companies (
      id                       SERIAL PRIMARY KEY,
      name                     VARCHAR(200) NOT NULL,
      created_at               TIMESTAMPTZ DEFAULT NOW(),
      updated_at               TIMESTAMPTZ DEFAULT NOW(),
      storage_provider         VARCHAR(10)  DEFAULT NULL,
      storage_bucket           VARCHAR(500) DEFAULT '',
      storage_region           VARCHAR(100) DEFAULT '',
      storage_access_key       TEXT         DEFAULT '',
      storage_secret_key       TEXT         DEFAULT '',
      storage_azure_connection TEXT         DEFAULT ''
    )
  `);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS gemini_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS claude_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS openai_api_key TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE companies ADD COLUMN IF NOT EXISTS grok_api_key   TEXT DEFAULT ''`);

  // ── User company columns ───────────────────────────────────────────────────
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS company_role VARCHAR(20) DEFAULT 'member'`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS uses_company_keys BOOLEAN DEFAULT FALSE`);

  // ── Projects ───────────────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS projects (
      id          SERIAL PRIMARY KEY,
      name        VARCHAR(200) NOT NULL,
      description TEXT         DEFAULT '',
      company_id  INTEGER      NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      created_by  INTEGER      NOT NULL REFERENCES users(id),
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      updated_at  TIMESTAMPTZ DEFAULT NOW(),
      status      VARCHAR(20)  DEFAULT 'active'
    )
  `);
  await pool.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS visibility VARCHAR(10) DEFAULT 'shared'`);

  // ── Project members (invite-based sharing for private projects) ────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_members (
      id         SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id    INTEGER NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
      invited_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(project_id, user_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_project_members_project ON project_members(project_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_project_members_user    ON project_members(user_id)`);

  // ── Project files ──────────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_files (
      id          SERIAL PRIMARY KEY,
      project_id  INTEGER      NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      uploaded_by INTEGER      NOT NULL REFERENCES users(id),
      name        VARCHAR(500) NOT NULL,
      file_type   VARCHAR(50)  NOT NULL,
      role        VARCHAR(50)  DEFAULT 'template',
      storage_key TEXT         NOT NULL,
      size_bytes  INTEGER      DEFAULT 0,
      archived    BOOLEAN      DEFAULT FALSE,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`ALTER TABLE project_files ADD COLUMN IF NOT EXISTS lifecycle_status VARCHAR(20) DEFAULT 'original'`);

  // Backfill: files already in final_inventory should be 'finalized'
  await pool.query(`
    UPDATE project_files pf
    SET lifecycle_status = 'finalized'
    WHERE EXISTS (SELECT 1 FROM final_inventory fi WHERE fi.file_id = pf.id)
      AND pf.lifecycle_status != 'finalized'
  `);

  // ── Project results ────────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_results (
      id          SERIAL PRIMARY KEY,
      project_id  INTEGER      NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      accelerator VARCHAR(100) NOT NULL,
      result_data JSONB        NOT NULL,
      provider    VARCHAR(20),
      model       VARCHAR(100),
      created_by  INTEGER      NOT NULL REFERENCES users(id),
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_project_results_project_accel
    ON project_results(project_id, accelerator)
  `);

  // ── Project messages (chatbot) ─────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_messages (
      id         SERIAL PRIMARY KEY,
      project_id INTEGER     NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id    INTEGER     NOT NULL REFERENCES users(id),
      role       VARCHAR(10) NOT NULL,
      content    TEXT        NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // ── Final Inventory ────────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS final_inventory (
      id              SERIAL PRIMARY KEY,
      project_id      INTEGER      NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      file_id         INTEGER      NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
      group_id        INTEGER,
      variant_count   INTEGER      DEFAULT 1,
      variations      JSONB        DEFAULT '[]',
      business_domain VARCHAR(100) DEFAULT '',
      status          VARCHAR(20)  DEFAULT 'pending',
      notes           TEXT         DEFAULT '',
      created_by      INTEGER      NOT NULL REFERENCES users(id),
      created_at      TIMESTAMPTZ  DEFAULT NOW(),
      updated_at      TIMESTAMPTZ  DEFAULT NOW(),
      UNIQUE(project_id, file_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_final_inventory_project ON final_inventory(project_id)`);

  // ── Project Documents (singleton living docs: brd, test_cases) ─────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS project_documents (
      id          SERIAL PRIMARY KEY,
      project_id  INTEGER      NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      doc_type    VARCHAR(50)  NOT NULL,
      content     JSONB        NOT NULL DEFAULT '{}',
      version     INTEGER      NOT NULL DEFAULT 1,
      created_by  INTEGER      NOT NULL REFERENCES users(id),
      updated_by  INTEGER      NOT NULL REFERENCES users(id),
      created_at  TIMESTAMPTZ  DEFAULT NOW(),
      updated_at  TIMESTAMPTZ  DEFAULT NOW(),
      UNIQUE(project_id, doc_type)
    )
  `);

  // ── PDF Studio ─────────────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_templates (
      id              SERIAL PRIMARY KEY,
      name            VARCHAR(200) NOT NULL,
      description     TEXT         DEFAULT '',
      html_content    TEXT         NOT NULL,
      original_format VARCHAR(10)  DEFAULT 'docx',
      created_by      INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at      TIMESTAMPTZ  DEFAULT NOW(),
      updated_at      TIMESTAMPTZ  DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_template_fields (
      id            SERIAL PRIMARY KEY,
      template_id   INTEGER      NOT NULL REFERENCES pdf_templates(id) ON DELETE CASCADE,
      field_name    VARCHAR(200) NOT NULL,
      field_type    VARCHAR(50)  NOT NULL DEFAULT 'string',
      is_required   BOOLEAN      DEFAULT FALSE,
      default_value TEXT         DEFAULT '',
      description   TEXT         DEFAULT '',
      parent_field  VARCHAR(200) DEFAULT NULL,
      sort_order    INTEGER      DEFAULT 0
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pdf_template_fields_template ON pdf_template_fields(template_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_template_rules (
      id          SERIAL PRIMARY KEY,
      template_id INTEGER      NOT NULL REFERENCES pdf_templates(id) ON DELETE CASCADE,
      block_id    VARCHAR(100) NOT NULL,
      rule_type   VARCHAR(20)  NOT NULL,
      rule_config JSONB        NOT NULL DEFAULT '{}',
      created_at  TIMESTAMPTZ  DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pdf_template_rules_template ON pdf_template_rules(template_id)`);
  await pool.query(`ALTER TABLE pdf_template_rules ADD COLUMN IF NOT EXISTS rule_name VARCHAR(200) DEFAULT ''`);
  await pool.query(`ALTER TABLE pdf_template_fields ADD COLUMN IF NOT EXISTS is_array BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE pdf_template_fields ADD COLUMN IF NOT EXISTS custom_xpath TEXT DEFAULT ''`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_api_keys (
      id           SERIAL PRIMARY KEY,
      user_id      INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name         VARCHAR(100) NOT NULL,
      key_hash     VARCHAR(255) NOT NULL,
      key_prefix   VARCHAR(12)  NOT NULL,
      last_used_at TIMESTAMPTZ  DEFAULT NULL,
      created_at   TIMESTAMPTZ  DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pdf_api_keys_user ON pdf_api_keys(user_id)`);
  await pool.query(`ALTER TABLE pdf_api_keys ADD COLUMN IF NOT EXISTS key_encrypted TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE pdf_api_keys ADD COLUMN IF NOT EXISTS revoked BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE pdf_templates ADD COLUMN IF NOT EXISTS page_size VARCHAR(10) DEFAULT 'A4'`);
  await pool.query(`ALTER TABLE pdf_templates ADD COLUMN IF NOT EXISTS margin_mm INTEGER DEFAULT 20`);

  // ── DocuComp Projects ────────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_projects (
      id          SERIAL PRIMARY KEY,
      name        VARCHAR(200) NOT NULL,
      description TEXT         DEFAULT '',
      created_by  INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  TIMESTAMPTZ  DEFAULT NOW(),
      updated_at  TIMESTAMPTZ  DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pdf_projects_user ON pdf_projects(created_by)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_project_templates (
      project_id  INTEGER NOT NULL REFERENCES pdf_projects(id) ON DELETE CASCADE,
      template_id INTEGER NOT NULL REFERENCES pdf_templates(id) ON DELETE CASCADE,
      added_at    TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (project_id, template_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pdf_project_fields (
      id            SERIAL PRIMARY KEY,
      project_id    INTEGER      NOT NULL REFERENCES pdf_projects(id) ON DELETE CASCADE,
      field_name    VARCHAR(200) NOT NULL,
      field_type    VARCHAR(50)  NOT NULL DEFAULT 'string',
      is_required   BOOLEAN      DEFAULT FALSE,
      default_value TEXT         DEFAULT '',
      description   TEXT         DEFAULT '',
      parent_field  VARCHAR(200) DEFAULT NULL,
      sort_order    INTEGER      DEFAULT 0
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_pdf_project_fields_project ON pdf_project_fields(project_id)`);
  await pool.query(`ALTER TABLE pdf_project_fields ADD COLUMN IF NOT EXISTS is_array BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE pdf_projects ADD COLUMN IF NOT EXISTS header_config JSONB DEFAULT NULL`);
  await pool.query(`ALTER TABLE pdf_projects ADD COLUMN IF NOT EXISTS footer_config JSONB DEFAULT NULL`);
  await pool.query(`ALTER TABLE pdf_templates ADD COLUMN IF NOT EXISTS header_override JSONB DEFAULT NULL`);
  await pool.query(`ALTER TABLE pdf_templates ADD COLUMN IF NOT EXISTS footer_override JSONB DEFAULT NULL`);

  console.log('[db] initDb: schema ready');

  // ── Ensure AdminCo company exists ─────────────────────────────────────────
  const { rows: coRows } = await pool.query(`SELECT id FROM companies WHERE name = 'AdminCo' LIMIT 1`);
  let adminCoId: number;
  if (coRows.length) {
    adminCoId = coRows[0].id;
  } else {
    const ins = await pool.query(`INSERT INTO companies (name) VALUES ('AdminCo') RETURNING id`);
    adminCoId = ins.rows[0].id;
    console.log('[db] initDb: AdminCo company created, id:', adminCoId);
  }

  // Ensure General company exists (for independent/solo users)
  const { rows: genRows } = await pool.query(`SELECT id FROM companies WHERE name = 'General' LIMIT 1`);
  if (!genRows.length) {
    await pool.query(`INSERT INTO companies (name) VALUES ('General')`);
    console.log('[db] initDb: General company created');
  }

  // ── Seed or update default admin ──────────────────────────────────────────
  const { rows: admins } = await pool.query("SELECT id FROM users WHERE role = 'Admin' LIMIT 1");
  if (!admins.length) {
    console.log('[db] initDb: seeding default admin...');
    const passwordHash = await hash('Admin@123', 10);
    await pool.query(
      "INSERT INTO users (username, password_hash, role, company_id, company_role) VALUES ($1, $2, 'Admin', $3, 'admin')",
      ['admin', passwordHash, adminCoId]
    );
    console.log('[db] initDb: default admin created → username: admin  password: Admin@123  company: AdminCo');
  } else {
    // Always ensure ALL App Admins are linked to AdminCo with company_role='admin'
    const { rowCount: fixed } = await pool.query(
      `UPDATE users SET company_id = $1, company_role = 'admin', updated_at = NOW()
       WHERE role = 'Admin' AND (company_id IS NULL OR company_id != $1 OR company_role != 'admin')`,
      [adminCoId]
    );
    if (fixed) console.log(`[db] initDb: linked ${fixed} App Admin(s) to AdminCo`);
    else console.log('[db] initDb: all App Admins already linked to AdminCo');
  }

  // ── Migrate unassigned users to General company ────────────────────────────
  // Runs idempotently: only touches rows where company_id IS NULL.
  // App Admins named 'admin' or 'venkat' are excluded — they stay on AdminCo.
  const { rows: [{ id: generalId }] } = await pool.query(`SELECT id FROM companies WHERE name = 'General' LIMIT 1`);
  const { rowCount: migrated } = await pool.query(
    `UPDATE users
     SET company_id   = $1,
         company_role = 'member',
         updated_at   = NOW()
     WHERE company_id IS NULL
       AND NOT (role = 'Admin' AND LOWER(username) IN ('admin', 'venkat'))`,
    [generalId]
  );
  if (migrated) console.log(`[db] initDb: migrated ${migrated} user(s) to General company`);
}

export default pool;
