const oldPaths = ['/guide', '/legacy', '/security-portal', '/tools'];
if (oldPaths.some((path) => window.location.pathname === path || window.location.pathname.startsWith(`${path}/`))) {
  window.history.replaceState({}, '', `/${window.location.search}${window.location.hash}`);
}
void import('./LegacyEntry');
