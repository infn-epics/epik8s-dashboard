import WidgetFrame from '../../widgets/WidgetFrame.jsx';
import { deviceToWidgetType, getWidgetComponent } from '../../widgets/registry.js';
import { deviceToWidgetConfig } from '../../models/dashboard.js';
import { Modal } from '../ui/Dialogs.jsx';

/** All values of one or more devices, in a dialog over the page. */
export default function DeviceDialog({ devices, client, onClose }) {
  return (
    <Modal wide title={devices.length === 1 ? devices[0].name : `${devices.length} devices`} onClose={onClose}>
      <div className="bll-detail-devices">
        {devices.map((device) => {
          const type = deviceToWidgetType(device);
          const Component = getWidgetComponent(type, device);
          const config = { ...deviceToWidgetConfig(device), viewMode: 'detail' };
          return (
            <section key={device.id} className="bll-detail-device-section">
              {devices.length > 1 && <h3 className="bll-detail-device-title">{device.name}</h3>}
              <WidgetFrame widget={{ id: `detail-${device.id}`, type, config }} editMode={false} client={client}>
                <Component config={config} client={client} />
              </WidgetFrame>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
