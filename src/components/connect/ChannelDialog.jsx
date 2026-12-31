/** What one can set about a channel: for oneself, and as its owner. Also the two dialogs that begin one. */
import { useEffect, useState } from 'react';
import { useConnect, useConnectState } from '../../context/ConnectContext.jsx';
import { Modal, useDialogs } from '../ui/Dialogs.jsx';
import { kindOf, PeoplePicker, Presence, when } from './parts.jsx';

const ROLES = { member: 'Member', publisher: 'Publisher', moderator: 'Moderator', owner: 'Owner' };
const FOREVER = '2999-01-01T00:00:00Z';

export default function ChannelDialog({ channel: c, onClose }) {
  const { client, go } = useConnect();
  const state = useConnectState();
  const dialogs = useDialogs();
  const [members, setMembers] = useState(null);
  const [adding, setAdding] = useState([]);
  const [name, setName] = useState(c.name);
  const [topic, setTopic] = useState(c.topic);
  const attempt = async (what, done) => { try { const r = await what(); if (done) dialogs.toast(done); return r; } catch (e) { dialogs.toast(e.message, 'error'); return undefined; } };
  const load = () => client.api.members(c.id).then(setMembers).catch(() => setMembers([]));
  const inside = ['private', 'restricted', 'group', 'direct'].includes(c.kind);
  useEffect(() => { if (c.can.read && (inside || c.can.manage)) load(); }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const muted = c.me.muted_until && Date.parse(c.me.muted_until) > Date.now();
  const leave = async () => {
    const own = inside;
    if (own && !(await dialogs.confirm({ title: `Leave ${c.name}?`, message: 'Somebody inside has to add you again before you can read it.', action: 'Leave', danger: true }))) return;
    try {
      if (own) await client.api.removeMember(c.id, state.person); else await client.mine(c.id, { subscribed: false });
      go({ view: 'list' }); onClose();
    } catch (e) { dialogs.toast(e.message, 'error'); }
  };
  const mute = (v) => attempt(() => client.mine(c.id, { muted_until: v === '0' ? null : v === 'x' ? FOREVER : new Date(Date.now() + Number(v) * 3600000).toISOString() }));
  return (
    <Modal title={c.name} onClose={onClose} wide footer={<button type="button" className="bl-btn" onClick={onClose}>Close</button>}>
      <p className="cn-hint">{kindOf(c.kind)}{c.scope ? ` of ${c.scope.toUpperCase()}` : c.kind === 'direct' || c.kind === 'group' ? '' : ' of the whole facility'}{c.archived_at ? `, archived ${when(c.archived_at)}` : ''}</p>
      {c.me.member && (
        <div className="cn-form">
          <label>Notify me
            <select value={c.me.notify} onChange={(e) => attempt(() => client.mine(c.id, { notify: e.target.value }))}>
              <option value="all">of every message</option><option value="mentions">when I am named or answered</option><option value="none">of nothing</option>
            </select>
          </label>
          <label>Mute
            <select value={muted ? 'on' : '0'} onChange={(e) => mute(e.target.value)}>
              <option value="0">Not muted</option>{muted && <option value="on">{c.me.muted_until === FOREVER || Date.parse(c.me.muted_until) > Date.now() + 1e11 ? 'Until I change it' : `Until ${when(c.me.muted_until)}`}</option>}
              <option value="1">For one hour</option><option value="8">For eight hours</option><option value="x">Until I change it</option>
            </select>
          </label>
          <p className="cn-hint">Announcements are shown also when a channel is muted.</p>
        </div>
      )}
      {c.can.manage && c.kind !== 'direct' && (
        <form className="cn-form" onSubmit={(e) => { e.preventDefault(); attempt(() => client.changeChannel(c.id, { name, topic }), 'Saved'); }}>
          <label>Name <input className="settings-input" value={name} maxLength={80} required={c.kind !== 'group'} onChange={(e) => setName(e.target.value)} /></label>
          <label>Topic <input className="settings-input" value={topic} maxLength={500} onChange={(e) => setTopic(e.target.value)} /></label>
          <button type="submit" className="bl-btn" disabled={name === c.name && topic === c.topic}>Save</button>
        </form>
      )}
      {members && (
        <>
          <h3 className="cn-section">Members ({members.length})</h3>
          <ul className="cn-members">{members.map((m) => (
            <li key={m.person.id}><Presence person={m.person.id} /> <span>{m.person.name}</span>
              {c.can.manage && c.kind !== 'direct' ? (
                <>
                  <select aria-label={`Role of ${m.person.name}`} value={m.role} onChange={(e) => attempt(() => client.api.setMember(c.id, m.person.id, e.target.value)).then(load)}>
                    {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  {m.person.id !== state.person && <button type="button" className="bl-btn" onClick={() => attempt(() => client.api.removeMember(c.id, m.person.id)).then(load)}>Remove</button>}
                </>
              ) : c.kind !== 'direct' && <small>{ROLES[m.role]}</small>}
            </li>
          ))}</ul>
          {c.can.manage && c.kind !== 'direct' && !c.archived_at && (
            <>
              <PeoplePicker label="Add people" chosen={adding} onChange={setAdding} without={members.map((m) => m.person.id)} />
              {adding.length > 0 && <button type="button" className="bl-btn bl-btn--primary" onClick={async () => { for (const p of adding) await attempt(() => client.api.setMember(c.id, p.id)); setAdding([]); load(); }}>Add {adding.length === 1 ? adding[0].name : `${adding.length} people`}</button>}
            </>
          )}
        </>
      )}
      <div className="cn-actions">
        {c.me.subscribed && c.kind !== 'direct' && <button type="button" className="bl-btn" onClick={leave}>{inside ? 'Leave' : 'Stop following'}</button>}
        {c.can.manage && !['direct', 'group'].includes(c.kind) && <button type="button" className="bl-btn" onClick={() => attempt(() => client.changeChannel(c.id, { archived: !c.archived_at }), c.archived_at ? 'The channel is open again' : 'The channel is archived')}>{c.archived_at ? 'Open again' : 'Archive'}</button>}
      </div>
    </Modal>
  );
}

const scopesWith = (me, right) => Object.entries(me?.capabilities || {}).filter(([, r]) => r.includes(right)).map(([s]) => s).sort();

export function NewConversation({ onClose }) {
  const { client, show } = useConnect();
  const [people, setPeople] = useState([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const state = useConnectState();
  const start = async (e) => {
    e.preventDefault();
    try { const c = await client.converse(people.map((p) => p.id), people.length > 1 ? name : ''); show(c.id); onClose(); } catch (x) { setError(x.message); }
  };
  return (
    <Modal title="New conversation" onClose={onClose}>
      <form onSubmit={start}>
        <PeoplePicker chosen={people} onChange={setPeople} without={[state.person]} />
        {people.length > 1 && <label className="cn-form">Name of the group (optional) <input className="settings-input ui-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>}
        {error && <p className="cn-error" role="alert">{error}</p>}
        <p className="cn-hint">Only the people in it can read it, administrators neither.</p>
        <footer className="ui-dialog-footer"><button type="button" className="bl-btn" onClick={onClose}>Cancel</button><button type="submit" className="bl-btn bl-btn--primary" disabled={!people.length}>Start</button></footer>
      </form>
    </Modal>
  );
}

export function NewChannel({ onClose }) {
  const { client, show } = useConnect();
  const { me, meta } = useConnectState();
  const scopes = me?.is_admin ? meta?.scopes || [] : scopesWith(me, 'post');
  const announcers = scopesWith(me, 'broadcast');
  const [form, setForm] = useState({ kind: 'public', name: '', topic: '', scope: scopes[0] || '' });
  const [error, setError] = useState('');
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });
  const mayAnnounce = me?.is_admin || announcers.includes(form.scope);
  const create = async (e) => {
    e.preventDefault();
    try { const c = await client.createChannel({ ...form, scope: form.scope || null }); show(c.id); onClose(); } catch (x) { setError(x.message); }
  };
  return (
    <Modal title="New channel" onClose={onClose}>
      <form className="cn-form" onSubmit={create}>
        <label>Name <input className="settings-input ui-input" data-autofocus required maxLength={80} {...field('name')} /></label>
        <label>Topic <input className="settings-input ui-input" maxLength={500} {...field('topic')} /></label>
        <label>Beamline
          <select {...field('scope')}>{scopes.map((s) => <option key={s} value={s}>{s.toUpperCase()}</option>)}{me?.is_admin && <option value="">The whole facility</option>}</select>
        </label>
        <label>Who reads it
          <select {...field('kind')}>
            <option value="public">Everybody of the beamline</option>
            <option value="restricted">Its members; the others see that it exists</option>
            <option value="private">Its members; nobody else knows of it</option>
            {mayAnnounce && <option value="announcement">Everybody; only publishers write</option>}
            {me?.is_admin && <option value="feed">Everybody; services write, people reply</option>}
          </select>
        </label>
        {error && <p className="cn-error" role="alert">{error}</p>}
        <footer className="ui-dialog-footer"><button type="button" className="bl-btn" onClick={onClose}>Cancel</button><button type="submit" className="bl-btn bl-btn--primary" disabled={!form.name.trim()}>Create</button></footer>
      </form>
    </Modal>
  );
}
