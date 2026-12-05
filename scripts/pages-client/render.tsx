import {renderToString} from 'react-dom/server';
import Dashboard from '../../app/dashboard';
import type {Snapshot} from '../../lib/types';

export function renderDashboard(snapshot: Snapshot) {
  return renderToString(<Dashboard initialData={snapshot} scheduled/>);
}
