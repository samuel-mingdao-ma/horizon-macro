import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';

// Each forecast in a study repeats the same long list of column names.
// Emit those names once per table, then restore ordinary objects for the dashboard.
function encode(value) {
  if (Array.isArray(value)) {
    if (value.length >= 8 && value[0] && typeof value[0] === 'object' && !Array.isArray(value[0])) {
      const keys=Object.keys(value[0]);
      const signature=JSON.stringify(keys);
      if (keys.length && value.every(row=>row && !Array.isArray(row) && typeof row==='object' &&
          JSON.stringify(Object.keys(row))===signature)) {
        const rows=value.map(row=>'['+keys.map(key=>encode(row[key])).join(',')+']');
        return 'records('+signature+',['+rows.join(',')+'])';
      }
    }
    return '['+value.map(encode).join(',')+']';
  }
  if (value!==null && typeof value==='object') {
    return '{'+Object.entries(value).map(([key,v])=>(key==='__proto__'?'["__proto__"]':JSON.stringify(key))+':'+encode(v)).join(',')+'}';
  }
  return JSON.stringify(value);
}

export function researchModule(snapshot) {
  const decoder = `function records(keys, rows) {
    return rows.map(values => Object.fromEntries(keys.map((key, index) => [key, values[index]])));
  }`;
  return decoder + '\nexport default ' + encode(snapshot) + ';\n';
}

export function compactResearch(root) {
  const dashboard=resolve(root,'app/live-dashboard.tsx'), source=resolve(root,'data/snapshot.json');
  const id='\0horizon-dashboard-research.js';
  return {
    name:'compact-dashboard-research',
    enforce:'pre',
    apply:'build',
    resolveId(request,importer) {
      if (importer?.split('?')[0]===dashboard && request==='../data/snapshot.json') return id;
    },
    async load(resolved) {
      if (resolved!==id) return;
      this.addWatchFile(source);
      return researchModule(JSON.parse(await readFile(source,'utf8')));
    },
  };
}
