import { configureSite, applyPageMetadata, loadMachine } from './site.js';
try {
  configureSite(await loadMachine());
} catch { /* Keep the original copy when data is unavailable. */ }
const page = location.pathname.split('/').pop()?.replace('.html', '') || 'index';
applyPageMetadata(page);
