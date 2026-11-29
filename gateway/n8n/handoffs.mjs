import { createHash } from 'node:crypto';

const day = 24 * 60 * 60 * 1000;
const noticeId = (session,jid,marker) => createHash('sha256').update(JSON.stringify([session,jid,marker])).digest('hex');

// The gateway database is opened read-only. All notification state belongs to this service.
export function handoffs(source, state, session, now = Date.now) {
  state.exec('PRAGMA busy_timeout=3000');
  state.exec(`CREATE TABLE IF NOT EXISTS notices (
    id TEXT PRIMARY KEY, jid TEXT NOT NULL, marker TEXT NOT NULL, opened INTEGER NOT NULL,
    stage TEXT NOT NULL, retry INTEGER NOT NULL DEFAULT 0, session TEXT
  ); CREATE TABLE IF NOT EXISTS initialized (session TEXT PRIMARY KEY)`);
  state.exec('BEGIN IMMEDIATE');
  try {
    if (!state.prepare('PRAGMA table_info(notices)').all().some(column=>column.name==='session')) {
      state.exec('ALTER TABLE notices ADD COLUMN session TEXT');
    }
    // Older state files encode the session in the id. Only adopt rows that match this session.
    const assign=state.prepare('UPDATE notices SET session=? WHERE id=? AND session IS NULL');
    for (const row of state.prepare('SELECT id,jid,marker FROM notices WHERE session IS NULL').all()) {
      if (row.id===noticeId(session,row.jid,row.marker)) assign.run(session,row.id);
    }
    state.exec('CREATE INDEX IF NOT EXISTS notices_by_session ON notices(session,stage,retry,opened)');
    state.exec('COMMIT');
  } catch(error) { state.exec('ROLLBACK'); throw error; }
  const active = source.prepare('SELECT jid, message FROM team_handoffs WHERE session=? AND active=1');
  const current = source.prepare('SELECT message FROM team_handoffs WHERE session=? AND jid=? AND active=1');
  const insert = state.prepare('INSERT OR IGNORE INTO notices(id,jid,marker,opened,stage,session) VALUES(?,?,?,?,?,?)');
  function capture(stage) {
    for (const {jid, message} of active.all(session)) {
      insert.run(noticeId(session,jid,message), jid, message, now(), stage, session);
    }
  }
  state.exec('BEGIN IMMEDIATE');
  try {
    if (!state.prepare('SELECT 1 FROM initialized WHERE session=?').get(session)) {
      capture('historical');
      state.prepare('INSERT INTO initialized VALUES(?)').run(session);
    }
    state.exec('COMMIT');
  } catch (error) { state.exec('ROLLBACK'); throw error; }
  function stillOpen(row) { return current.get(session, row.jid)?.message === row.marker; }
  function due() {
    capture('new');
    const rows = state.prepare(`SELECT * FROM notices WHERE session=? AND retry<=? AND
      (stage='new' OR (stage='notified' AND opened<=?)) ORDER BY opened`).all(session, now(), now()-day);
    const result=[];
    for (const row of rows) {
      if (!stillOpen(row)) {
        state.prepare("UPDATE notices SET stage='closed' WHERE id=?").run(row.id);
      } else if (result.length<20) result.push({id:row.id});
    }
    return result;
  }
  async function deliver(id, send) {
    const row = state.prepare('SELECT * FROM notices WHERE session=? AND id=?').get(session,id);
    if (!row || !stillOpen(row) || row.retry>now()) return 'skipped';
    const reminder = row.stage==='notified' && row.opened<=now()-day;
    if (row.stage!=='new' && !reminder) return 'skipped';
    const contact = source.prepare('SELECT name,preview FROM service_chat WHERE session=? AND jid=?').get(session,row.jid);
    // Only claim the delivery once the contact lookup has succeeded.
    const claim = state.prepare("UPDATE notices SET stage='sending' WHERE id=? AND stage=? AND retry<=?").run(id,row.stage,now());
    if (!claim.changes) return 'skipped';
    try {
      await send({id, session, jid:row.jid, name:contact?.name||'', preview:contact?.preview||'', opened:row.opened, reminder});
      state.prepare('UPDATE notices SET stage=?,retry=0 WHERE id=?').run(reminder?'reminded':'notified',id);
      return 'accepted';
    } catch (error) {
      state.prepare('UPDATE notices SET stage=?,retry=? WHERE id=?').run(error.retryable?row.stage:'uncertain',now()+300000,id);
      throw error;
    }
  }
  return {due, deliver};
}
