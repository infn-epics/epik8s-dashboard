/** Settings: the AI model of the person, for ARGUS and every assistant. */
import { useEffect, useState } from 'react';
import { useVoice } from '../../context/VoiceContext.jsx';
import { useAiModel } from '../../hooks/useAiModel.js';
import { modelInUse } from '../../services/aiModel.js';
import { aiStatus } from '../../services/opiApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import AiModelSelect from './AiModelSelect.jsx';

export default function AiModelSettings() {
  const { enabled, models: voice } = useVoice();
  const { isAuthenticated } = useAuth();
  const [chosen] = useAiModel();
  const [desk, setDesk] = useState(null);
  useEffect(() => {
    let on = true;
    aiStatus().then((s) => on && setDesk(s), (e) => on && setDesk({ enabled: false, reason: e.message, models: [] }));
    return () => { on = false; };
  }, [isAuthenticated]);
  const spoken = enabled ? voice.map((m) => m.id) : [];
  const models = [...new Set([...(desk?.models || []), ...spoken])];
  const gone = chosen && models.length > 0 && !models.includes(chosen);
  return (
    <section className="settings-section" id="ai-model">
      <h3 className="settings-section-title">AI model</h3>
      <p className="settings-section-desc">
        Used by ARGUS and by the assistants for displays, dashboards, soft IOCs, logbook and Save &amp; Restore. The list is what
        the AI server offers now. Your choice is remembered for you.
      </p>
      {models.length > 1 && <div className="settings-field"><label className="settings-label" htmlFor="ai-model-choice">Model</label><AiModelSelect id="ai-model-choice" className="settings-input" models={models} /></div>}
      {models.length === 1 && <p className="settings-section-desc">Only one model is offered: {models[0]}.</p>}
      {gone && <span className="settings-hint">{chosen}, which you chose, is no longer offered. {modelInUse(models, chosen)} answers instead.</span>}
      {desk && !desk.enabled && <span className="settings-hint">{enabled ? 'Only ARGUS uses it for now. ' : ''}The other assistants are off: {desk.reason}.</span>}
    </section>
  );
}
