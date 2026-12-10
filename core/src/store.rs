//! Local SQLite store: chats, messages, settings and the action ledger.

use std::{path::Path, time::UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use serde_json::Value;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// A chat, shown to the user as an agent: its name (`title`), the engine it runs on (`agent`:
/// "claude", "codex", a bot's id…) and its conversation.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub title: String,
    pub agent: String,
    pub cwd: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub preview: String,
    /// How its last turn ended: "done", "failed", "stopped", or "" before any.
    pub last: String,
    /// When its last turn ended, and when the user last looked at it (ms; 0: never).
    pub finished_at: i64,
    pub seen_at: i64,
    /// Filled by `App::view`, never stored. A chat Hope started on its own is filed under what
    /// started it: `parent`, the agent whose bot handed it work; `schedule`, the schedule whose run
    /// it is. Such chats have no character of their own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schedule: Option<i64>,
    /// Its own state ("working", "needs-you", "failed", "done": finished and not looked at yet, or
    /// "idle"), and `overall`: the most pressing of its own and those of the chats filed under it.
    pub state: String,
    pub overall: String,
    /// The main agent: the one the bar (⌥⌘) talks to.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub main: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub thread_id: String,
    pub role: String,
    pub text: String,
    pub meta: Value,
    pub created_at: i64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LedgerRow {
    pub id: i64,
    pub thread_id: Option<String>,
    pub action: String,
    pub target: String,
    pub decision: String,
    pub detail: String,
    pub at: i64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub id: i64,
    pub path: String,
    pub backup: Option<String>,
    pub written_sha256: String,
    pub at: i64,
}

/// A failure and the user's fix for it. Agents read fixes as notes; a fix never changes what
/// Hope allows (the gate reads settings only).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Fix {
    pub id: i64,
    pub thread_id: Option<String>,
    pub failure: String,
    /// What the step printed, for the Fixes page only (agents aren't given it).
    pub detail: Option<String>,
    pub fix: String,
    pub created_at: i64,
    pub enabled: bool,
}

/// A prompt that starts a new chat at set times. `at` is minutes after midnight (local time);
/// `weekday` is 0 = Sunday … 6 = Saturday, used when `every` is "weekly".
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub id: i64,
    pub title: String,
    pub prompt: String,
    pub agent: String,
    pub cwd: Option<String>,
    pub every: String,
    pub at: i64,
    pub weekday: i64,
    pub enabled: bool,
    pub next_run: i64,
    pub last_run: Option<i64>,
    pub last_thread: Option<String>,
    pub created_at: i64,
}

pub struct Store {
    conn: Connection,
}

const SCHEMA: &str = "
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS threads(
  id TEXT PRIMARY KEY, title TEXT NOT NULL, agent TEXT NOT NULL, cwd TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, preview TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
  meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, created_at);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger(
  id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, action TEXT NOT NULL, target TEXT NOT NULL,
  decision TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
-- Every file an agent wrote: the copy kept of what was there (none for a new file) and a hash of
-- what was written, so the chat's changes can be undone unless the file changed since.
CREATE TABLE IF NOT EXISTS changes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, path TEXT NOT NULL, backup TEXT,
  written_sha256 TEXT NOT NULL, at INTEGER NOT NULL, undone_at INTEGER);
CREATE INDEX IF NOT EXISTS changes_thread ON changes(thread_id, id);
CREATE TABLE IF NOT EXISTS schedules(
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, prompt TEXT NOT NULL, agent TEXT NOT NULL,
  cwd TEXT, every TEXT NOT NULL, at INTEGER NOT NULL, weekday INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1, next_run INTEGER NOT NULL, last_run INTEGER, last_thread TEXT,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS scheduled_chats(thread_id TEXT PRIMARY KEY, schedule_id INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fixes(
  id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, failure TEXT NOT NULL, fix TEXT NOT NULL,
  created_at INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
-- The user's own bots (team.rs): a name, a role in their words, the engine it runs on and what it
-- may do (action keys, comma-separated).
CREATE TABLE IF NOT EXISTS bots(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, engine TEXT NOT NULL, may TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
-- Each agent's (or bot's) mascot as a window first drew it (ui/src/mascot): kept, so a later change to
-- the designs reaches new agents only. Kept whole; the core never reads inside it.
CREATE TABLE IF NOT EXISTS looks(id TEXT PRIMARY KEY, look TEXT NOT NULL, created_at INTEGER NOT NULL);
";

/// Whatever was in flight when Hope last closed can't finish now; say so instead of spinning.
const RECOVER: &str = "
UPDATE messages SET meta = json_set(meta, '$.status', 'expired')
  WHERE role = 'approval' AND json_extract(meta, '$.status') = 'pending';
UPDATE messages SET meta = json_set(meta, '$.status', 'failed', '$.output', 'Hope closed before this finished.')
  WHERE role = 'tool' AND json_extract(meta, '$.status') = 'running';
UPDATE messages SET meta = json_set(meta, '$.status', 'done')
  WHERE role = 'assistant' AND json_extract(meta, '$.status') = 'streaming';
";

fn thread_row(r: &Row) -> rusqlite::Result<Thread> {
    Ok(Thread {
        id: r.get(0)?,
        title: r.get(1)?,
        agent: r.get(2)?,
        cwd: r.get(3)?,
        created_at: r.get(4)?,
        updated_at: r.get(5)?,
        preview: r.get(6)?,
        last: r.get(7)?,
        finished_at: r.get(8)?,
        seen_at: r.get(9)?,
        ..Default::default()
    })
}

fn message_row(r: &Row) -> rusqlite::Result<Message> {
    let meta: String = r.get(4)?;
    Ok(Message {
        id: r.get(0)?,
        thread_id: r.get(1)?,
        role: r.get(2)?,
        text: r.get(3)?,
        meta: serde_json::from_str(&meta).unwrap_or(Value::Null),
        created_at: r.get(5)?,
    })
}

const THREAD_COLS: &str = "id, title, agent, cwd, created_at, updated_at, preview, last, finished_at, seen_at";

impl Store {
    pub fn open(path: &Path) -> anyhow::Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        // Columns added after a table first shipped (additive only).
        if !conn.prepare("SELECT 1 FROM pragma_table_info('fixes') WHERE name = 'detail'")?.exists([])? {
            conn.execute_batch("ALTER TABLE fixes ADD COLUMN detail TEXT")?;
        }
        // Agents' states (0.3): a chat from before has none, and reads as idle.
        if !conn.prepare("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'last'")?.exists([])? {
            conn.execute_batch(
                "ALTER TABLE threads ADD COLUMN last TEXT NOT NULL DEFAULT '';
                 ALTER TABLE threads ADD COLUMN finished_at INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE threads ADD COLUMN seen_at INTEGER NOT NULL DEFAULT 0;",
            )?;
        }
        // A bot's model (working agents on the Claude API engine, 0.3): a bot there from before moves
        // to the first of api_agent::BOT_MODELS, off the main agent's.
        if !conn.prepare("SELECT 1 FROM pragma_table_info('bots') WHERE name = 'model'")?.exists([])? {
            conn.execute_batch("ALTER TABLE bots ADD COLUMN model TEXT NOT NULL DEFAULT ''")?;
            conn.execute(
                "UPDATE bots SET model = ?1 WHERE engine = ?2",
                params![crate::api_agent::BOT_MODELS[0].0, crate::api_agent::CLAUDE_ENGINE],
            )?;
        }
        conn.execute_batch(RECOVER)?;
        conn.execute_batch(REMINDERS)?;
        Ok(Self { conn })
    }

    pub fn create_thread(&self, t: &Thread) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO threads(id, title, agent, cwd, created_at, updated_at, preview) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![t.id, t.title, t.agent, t.cwd, t.created_at, t.updated_at, t.preview],
        )?;
        Ok(())
    }

    pub fn list_threads(&self) -> rusqlite::Result<Vec<Thread>> {
        let mut st = self
            .conn
            .prepare(&format!("SELECT {THREAD_COLS} FROM threads ORDER BY updated_at DESC"))?;
        let rows = st.query_map([], thread_row)?;
        rows.collect()
    }

    pub fn get_thread(&self, id: &str) -> rusqlite::Result<Thread> {
        self.conn.query_row(
            &format!("SELECT {THREAD_COLS} FROM threads WHERE id = ?1"),
            [id],
            thread_row,
        )
    }

    pub fn update_thread(&self, id: &str, title: Option<&str>, preview: Option<&str>) -> rusqlite::Result<()> {
        if let Some(title) = title {
            self.conn.execute("UPDATE threads SET title = ?2 WHERE id = ?1", params![id, title])?;
        }
        if let Some(preview) = preview {
            self.conn.execute("UPDATE threads SET preview = ?2 WHERE id = ?1", params![id, preview])?;
        }
        self.conn.execute("UPDATE threads SET updated_at = ?2 WHERE id = ?1", params![id, now_ms()])?;
        Ok(())
    }

    /// How a turn ended ("done", "failed" or "stopped"), and when.
    pub fn set_thread_result(&self, id: &str, last: &str, at: i64) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE threads SET last = ?2, finished_at = ?3 WHERE id = ?1", params![id, last, at])?;
        Ok(())
    }

    /// The user looked at it now.
    pub fn set_thread_seen(&self, id: &str, at: i64) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE threads SET seen_at = ?2 WHERE id = ?1", params![id, at])?;
        Ok(())
    }

    /// Another engine (or bot) for the chat.
    pub fn set_thread_agent(&self, id: &str, agent: &str) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE threads SET agent = ?2 WHERE id = ?1", params![id, agent])?;
        Ok(())
    }

    /// A new name; its place in the list stays.
    pub fn rename_thread(&self, id: &str, title: &str) -> rusqlite::Result<usize> {
        self.conn.execute("UPDATE threads SET title = ?2 WHERE id = ?1", params![id, title])
    }

    pub fn delete_thread(&self, id: &str) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM messages WHERE thread_id = ?1", [id])?;
        self.conn.execute("DELETE FROM threads WHERE id = ?1", [id])?;
        self.conn.execute("DELETE FROM looks WHERE id = ?1", [id])?;
        Ok(())
    }

    /// Every mascot kept, by its agent's or bot's id.
    pub fn looks(&self) -> rusqlite::Result<Vec<(String, String)>> {
        let mut st = self.conn.prepare("SELECT id, look FROM looks")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect()
    }

    /// Keeps `look` for `id` unless one is kept already: the first drawn stays, and nothing replaces it
    /// (a window that can't draw it, an older Hope among them, draws its own without saving it). The
    /// one kept.
    pub fn keep_look(&self, id: &str, look: &str) -> rusqlite::Result<String> {
        self.conn
            .execute("INSERT OR IGNORE INTO looks(id, look, created_at) VALUES (?1, ?2, ?3)", params![id, look, now_ms()])?;
        self.conn.query_row("SELECT look FROM looks WHERE id = ?1", [id], |r| r.get(0))
    }

    /// Whether a mascot may be kept for `id`: a chat, a bot, or what a chat runs on (a filed chat's
    /// row shows its agent's: a bot's id, or an engine such as "claude").
    pub fn has_mascot(&self, id: &str) -> rusqlite::Result<bool> {
        self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM threads WHERE id = ?1 OR agent = ?1) OR EXISTS(SELECT 1 FROM bots WHERE id = ?1)",
            [id],
            |r| r.get(0),
        )
    }

    pub fn add_message(&self, m: &Message) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO messages(id, thread_id, role, text, meta, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![m.id, m.thread_id, m.role, m.text, m.meta.to_string(), m.created_at],
        )?;
        Ok(())
    }

    pub fn set_message(&self, id: &str, text: &str, meta: &Value) -> rusqlite::Result<()> {
        self.conn.execute(
            "UPDATE messages SET text = ?2, meta = ?3 WHERE id = ?1",
            params![id, text, meta.to_string()],
        )?;
        Ok(())
    }

    pub fn get_message(&self, id: &str) -> rusqlite::Result<Message> {
        self.conn.query_row(
            "SELECT id, thread_id, role, text, meta, created_at FROM messages WHERE id = ?1",
            [id],
            message_row,
        )
    }

    pub fn messages(&self, thread_id: &str) -> rusqlite::Result<Vec<Message>> {
        let mut st = self.conn.prepare(
            "SELECT id, thread_id, role, text, meta, created_at FROM messages WHERE thread_id = ?1 ORDER BY created_at, rowid",
        )?;
        let rows = st.query_map([thread_id], message_row)?;
        rows.collect()
    }

    /// Said messages (yours and the agents' replies, never tool output) containing every word,
    /// newest first, from chats other than `exclude`, since `since` (ms). With the chat's title.
    pub fn search_messages(&self, words: &[String], since: i64, exclude: &str, limit: i64) -> rusqlite::Result<Vec<(Message, String, String)>> {
        use rusqlite::types::Value as V;
        let mut sql = String::from(
            "SELECT m.id, m.thread_id, m.role, m.text, m.meta, m.created_at, t.title, t.agent FROM messages m \
             JOIN threads t ON t.id = m.thread_id \
             WHERE m.role IN ('user', 'assistant') AND m.thread_id != ?1 AND m.created_at >= ?2",
        );
        let mut params: Vec<V> = vec![V::Text(exclude.to_string()), V::Integer(since)];
        for w in words {
            params.push(V::Text(format!("%{}%", w.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"))));
            sql.push_str(&format!(" AND m.text LIKE ?{} ESCAPE '\\'", params.len()));
        }
        params.push(V::Integer(limit));
        sql.push_str(&format!(" ORDER BY m.created_at DESC LIMIT ?{}", params.len()));
        let mut st = self.conn.prepare(&sql)?;
        let rows = st.query_map(rusqlite::params_from_iter(params), |r| Ok((message_row(r)?, r.get(6)?, r.get(7)?)))?;
        rows.collect()
    }

    /// Every setting whose key starts with `prefix`, by the rest of its key.
    pub fn settings_with_prefix(&self, prefix: &str) -> rusqlite::Result<std::collections::HashMap<String, String>> {
        let mut st = self.conn.prepare("SELECT key, value FROM settings WHERE substr(key, 1, length(?1)) = ?1")?;
        let rows = st.query_map([prefix], |r| Ok((r.get::<_, String>(0)?[prefix.len()..].to_string(), r.get(1)?)))?;
        rows.collect()
    }

    pub fn get_setting(&self, key: &str) -> rusqlite::Result<Option<String>> {
        self.conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()
    }

    pub fn set_setting(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn ledger_add(
        &self,
        thread_id: Option<&str>,
        action: &str,
        target: &str,
        decision: &str,
        detail: &str,
    ) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO ledger(thread_id, action, target, decision, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![thread_id, action, target, decision, detail, now_ms()],
        )?;
        Ok(())
    }

    pub fn change_add(&self, thread_id: &str, path: &str, backup: Option<&str>, sha256: &str) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO changes(thread_id, path, backup, written_sha256, at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![thread_id, path, backup, sha256, now_ms()],
        )?;
        Ok(())
    }

    /// The chat's file changes not undone yet, newest first.
    pub fn changes_open(&self, thread_id: &str) -> rusqlite::Result<Vec<Change>> {
        let mut st = self.conn.prepare(
            "SELECT id, path, backup, written_sha256, at FROM changes WHERE thread_id = ?1 AND undone_at IS NULL ORDER BY id DESC",
        )?;
        let rows = st.query_map([thread_id], |r| {
            Ok(Change { id: r.get(0)?, path: r.get(1)?, backup: r.get(2)?, written_sha256: r.get(3)?, at: r.get(4)? })
        })?;
        rows.collect()
    }

    pub fn change_undone(&self, id: i64) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE changes SET undone_at = ?2 WHERE id = ?1", params![id, now_ms()])?;
        Ok(())
    }

    pub fn fix_add(&self, thread_id: Option<&str>, failure: &str, detail: Option<&str>, fix: &str) -> rusqlite::Result<Fix> {
        let at = now_ms();
        self.conn.execute(
            "INSERT INTO fixes(thread_id, failure, detail, fix, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![thread_id, failure, detail, fix, at],
        )?;
        let id = self.conn.last_insert_rowid();
        Ok(Fix {
            id,
            thread_id: thread_id.map(String::from),
            failure: failure.into(),
            detail: detail.map(String::from),
            fix: fix.into(),
            created_at: at,
            enabled: true,
        })
    }

    /// Chats a schedule started: they ask before commands and file changes even when set to Always.
    pub fn scheduled_add(&self, thread_id: &str, schedule_id: i64) -> rusqlite::Result<()> {
        self.conn.execute("INSERT OR REPLACE INTO scheduled_chats(thread_id, schedule_id) VALUES (?1, ?2)", params![thread_id, schedule_id])?;
        Ok(())
    }

    /// Every chat a schedule started, and its schedule.
    pub fn scheduled_chats(&self) -> rusqlite::Result<std::collections::HashMap<String, i64>> {
        let mut st = self.conn.prepare("SELECT thread_id, schedule_id FROM scheduled_chats")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect()
    }

    pub fn is_scheduled(&self, thread_id: &str) -> rusqlite::Result<bool> {
        self.conn.prepare("SELECT 1 FROM scheduled_chats WHERE thread_id = ?1")?.exists([thread_id])
    }

    /// Every fix, newest first; or (with `after`) the switched-on ones made after that id, oldest first.
    pub fn fixes(&self, after: Option<i64>) -> rusqlite::Result<Vec<Fix>> {
        let sql = match after {
            None => "SELECT id, thread_id, failure, fix, created_at, enabled, detail FROM fixes WHERE ?1 IS NULL ORDER BY id DESC",
            Some(_) => "SELECT id, thread_id, failure, fix, created_at, enabled, detail FROM fixes WHERE enabled = 1 AND id > ?1 ORDER BY id",
        };
        let mut st = self.conn.prepare(sql)?;
        let rows = st.query_map(params![after], |r| {
            Ok(Fix {
                id: r.get(0)?,
                thread_id: r.get(1)?,
                failure: r.get(2)?,
                fix: r.get(3)?,
                created_at: r.get(4)?,
                enabled: r.get::<_, i64>(5)? != 0,
                detail: r.get(6)?,
            })
        })?;
        rows.collect()
    }

    pub fn fix_set(&self, id: i64, enabled: bool) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE fixes SET enabled = ?2 WHERE id = ?1", params![id, enabled as i64])?;
        Ok(())
    }

    pub fn fix_delete(&self, id: i64) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM fixes WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn schedule_add(&self, s: &Schedule) -> rusqlite::Result<i64> {
        self.conn.execute(
            "INSERT INTO schedules(title, prompt, agent, cwd, every, at, weekday, next_run, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![s.title, s.prompt, s.agent, s.cwd, s.every, s.at, s.weekday, s.next_run, s.created_at],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    /// All schedules (oldest first), or with `due` only the switched-on ones due by then.
    pub fn schedules(&self, due: Option<i64>) -> rusqlite::Result<Vec<Schedule>> {
        let mut st = self.conn.prepare(
            "SELECT id, title, prompt, agent, cwd, every, at, weekday, enabled, next_run, last_run, last_thread, created_at
             FROM schedules WHERE ?1 IS NULL OR (enabled = 1 AND next_run <= ?1) ORDER BY id",
        )?;
        let rows = st.query_map(params![due], |r| {
            Ok(Schedule {
                id: r.get(0)?,
                title: r.get(1)?,
                prompt: r.get(2)?,
                agent: r.get(3)?,
                cwd: r.get(4)?,
                every: r.get(5)?,
                at: r.get(6)?,
                weekday: r.get(7)?,
                enabled: r.get::<_, i64>(8)? != 0,
                next_run: r.get(9)?,
                last_run: r.get(10)?,
                last_thread: r.get(11)?,
                created_at: r.get(12)?,
            })
        })?;
        rows.collect()
    }

    pub fn schedule_get(&self, id: i64) -> rusqlite::Result<Schedule> {
        self.schedules(None)?.into_iter().find(|s| s.id == id).ok_or(rusqlite::Error::QueryReturnedNoRows)
    }

    pub fn schedule_update(&self, id: i64, enabled: bool, next_run: i64) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE schedules SET enabled = ?2, next_run = ?3 WHERE id = ?1", params![id, enabled as i64, next_run])?;
        Ok(())
    }

    pub fn schedule_ran(&self, id: i64, thread_id: &str) -> rusqlite::Result<()> {
        self.conn.execute("UPDATE schedules SET last_run = ?2, last_thread = ?3 WHERE id = ?1", params![id, now_ms(), thread_id])?;
        Ok(())
    }

    pub fn schedule_delete(&self, id: i64) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM schedules WHERE id = ?1", [id])?;
        Ok(())
    }

    /// The user's bots, oldest first (team.rs).
    pub fn bots(&self) -> rusqlite::Result<Vec<crate::team::Bot>> {
        let mut st = self
            .conn
            .prepare("SELECT id, name, role, engine, may, created_at, updated_at, model FROM bots ORDER BY created_at, rowid")?;
        let rows = st.query_map([], |r| {
            let may: String = r.get(4)?;
            Ok(crate::team::Bot {
                id: r.get(0)?,
                name: r.get(1)?,
                role: r.get(2)?,
                engine: r.get(3)?,
                may: may.split(',').filter(|k| !k.is_empty()).map(String::from).collect(),
                created_at: r.get(5)?,
                updated_at: r.get(6)?,
                model: r.get(7)?,
            })
        })?;
        rows.collect()
    }

    pub fn bot_put(&self, b: &crate::team::Bot) -> rusqlite::Result<()> {
        self.conn.execute(
            "INSERT INTO bots(id, name, role, engine, may, created_at, updated_at, model) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, engine = excluded.engine,
               may = excluded.may, updated_at = excluded.updated_at, model = excluded.model",
            params![b.id, b.name, b.role, b.engine, b.may.join(","), b.created_at, b.updated_at, b.model],
        )?;
        Ok(())
    }

    pub fn bot_delete(&self, id: &str) -> rusqlite::Result<()> {
        self.conn.execute("DELETE FROM bots WHERE id = ?1", [id])?;
        self.conn.execute("DELETE FROM looks WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn ledger_list(&self, limit: i64) -> rusqlite::Result<Vec<LedgerRow>> {
        let mut st = self.conn.prepare(
            "SELECT id, thread_id, action, target, decision, detail, at FROM ledger ORDER BY id DESC LIMIT ?1",
        )?;
        let rows = st.query_map([limit], |r| {
            Ok(LedgerRow {
                id: r.get(0)?,
                thread_id: r.get(1)?,
                action: r.get(2)?,
                target: r.get(3)?,
                decision: r.get(4)?,
                detail: r.get(5)?,
                at: r.get(6)?,
            })
        })?;
        rows.collect()
    }
}

// ---------- quick reminders (remind.rs) ----------

/// A one-off reminder the user asked for: a line of text shown as a notification at `due_at` (ms,
/// UTC). Shown or cancelled once, never both, never twice.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub id: i64,
    pub text: String,
    pub due_at: i64,
    /// The chat it was set in.
    pub thread_id: Option<String>,
    pub created_at: i64,
    pub shown_at: Option<i64>,
    /// Shown late (Hope was closed, or the computer asleep, when it was due).
    pub missed: bool,
    pub cancelled_at: Option<i64>,
}

const REMINDERS: &str = "
CREATE TABLE IF NOT EXISTS reminders(
  id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, due_at INTEGER NOT NULL, thread_id TEXT,
  created_at INTEGER NOT NULL, shown_at INTEGER, missed INTEGER NOT NULL DEFAULT 0, cancelled_at INTEGER);
CREATE INDEX IF NOT EXISTS reminders_due ON reminders(due_at);
";

const REMINDER_COLS: &str = "id, text, due_at, thread_id, created_at, shown_at, missed, cancelled_at";

fn reminder_row(r: &Row) -> rusqlite::Result<Reminder> {
    Ok(Reminder {
        id: r.get(0)?,
        text: r.get(1)?,
        due_at: r.get(2)?,
        thread_id: r.get(3)?,
        created_at: r.get(4)?,
        shown_at: r.get(5)?,
        missed: r.get::<_, i64>(6)? != 0,
        cancelled_at: r.get(7)?,
    })
}

impl Store {
    pub fn reminder_add(&self, text: &str, due_at: i64, thread_id: Option<&str>, created_at: i64) -> rusqlite::Result<i64> {
        self.conn.execute(
            "INSERT INTO reminders(text, due_at, thread_id, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![text, due_at, thread_id, created_at],
        )?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn reminder_get(&self, id: i64) -> rusqlite::Result<Option<Reminder>> {
        self.conn.query_row(&format!("SELECT {REMINDER_COLS} FROM reminders WHERE id = ?1"), [id], reminder_row).optional()
    }

    /// Those still to come (neither shown nor cancelled), soonest first; with `due`, only those due by then.
    pub fn reminders_waiting(&self, due: Option<i64>) -> rusqlite::Result<Vec<Reminder>> {
        let mut st = self.conn.prepare(&format!(
            "SELECT {REMINDER_COLS} FROM reminders WHERE shown_at IS NULL AND cancelled_at IS NULL AND (?1 IS NULL OR due_at <= ?1) ORDER BY due_at, id"
        ))?;
        let rows = st.query_map(params![due], reminder_row)?;
        rows.collect()
    }

    /// Those shown since `since` (ms), newest first.
    pub fn reminders_shown(&self, since: i64) -> rusqlite::Result<Vec<Reminder>> {
        let mut st = self.conn.prepare(&format!("SELECT {REMINDER_COLS} FROM reminders WHERE shown_at >= ?1 ORDER BY shown_at DESC, id DESC"))?;
        let rows = st.query_map([since], reminder_row)?;
        rows.collect()
    }

    /// Marks it shown, if it's still waiting: true only for the one call that did (so it shows once).
    pub fn reminder_shown(&self, id: i64, at: i64, missed: bool) -> rusqlite::Result<bool> {
        let n = self.conn.execute(
            "UPDATE reminders SET shown_at = ?2, missed = ?3 WHERE id = ?1 AND shown_at IS NULL AND cancelled_at IS NULL",
            params![id, at, missed as i64],
        )?;
        Ok(n == 1)
    }

    /// Cancels it, if it's still waiting: true only if it was.
    pub fn reminder_cancel(&self, id: i64, at: i64) -> rusqlite::Result<bool> {
        let n = self.conn.execute("UPDATE reminders SET cancelled_at = ?2 WHERE id = ?1 AND shown_at IS NULL AND cancelled_at IS NULL", params![id, at])?;
        Ok(n == 1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mascot_is_kept_as_first_drawn_and_goes_with_its_chat_or_bot() {
        let dir = std::env::temp_dir().join(format!("hope-store-looks-{}-{}", std::process::id(), now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let s = Store::open(&dir.join("looks.db")).unwrap();
        let t = Thread { id: "chat-1".into(), title: "A chat".into(), agent: "echo".into(), cwd: "/tmp".into(), created_at: 1, updated_at: 1, ..Default::default() };
        s.create_thread(&t).unwrap();
        assert!(s.has_mascot("chat-1").unwrap());
        assert!(s.has_mascot("echo").unwrap(), "what a chat runs on");
        assert!(!s.has_mascot("nobody").unwrap());
        assert_eq!(s.keep_look("chat-1", r#"{"v":1,"a":1}"#).unwrap(), r#"{"v":1,"a":1}"#);
        // a second window drawing it again, a later design, or an older Hope: the first one stays
        assert_eq!(s.keep_look("chat-1", r#"{"v":1,"a":2}"#).unwrap(), r#"{"v":1,"a":1}"#);
        assert_eq!(s.looks().unwrap(), vec![("chat-1".to_string(), r#"{"v":1,"a":1}"#.to_string())]);
        // and it survives Hope closing
        drop(s);
        let s = Store::open(&dir.join("looks.db")).unwrap();
        assert_eq!(s.looks().unwrap().len(), 1);
        s.delete_thread("chat-1").unwrap();
        assert!(s.looks().unwrap().is_empty());
        s.keep_look("bot-1", "{}").unwrap();
        s.bot_delete("bot-1").unwrap();
        assert!(s.looks().unwrap().is_empty());
    }

    #[test]
    fn a_bot_on_claudes_api_from_before_moves_to_a_working_model() {
        // 0.2.0's bots table: no model.
        let dir = std::env::temp_dir().join(format!("hope-store-bots-{}-{}", std::process::id(), now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("old.db");
        let _ = std::fs::remove_file(&path);
        {
            let c = Connection::open(&path).unwrap();
            c.execute_batch(
                "CREATE TABLE bots(id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, engine TEXT NOT NULL, may TEXT NOT NULL,
                   created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                 INSERT INTO bots VALUES ('bot-a', 'Writer', 'Writes', 'anthropic-api', 'read-file', 1, 1);
                 INSERT INTO bots VALUES ('bot-b', 'Coder', 'Codes', 'claude', 'read-file', 2, 2);",
            )
            .unwrap();
        }
        let models = |s: &Store| s.bots().unwrap().into_iter().map(|b| (b.name, b.model)).collect::<Vec<_>>();
        let s = Store::open(&path).unwrap();
        let want = vec![("Writer".to_string(), "claude-sonnet-5-5".to_string()), ("Coder".to_string(), String::new())];
        assert_eq!(models(&s), want);
        // Opening it again changes nothing, a later choice included.
        s.bot_put(&crate::team::Bot { model: "claude-haiku-5-5".into(), ..s.bots().unwrap().remove(0) }).unwrap();
        drop(s);
        assert_eq!(models(&Store::open(&path).unwrap())[0].1, "claude-haiku-5-5");
    }

    #[test]
    fn a_database_from_before_agents_opens_with_every_chat() {
        // 0.2.0's chats table: no state columns.
        let dir = std::env::temp_dir().join(format!("hope-store-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("old.db");
        {
            let c = Connection::open(&path).unwrap();
            c.execute_batch(
                "CREATE TABLE threads(id TEXT PRIMARY KEY, title TEXT NOT NULL, agent TEXT NOT NULL, cwd TEXT NOT NULL,
                   created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, preview TEXT NOT NULL DEFAULT '');
                 INSERT INTO threads VALUES ('t1', 'Trip plans', 'claude', '~', 1, 2, 'flights?');",
            )
            .unwrap();
        }
        let s = Store::open(&path).unwrap();
        let t = s.get_thread("t1").unwrap();
        assert_eq!((t.title.as_str(), t.last.as_str(), t.finished_at, t.seen_at), ("Trip plans", "", 0, 0));
        s.set_thread_result("t1", "done", 5).unwrap();
        s.set_thread_seen("t1", 4).unwrap();
        let t = s.get_thread("t1").unwrap();
        assert_eq!((t.last.as_str(), t.finished_at, t.seen_at), ("done", 5, 4));
        // Opening it again changes nothing.
        drop(s);
        assert_eq!(Store::open(&path).unwrap().list_threads().unwrap().len(), 1);
    }
}
