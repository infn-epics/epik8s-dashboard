import { useCameraPvs } from '../hooks/usePv';
import { WriteButton } from './common/WriteControls.jsx';
import { useWriteAccess } from '../context/writeAccess.js';

export default function CameraControls({ client, pvPrefix }) {
  const { acquire, acquireTime, gain } = useCameraPvs(client, pvPrefix);

  const isAcquiring = acquire?.value === 1 || acquire?.value === 'Acquire';

  const toggleAcquire = () => {
    if (!pvPrefix || !client) return;
    const newVal = isAcquiring ? 0 : 1;
    console.log(`[PVWS] Write ${pvPrefix}:Acquire = ${newVal}`);
    client.put(`${pvPrefix}:Acquire`, newVal);
  };

  const setExposure = (e) => {
    const val = parseFloat(e.target.value);
    if (!isNaN(val) && pvPrefix && client) {
      console.log(`[PVWS] Write ${pvPrefix}:AcquireTime = ${val}`);
      client.put(`${pvPrefix}:AcquireTime`, val);
    }
  };

  const setGain = (e) => {
    const val = parseFloat(e.target.value);
    if (!isNaN(val) && pvPrefix && client) {
      console.log(`[PVWS] Write ${pvPrefix}:Gain = ${val}`);
      client.put(`${pvPrefix}:Gain`, val);
    }
  };

  const { allowed, reason } = useWriteAccess();
  const exposureVal = acquireTime?.value ?? 1;
  const gainVal = gain?.value ?? 0;

  return (
    <div className="camera-controls">
      <WriteButton
        className={`acquire-btn ${isAcquiring ? 'active' : ''}`}
        onClick={toggleAcquire}
        title={isAcquiring ? 'Stop acquisition' : 'Start acquisition'}
      >
        {isAcquiring ? '⏹ Stop' : '▶ Start'}
      </WriteButton>

      <label className="control-row">
        <span>Exposure</span>
        <input
          type="range"
          disabled={!allowed}
          title={reason || undefined}
          min="0.001"
          max="10"
          step="0.001"
          value={exposureVal}
          onChange={setExposure}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        />
        <span className="control-value">{Number(exposureVal).toFixed(3)}s</span>
      </label>

      <label className="control-row">
        <span>Gain</span>
        <input
          type="range"
          disabled={!allowed}
          title={reason || undefined}
          min="0"
          max="500"
          step="1"
          value={gainVal}
          onChange={setGain}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        />
        <span className="control-value">{Number(gainVal).toFixed(0)}</span>
      </label>
    </div>
  );
}
