// GitHub Pages serves static data files. Give every dashboard anchor its native
// destination, including URLs supplied by the research snapshot at runtime.
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from 'react/jsx-runtime';
import { staticDownloadPath } from '../../lib/download-files.ts';

function anchorProps(type, props) {
  if (type !== 'a' || typeof props.href !== 'string') return props;
  if (props.href.startsWith('/api/download?')) {
    const key = new URLSearchParams(props.href.split('?')[1]).get('file') ?? 'snapshot';
    const href = staticDownloadPath(key);
    if (!href) throw new Error('Unpublished research download: ' + key);
    return { ...props, href, download: true };
  }
  if (props.href === '/api/brief') return { ...props, href: 'decision-brief.html', download: true };
  if (props.href === '/horizon-source.zip') return { ...props, href: 'horizon-source.zip', download: true };
  return props;
}

export { Fragment };
export const jsx = (type, props, key) => reactJsx(type, anchorProps(type, props), key);
export const jsxs = (type, props, key) => reactJsxs(type, anchorProps(type, props), key);
