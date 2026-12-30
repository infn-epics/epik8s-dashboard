import { useAiModel } from '../../hooks/useAiModel.js';
import { modelInUse } from '../../services/aiModel.js';

/** The person's AI model, among those on offer. Nothing to see while there is no choice. */
export default function AiModelSelect({ models, id, label = 'AI model', className = 'search-input' }) {
  const [chosen, choose] = useAiModel();
  if (!(models?.length > 1)) return null;
  return (
    <select id={id} className={className} aria-label={id ? undefined : label} title="Used by all assistants, and remembered for you" value={modelInUse(models, chosen)} onChange={(e) => choose(e.target.value)}>
      {models.map((m) => <option key={m}>{m}</option>)}
    </select>
  );
}
