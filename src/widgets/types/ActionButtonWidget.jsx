import { useDialogs } from '../../components/ui/Dialogs.jsx';
import { WriteButton } from '../../components/common/WriteControls.jsx';

/**
 * ActionButtonWidget — Write a fixed value to a PV on click.
 * Phoebus equivalent: Action Button
 *
 * Config: { pv_name, label, value, confirm, confirm_message, foreground, background, fontSize }
 */
export default function ActionButtonWidget({ config, client }) {
  const { confirm } = useDialogs();
  const execute = async () => {
    if (!client || !config.pv_name) return;
    if (config.confirm) {
      if (!await confirm({ title: config.confirm_message || 'Are you sure?', message: `${config.pv_name} = ${config.value}`, action: config.label || 'Write' })) return;
    }
    const v = isNaN(Number(config.value)) ? config.value : Number(config.value);
    client.put(config.pv_name, v);
  };

  const style = {
    fontSize: config.fontSize ? `${config.fontSize}px` : undefined,
    color: config.foreground || undefined,
    background: config.background || undefined,
  };

  return (
    <div className="phoebus-action-button">
      <WriteButton className="action-btn" onClick={execute} style={style}>
        {config.label || 'Execute'}
      </WriteButton>
    </div>
  );
}
