import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';
import { SETTINGS_EVENT } from '../services/accountSync.js';
import { MODEL_EVENT, NOBODY, chooseModel, chosenModel } from '../services/aiModel.js';

const EVENTS = [MODEL_EVENT, SETTINGS_EVENT, 'storage'];

/** [chosen model or '', choose] of the person logged in, also when chosen in another part of the page or another window. */
export function useAiModel() {
  const { user } = useAuth();
  const person = user?.login || NOBODY;
  const [chosen, setChosen] = useState(() => chosenModel(person));
  useEffect(() => {
    const read = () => setChosen(chosenModel(person));
    read();
    for (const e of EVENTS) window.addEventListener(e, read);
    return () => { for (const e of EVENTS) window.removeEventListener(e, read); };
  }, [person]);
  const choose = useCallback((model) => { setChosen(model); chooseModel(model, person); }, [person]);
  return [chosen, choose];
}
