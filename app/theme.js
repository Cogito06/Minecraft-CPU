// Light (day) is the default look; ?theme=dark or the moon button in the nav
// switches to the night version, remembered on this device.
const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('theme') : null;
let saved = null;
try { if (q) localStorage.setItem('mc-theme', q === 'dark' ? 'dark' : 'day'); saved = localStorage.getItem('mc-theme'); } catch { /* private mode */ }
export const DAY = (q || saved) !== 'dark';
if (typeof document !== 'undefined') document.documentElement.dataset.theme = DAY ? 'day' : 'dark';
export function wireThemeToggle() {
  const b = document.getElementById('themeToggle'); if (!b) return;
  b.setAttribute('aria-label', DAY ? '切换到深色' : '切换到浅色');
  b.innerHTML = DAY
    ? '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10.5 1.6A6.6 6.6 0 1 0 14.4 10 5.4 5.4 0 0 1 10.5 1.6z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="3.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.4"><path d="M8 .8v2.2M8 13v2.2M.8 8H3M13 8h2.2M2.9 2.9l1.6 1.6M11.5 11.5l1.6 1.6M2.9 13.1l1.6-1.6M11.5 4.5l1.6-1.6"/></g></svg>';
  b.addEventListener('click', () => {
    try { localStorage.setItem('mc-theme', DAY ? 'dark' : 'day'); } catch { /* ignore */ }
    const u = new URL(location.href); u.searchParams.delete('theme'); location.href = u.toString();
  });
}

// layout variant for comparison: ?hero=band puts the landscape in a wide picture above a paper title block
if (new URLSearchParams(location.search).get('hero') === 'band') document.body?.classList.add('hero-band');
wireThemeToggle();

// the home page nav starts see-through over the hero; once the page scrolls it gets
// its paper backing so the text underneath never shows through the links
{
  const nav = document.getElementById('topnav');
  if (nav && !nav.classList.contains('solid')) {
    const set = () => nav.classList.toggle('scrolled', scrollY > 40);
    addEventListener('scroll', set, { passive: true }); set();
  }
}
