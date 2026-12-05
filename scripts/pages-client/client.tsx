import {createRoot, hydrateRoot} from 'react-dom/client';
import Dashboard from '../../app/dashboard';
import '../../app/globals.css';
import type {Snapshot} from '../../lib/types';

async function openDashboard() {
  const response = await fetch('./data/snapshot.json', {cache: 'no-cache'});
  if (!response.ok) throw new Error('Research snapshot returned ' + response.status);
  const snapshot: Snapshot = await response.json();
  if (!snapshot.latest || !snapshot.model || !snapshot.meta?.generatedAt) {
    throw new Error('Missing research data');
  }
  const app = <Dashboard initialData={snapshot} scheduled/>;
  const container = document.getElementById('horizon')!;
  if (container.dataset.vintage === snapshot.meta.generatedAt) {
    hydrateRoot(container, app);
  } else {
    createRoot(container).render(app);
  }
}

openDashboard().catch(() => {
  const status = document.getElementById('load-status')!;
  status.hidden = false;
  status.textContent = 'The interactive data could not load. The published overview is shown below. ';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Reload data';
  retry.onclick = () => location.reload();
  status.appendChild(retry);
});
