import { Modal } from '../../ui/Dialogs.jsx';

const PLACED_BY = {
  survey: 'New elements are placed from the survey coordinates in the model.',
  s: 'New elements are placed by their position s along the beam.',
  order: 'The model has no positions: new elements are placed in beam order.',
};

function Names({ title, ids }) {
  if (!ids.length) return null;
  return (
    <details className="bll-import-names">
      <summary>{title} ({ids.length})</summary>
      <p>{ids.join(', ')}</p>
    </details>
  );
}

/** What a beam model import would do, before anything on the canvas changes. */
export default function ImportPreview({ name, fresh, merged, currentLayout, onNew, onMerge, onCancel }) {
  const shown = merged || fresh;
  const { summary, warnings, mode } = shown;
  // Updating is the likely wish only when the model is mostly about what is drawn already.
  const related = merged && summary.kept > summary.removed.length;
  return (
    <Modal title={`Import beam model: ${name}`} onClose={onCancel} footer={(
      <>
        <button type="button" className="bl-btn" onClick={onCancel}>Cancel</button>
        <button type="button" className={`bl-btn${related ? '' : ' bl-btn--primary'}`} onClick={onNew}>Import as new layout</button>
        {merged && <button type="button" className={`bl-btn${related ? ' bl-btn--primary' : ''}`} onClick={onMerge}>Update “{currentLayout}”</button>}
      </>
    )}>
      <dl className="bll-import-facts">
        <div><dt>Components</dt><dd>{summary.components}</dd></div>
        <div><dt>Beam paths</dt><dd>{summary.paths}</dd></div>
        <div><dt>Links</dt><dd>{summary.links}</dd></div>
        {summary.undrawn > 0 && <div><dt>Not drawn</dt><dd>{summary.undrawn}</dd></div>}
      </dl>
      {merged && (
        <p>
          Updating “{currentLayout}” keeps the place and look of {summary.kept} elements, adds {summary.added.length} and
          removes {summary.removed.length}.
        </p>
      )}
      <p>{PLACED_BY[mode]}</p>
      {summary.undrawn > 0 && <p>Drifts, markers, girders and fiducials are not drawn. They stay in the model and are exported again.</p>}
      {merged && <Names title="Added" ids={summary.added} />}
      {merged && <Names title="Removed" ids={summary.removed} />}
      {warnings.length > 0 && <Names title="Warnings" ids={warnings} />}
    </Modal>
  );
}
