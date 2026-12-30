/**
 * Dialogs and toasts for the whole app, in place of alert / confirm / prompt.
 *
 *   const { confirm, prompt, choose, toast } = useDialogs();
 *   if (!await confirm({ title: 'Delete pod?', message: name, action: 'Delete', danger: true })) return;
 *   const message = await prompt({ title: 'Commit message', value: 'Update layout' });   // null = cancelled
 *   const pick = await choose({ title, options: [{ value, label, detail, danger }] });    // null = cancelled
 *   toast('Layout saved');  toast(error.message, 'error');
 *
 * They are native <dialog> elements: the browser keeps focus inside, closes on
 * Escape and gives the focus back.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';

const DialogContext = createContext(null);

/** Outside a provider (a widget rendered alone, a test) fall back to the browser's own dialogs. */
const NATIVE = {
  confirm: async ({ title, message }) => window.confirm([title, message].filter(Boolean).join('\n\n')),
  prompt: async ({ title, message, value }) => window.prompt([title, message].filter(Boolean).join('\n\n'), value || ''),
  choose: async ({ title, options }) => {
    const n = window.prompt(`${title}\n\n${options.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`);
    return options[Number(n) - 1]?.value ?? null;
  },
  toast: (message) => console.info(message),
};

export const useDialogs = () => useContext(DialogContext) || NATIVE;

/** A modal window. `onClose` runs on Escape, on the close button and on a click outside. */
export function Modal({ title, onClose, children, footer, wide = false, className = '' }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el.open) el.showModal();
    // A dialog starts on its first button, which is Close: go where the dialog asks for (autoFocus comes too early).
    const first = el.querySelector('[data-autofocus]');
    if (/^(text|search|textarea)$/.test(first?.type)) first.setSelectionRange(first.value.length, first.value.length);
    first?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`ui-dialog${wide ? ' ui-dialog--wide' : ''} ${className}`}
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="ui-dialog-box">
        <header className="ui-dialog-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="ui-icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>
        <div className="ui-dialog-body">{children}</div>
        {footer && <footer className="ui-dialog-footer">{footer}</footer>}
      </div>
    </dialog>
  );
}

function Question({ q, onDone }) {
  const [value, setValue] = useState(q.value || '');
  const inputId = useId();
  const cancelled = q.kind === 'confirm' ? false : null;
  const close = () => onDone(cancelled);
  if (q.kind === 'choose') {
    return (
      <Modal title={q.title} onClose={close}
        footer={<button type="button" className="bl-btn" onClick={close}>Cancel</button>}>
        {q.message && <p className="ui-dialog-message">{q.message}</p>}
        <div className="ui-choices">
          {q.options.map(o => (
            <button type="button" key={String(o.value)} className={`ui-choice${o.danger ? ' ui-choice--danger' : ''}`} onClick={() => onDone(o.value)}>
              <span>{o.label}</span>
              {o.detail && <small>{o.detail}</small>}
            </button>
          ))}
        </div>
      </Modal>
    );
  }
  const submit = (e) => {
    e.preventDefault();
    if (q.kind === 'confirm') onDone(true);
    else if (value.trim() || q.allowEmpty) onDone(value.trim());
  };
  return (
    <Modal title={q.title} onClose={close}>
      <form onSubmit={submit}>
        {q.message && <p className="ui-dialog-message">{q.message}</p>}
        {q.kind === 'prompt' && (
          <>
            {q.label && <label htmlFor={inputId} className="ui-label">{q.label}</label>}
            <input id={inputId} type={q.type || 'text'} className="settings-input ui-input" data-autofocus value={value} aria-label={q.label ? undefined : q.title}
              placeholder={q.placeholder} onChange={e => setValue(e.target.value)} onFocus={e => e.target.select()} />
          </>
        )}
        <footer className="ui-dialog-footer">
          {/* A dangerous action starts with the focus on Cancel, so Enter does not run it. */}
          <button type="button" className="bl-btn" onClick={close} data-autofocus={(q.kind === 'confirm' && q.danger) || undefined}>Cancel</button>
          <button type="submit" className={`bl-btn ${q.danger ? 'ui-btn--danger' : 'bl-btn--primary'}`}
            data-autofocus={(q.kind === 'confirm' && !q.danger) || undefined} disabled={q.kind === 'prompt' && !q.allowEmpty && !value.trim()}>
            {q.action || 'OK'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

const TOAST_ICON = { success: CircleCheck, error: CircleAlert, warning: TriangleAlert, info: Info };
const TOAST_MS = { success: 4000, info: 5000, warning: 9000, error: 12000 };

export function DialogProvider({ children }) {
  const [queue, setQueue] = useState([]);
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);

  const ask = useCallback((kind, options) => new Promise((resolve) => {
    setQueue(q => [...q, { ...options, kind, id: nextId.current++, resolve }]);
  }), []);
  const dismiss = useCallback((id) => setToasts(t => t.filter(x => x.id !== id)), []);
  const toast = useCallback((message, kind = 'success') => {
    const id = nextId.current++;
    setToasts(t => [...t.filter(x => x.message !== String(message)).slice(-3), { id, message: String(message), kind }]);
    setTimeout(() => dismiss(id), TOAST_MS[kind] || 5000);
  }, [dismiss]);
  const api = useMemo(() => ({
    confirm: (o) => ask('confirm', o), prompt: (o) => ask('prompt', o), choose: (o) => ask('choose', o), toast,
  }), [ask, toast]);

  const current = queue[0];
  return (
    <DialogContext.Provider value={api}>
      {children}
      {current && (
        <Question key={current.id} q={current} onDone={(value) => { setQueue(q => q.slice(1)); current.resolve(value); }} />
      )}
      <div className="ui-toasts" role="status" aria-live="polite">
        {toasts.map((t) => {
          const Icon = TOAST_ICON[t.kind] || Info;
          return (
            <div key={t.id} className={`ui-toast ui-toast--${t.kind}`}>
              <Icon size={18} aria-hidden="true" />
              <span>{t.message}</span>
              <button type="button" className="ui-icon-btn" onClick={() => dismiss(t.id)} aria-label="Dismiss"><X size={14} /></button>
            </div>
          );
        })}
      </div>
    </DialogContext.Provider>
  );
}
