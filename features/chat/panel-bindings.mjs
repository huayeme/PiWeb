import { t } from '../../core/i18n.mjs';

export function sessionContextOf(record, fallback = null) {
  return Object.freeze({
    sessionId:record?.session.sessionId ?? null,
    streaming:record?.streaming ?? false,
    sequence:record?.sequence ?? null,
    cwd:record?.session.sessionManager.getCwd?.() || fallback,
  });
}

export function createPanelBindings({findSession, selected, idleSelection, isCurrent, now}) {
  const records = new Map();

  const binding = panel => panel === undefined ? idleSelection() : records.get(panel);
  const current = panel => panel === undefined ? selected() : findSession(binding(panel)?.sessionId);

  function touch(panel) {
    const row = records.get(panel), record = current(panel);
    const time = now();
    if (row) row.lastSeen = time;
    if (record) record.lastUsed = time;
  }

  function remember(record) {
    const {sessionId,cwd,sequence} = sessionContextOf(record);
    for (const bound of records.values()) if (bound.sessionId === sessionId) bound.sequence = sequence;
    return {sessionId,cwd,sequence};
  }

  function bind(panel, record, {onlyIfAbsent = false} = {}) {
    if (!panel) return;
    if (!isCurrent(record)) throw new Error(t('error.bindStaleSession'));
    if (onlyIfAbsent && records.has(panel)) return touch(panel);
    const {sessionId,cwd,sequence} = sessionContextOf(record);
    records.set(panel, {sessionId,cwd,sequence,lastSeen:now()});
  }

  function read(panel) {
    const record = current(panel), row = binding(panel);
    return record || !row ? sessionContextOf(record) :
      Object.freeze({sessionId:row.sessionId,cwd:row.cwd,sequence:row.sequence,streaming:false});
  }

  function previousFor(id) {
    for (const record of records.values()) if (record.sessionId === id) return record;
    const idle = idleSelection();
    return idle?.sessionId === id ? idle : undefined;
  }

  return {records, binding, current, touch, remember, bind, read, previousFor};
}
