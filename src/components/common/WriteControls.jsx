/** Buttons and lists that write PVs: off, with the reason, for who may not control devices. */
import { useWriteAccess } from '../../context/writeAccess.js';

export function WriteButton({ disabled, title, className = '', children, ...rest }) {
  const { allowed, reason } = useWriteAccess();
  return <button type="button" {...rest} className={allowed ? className : `${className} write-off`} disabled={disabled || !allowed} title={allowed ? title : reason}>{children}</button>;
}

export function WriteSelect({ disabled, title, children, ...rest }) {
  const { allowed, reason } = useWriteAccess();
  return <select {...rest} disabled={disabled || !allowed} title={allowed ? title : reason}>{children}</select>;
}
