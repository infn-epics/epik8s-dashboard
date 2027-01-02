/**
 * How a message of ARGUS Connect is shown: contracts/rendering.md of argus-connect, in one function.
 * ARGUS Field has the same one, and both are tested with the examples of that repository (tests/fixtures/connect).
 */
const SEVERITY = { critical: 'critical', major: 'critical', invalid: 'critical', minor: 'warning', info: 'info', ok: 'ok' };
const PRIORITY = { emergency: 'critical', critical: 'critical', warning: 'warning', info: 'info' };
const VERSIONS = 1;

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
const has = (v) => v !== null && v !== undefined && v !== '';
const facts = (...pairs) => pairs.filter(([, v]) => has(v)).map(([k, v]) => [k, String(v)]);

const make = (style, tone, { badge = null, title = null, body = null, facts: f = [], live = false } = {}) => ({
  style, tone, badge: badge || null, title: title || null, body: body || null, facts: f, live,
});

const alarm = (tone, badge, style = 'event') => (m, p) => make(style, tone(m), {
  badge: badge(m), title: p.pv || p.alarm, live: true,
  body: style === 'line' ? null : p.message,
  facts: style === 'line' ? facts(['By', p.acknowledged_by])
    : facts(['Status', p.status], ['Value', p.value], ['Alarms', m.type !== 'alarm.cleared' && p.count > 1 ? p.count : null]),
});
const raised = alarm((m) => SEVERITY[m.severity] || 'neutral', (m) => (m.severity || 'alarm').toUpperCase());

const BY_TYPE = {
  'chat.text': (m) => make('bubble', 'neutral', { body: m.text }),
  'chat.attachment': (m) => make('bubble', 'neutral', { body: m.text }),
  'chat.broadcast': (m, p) => make('event', p.cancelled_at ? 'neutral' : PRIORITY[m.priority] || 'info', {
    badge: p.cancelled_at ? 'Withdrawn' : m.priority === 'emergency' ? 'Emergency' : 'Announcement', title: p.title, body: m.text === p.title ? null : m.text,
  }),
  'machine.status': (m, p) => make('event', SEVERITY[m.severity] || 'info', { badge: 'Machine', title: p.previous ? `${p.previous} → ${p.state}` : p.state, body: p.details, live: true }),
  'machine.event': (m, p) => make('event', SEVERITY[m.severity] || 'info', { badge: 'Event', title: p.title, body: p.details, facts: facts(...Object.entries(p.values || {})) }),
  'alarm.raised': raised,
  'alarm.updated': raised,
  'alarm.acknowledged': alarm(() => 'neutral', () => 'Acknowledged', 'line'),
  'alarm.cleared': alarm(() => 'ok', () => 'Cleared'),
  'maintenance.event': (m, p) => make('event', p.state === 'started' ? 'warning' : 'info', { badge: `Maintenance: ${p.state}`, title: p.title, body: p.details, facts: facts(['Ticket', p.ticket]) }),
  'system.event': (m, p) => make('event', SEVERITY[m.severity] || (p.state === 'resolved' ? 'ok' : 'info'), { badge: p.state === 'resolved' ? 'Resolved' : 'System', title: p.title, body: p.details, facts: facts(['Component', p.component]) }),
  'asset.reference': (m, p) => { const r = m.refs[0] || {}; return make('event', 'neutral', { badge: capital(r.kind || 'record'), title: r.label || r.uid, body: p.note }); },
  'logbook.entry': (m, p) => make('event', 'neutral', { badge: 'Logbook', title: p.title, body: p.excerpt, facts: facts(['By', p.author], ['Entry', p.entry_id]) }),
  'argus.response': (m, p) => make('bubble', p.state === 'failed' ? 'warning' : 'neutral', { badge: { failed: 'ARGUS (failed)', stopped: 'ARGUS (stopped)', writing: 'ARGUS (writing)' }[p.state] || 'ARGUS', body: m.text }),
  'argus.insight': (m, p) => make('bubble', 'info', { badge: 'ARGUS', title: p.title, body: m.text }),
};

export function card(message) {
  if (message.deleted_at) return make('line', 'neutral', { body: 'This message was deleted' });
  const known = Object.hasOwn(BY_TYPE, message.type) && message.schema_version <= VERSIONS;
  return known ? BY_TYPE[message.type](message, message.payload || {})
    : make('event', SEVERITY[message.severity] || 'neutral', { badge: message.type, body: message.text });
}

export const isMarkdown = (message) => /^(argus|chat)\./.test(message.type);

/** Markdown without its marks, for one line and for a banner. */
export const unmarked = (text) => text.replace(/```\w*/g, '').replace(/^\s*\|?[\s:|-]*-[\s:|-]*$/gm, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1').replace(/^(#{1,6}|>)\s+/gm, '');

/** One line of a message, for a list, a quote or a notification. */
export function line(message) {
  const c = card(message);
  return [c.title, c.body && isMarkdown(message) ? unmarked(c.body) : c.body].filter(Boolean).join(': ') || (message.attachments || []).map((a) => a.name).join(', ') || c.badge || '';
}
