/** What the assistant wants to know: choose an answer or write one, then send them together. */
import { useId, useState } from 'react';
import { Send } from 'lucide-react';

/** The answers as one message, or '' when there is none. */
export const answersText = (questions, answers) => questions.map((q, i) => ((answers[i] || '').trim() ? `${q.text} → ${answers[i].trim()}` : '')).filter(Boolean).join('\n');

export default function Questions({ questions, busy, onSend }) {
  const id = useId();
  const [answers, setAnswers] = useState({});
  const set = (i, text) => setAnswers((a) => ({ ...a, [i]: text }));
  const text = answersText(questions, answers);
  return (
    <form className="sio-questions" onSubmit={(e) => { e.preventDefault(); if (text && !busy) onSend(text); }}>
      {questions.map((q, i) => (
        <fieldset key={q.text}>
          <legend id={`${id}-${i}`}>{q.text}</legend>
          {q.options.length > 0 && <div className="sio-options">{q.options.map((o) => <button key={o} type="button" className="ui-choice" aria-pressed={answers[i] === o} disabled={busy} onClick={() => set(i, answers[i] === o ? '' : o)}>{o}</button>)}</div>}
          <input className="search-input" aria-labelledby={`${id}-${i}`} placeholder={q.options.length ? 'Or write another answer' : 'Your answer'} value={q.options.includes(answers[i]) ? '' : answers[i] || ''} disabled={busy} maxLength={1000} onChange={(e) => set(i, e.target.value)} />
        </fieldset>
      ))}
      <button type="submit" className="bl-btn bl-btn--primary" disabled={busy || !text}><Send size={14} aria-hidden="true" /> Send answers</button>
    </form>
  );
}
