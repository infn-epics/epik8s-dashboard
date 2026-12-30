import { useEffect, useState } from 'react';
import { Paperclip, X } from 'lucide-react';

function Picture({ file }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return src ? <a href={src} target="_blank" rel="noopener noreferrer" title="Look at it in full size"><img src={src} alt={`Picture ${file.name}`} /></a> : null;
}

/** The files that go with an entry or a ticket, pictures shown, so that nothing is sent unseen. */
export default function FilePictures({ files, onRemove }) {
  if (!files.length) return null;
  return (
    <ul className="ui-files">
      {files.map((f) => (
        <li key={f.name}>
          {/^image\/(png|jpeg|gif|webp)$/.test(f.type) && <Picture file={f} />}
          <span><Paperclip size={13} aria-hidden="true" /> {f.name} <small>{Math.ceil(f.size / 1024)} kB</small>
            <button type="button" className="ui-icon-btn" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => onRemove(f)}><X size={14} /></button></span>
        </li>
      ))}
    </ul>
  );
}
