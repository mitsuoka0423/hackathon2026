-- プロミス・ガード 初期スキーマ
-- 人間（ブラウザのセッション）と Muse（発行トークン）は、認証も権限テーブルも別系統にしてある。

CREATE TABLE users (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	avatar TEXT NOT NULL,
	job TEXT NOT NULL,
	target_hourly INTEGER NOT NULL,
	savings INTEGER NOT NULL,
	monthly_cost INTEGER NOT NULL,
	monthly_income INTEGER NOT NULL,
	default_type TEXT NOT NULL,
	has_history INTEGER NOT NULL DEFAULT 0,
	rate_history TEXT NOT NULL DEFAULT '[]', -- 直近6ヶ月の実質時給（デモ用の初期値）
	sample_inquiry TEXT NOT NULL DEFAULT '{}', -- 新規相談フォームの入力例（デモ用）
	created_at TEXT NOT NULL
);

-- 個人別補正係数（業種ごと）。行が無ければ業種別の標準係数を使う
CREATE TABLE user_coefs (
	user_id TEXT NOT NULL,
	type TEXT NOT NULL,
	coef REAL NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (user_id, type)
);

-- 人間のログインセッション。Cookie の値の SHA-256 だけを保存する
CREATE TABLE sessions (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	created_at TEXT NOT NULL,
	expires_at TEXT NOT NULL
);

CREATE TABLE projects (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	title TEXT NOT NULL,
	type TEXT NOT NULL,
	company TEXT NOT NULL,
	client_email TEXT NOT NULL DEFAULT '',
	inquiry_text TEXT NOT NULL DEFAULT '',
	deliverable TEXT NOT NULL DEFAULT '',
	price INTEGER NOT NULL,
	base_hours REAL NOT NULL,
	chars INTEGER,
	char_rate REAL,
	status TEXT NOT NULL DEFAULT 'draft', -- draft | sent | answered
	token TEXT NOT NULL UNIQUE, -- クライアント用 URL の推測不可能な UUID
	token_expires_at TEXT NOT NULL,
	diagnosis TEXT NOT NULL DEFAULT '{}',
	message TEXT NOT NULL DEFAULT '',
	sent_at TEXT,
	answered_at TEXT,
	answers TEXT,
	answer_meta TEXT, -- 回答時の IP / ブラウザ（合意ログ用）
	due_date TEXT,
	feedback TEXT, -- ease | planned | over
	created_by TEXT NOT NULL DEFAULT 'human', -- human | muse
	created_at TEXT NOT NULL,
	deleted_at TEXT -- 論理削除。人間はごみ箱から戻せる
);
CREATE INDEX idx_projects_user ON projects (user_id, created_at);

-- 合意ログ
CREATE TABLE project_logs (
	id TEXT PRIMARY KEY,
	project_id TEXT NOT NULL,
	kind TEXT NOT NULL,
	body TEXT NOT NULL,
	actor TEXT NOT NULL DEFAULT 'human', -- human | muse
	created_at TEXT NOT NULL
);
CREATE INDEX idx_logs_project ON project_logs (project_id, created_at);

CREATE TABLE free_work (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	name TEXT NOT NULL,
	hours REAL NOT NULL,
	actor TEXT NOT NULL DEFAULT 'human',
	created_at TEXT NOT NULL
);
CREATE INDEX idx_free_user ON free_work (user_id, created_at);

-- PRD のログ要件（project_created / confirm_url_copied / client_form_viewed など）
CREATE TABLE events (
	id TEXT PRIMARY KEY,
	user_id TEXT,
	project_id TEXT,
	name TEXT NOT NULL,
	props TEXT NOT NULL DEFAULT '{}',
	actor TEXT NOT NULL DEFAULT 'human',
	created_at TEXT NOT NULL
);
CREATE INDEX idx_events_name ON events (name, created_at);

-- ---------------------------------------------------------------------------
-- Muse 用: 発行トークン・権限・承認待ち・操作履歴
-- ---------------------------------------------------------------------------

CREATE TABLE muse_tokens (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	name TEXT NOT NULL,
	token_hash TEXT NOT NULL UNIQUE, -- トークン本体は保存しない（発行時に一度だけ表示）
	prefix TEXT NOT NULL,
	created_at TEXT NOT NULL,
	last_used_at TEXT,
	revoked_at TEXT
);
CREATE INDEX idx_muse_tokens_user ON muse_tokens (user_id);

-- Muse を一時停止するスイッチ（人間だけが操作できる）
CREATE TABLE muse_settings (
	user_id TEXT PRIMARY KEY,
	paused INTEGER NOT NULL DEFAULT 0,
	updated_at TEXT NOT NULL
);

-- 能力ごとの許可。行が無ければ既定値（shared/muse.ts の defaultMode）
CREATE TABLE muse_grants (
	user_id TEXT NOT NULL,
	capability TEXT NOT NULL,
	mode TEXT NOT NULL, -- off | ask | allow
	expires_at TEXT, -- 期限が切れたら off に戻る
	updated_at TEXT NOT NULL,
	PRIMARY KEY (user_id, capability)
);

-- 人間の承認待ち。承認されたときにだけ保存済みの引数で実行される
CREATE TABLE muse_approvals (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	token_id TEXT NOT NULL,
	capability TEXT NOT NULL,
	tool TEXT NOT NULL,
	args TEXT NOT NULL,
	summary TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | expired
	result TEXT,
	created_at TEXT NOT NULL,
	decided_at TEXT,
	expires_at TEXT NOT NULL
);
CREATE INDEX idx_muse_approvals_user ON muse_approvals (user_id, status, created_at);

CREATE TABLE muse_audit (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	token_id TEXT,
	tool TEXT NOT NULL,
	capability TEXT,
	outcome TEXT NOT NULL, -- allowed | denied | pending | error
	detail TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);
CREATE INDEX idx_muse_audit_user ON muse_audit (user_id, created_at);
