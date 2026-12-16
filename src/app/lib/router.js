// Tiny hash router. Hash routing keeps the PWA working from any static host and from
// file:// during a demo, with no server rewrites.

import { useEffect, useState } from 'react';

export function currentPath() {
  if (typeof window === 'undefined') return '/';
  const raw = window.location.hash.replace(/^#/, '');
  return raw || '/';
}

export function navigate(to, { replace = false } = {}) {
  const target = `#${to.startsWith('/') ? to : `/${to}`}`;
  if (replace) {
    window.history.replaceState(null, '', target);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else if (window.location.hash !== target) {
    window.location.hash = target;
  }
}

export function parseRoute(path = currentPath()) {
  const clean = path.split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  if (!parts.length) return { name: 'home', param: null };
  if (parts[0] === 'customers') return { name: 'customers', param: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'ask') return { name: 'ask', param: null };
  if (parts[0] === 'reports') return { name: 'reports', param: null };
  if (parts[0] === 'audit') return { name: 'audit', param: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'disputes') return { name: 'disputes', param: null };
  if (parts[0] === 'notifications') return { name: 'notifications', param: null };
  if (parts[0] === 'settings') return { name: 'settings', param: null };
  if (parts[0] === 'chotu') return { name: 'chotu', param: null };
  if (parts[0] === 'statement') return { name: 'statement', param: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'bahi') return { name: 'bahi', param: null };
  if (parts[0] === 'khata') return { name: 'khata', param: parts[1] ? decodeURIComponent(parts[1]) : null };
  if (parts[0] === 'preview') return { name: 'preview', param: parts[1] ? decodeURIComponent(parts[1]) : null };
  return { name: 'home', param: null };
}

export function useRoute() {
  const [path, setPath] = useState(currentPath);
  useEffect(() => {
    const onChange = () => setPath(currentPath());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return { path, ...parseRoute(path) };
}

export const routeHref = (to) => `#${to.startsWith('/') ? to : `/${to}`}`;
