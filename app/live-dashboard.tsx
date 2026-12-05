'use client';

import Dashboard from './dashboard';
import bundledResearch from '../data/snapshot.json';
import type {Snapshot} from '../lib/types';

export default function LiveDashboard() {
  return <Dashboard initialData={bundledResearch as unknown as Snapshot}/>;
}
