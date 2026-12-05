import {rm} from 'node:fs/promises';

// The worker serves /data/snapshot.json from its bundled copy. Keep the public
// source file in GitHub for the scheduled refresh, and omit its duplicate from the build.
await rm(new URL('../dist/client/data/snapshot.json', import.meta.url), {force: true});
