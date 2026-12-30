import { useEffect, useRef, useState } from 'react';
import { Modal } from '../ui/Dialogs.jsx';
import { logbookChoices, logbookStatus } from '../../services/logbookApi.js';
import Composer from './Composer.jsx';
import '../../styles/opi.css';
import '../../styles/tools.css';

/** A logbook entry written over the present page, which stays as it is. `start` as for Composer. */
export default function LogbookDialog({ start, onClose }) {
  const [ready, setReady] = useState(null); // { choices, ai }
  const [error, setError] = useState('');
  const cancel = useRef(null);
  useEffect(() => {
    let current = true;
    Promise.all([logbookChoices(), logbookStatus()]).then(([choices, { ai }]) => { if (current) setReady({ choices, ai }); }, (e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, []);
  return (
    <Modal title="New logbook entry" wide onClose={() => (cancel.current || onClose)()}>
      {error && <p className="opib-bad" role="alert">{error}</p>}
      {!ready && !error && <p>Reading the logbooks…</p>}
      {ready && <Composer inDialog choices={ready.choices} ai={ready.ai} start={start} cancelRef={cancel} onCancel={onClose} onStored={onClose} />}
    </Modal>
  );
}
