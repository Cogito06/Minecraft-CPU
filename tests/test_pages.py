"""Check static URLs as a case-sensitive host would, without starting a server."""
import json
import posixpath
import re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

SITE = Path(__file__).resolve().parents[1]


class HTMLReferences(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ('href', 'src') and value:
                self.references.append((self.getpos()[0], value))


def references():
    """Inventory HTML attributes, module imports, CSS URLs and JS resource strings.

    Fetches and hrefs in these JS files resolve against the root HTML document;
    module imports and CSS URLs resolve against their own source file.
    """
    for path in sorted(SITE.rglob('*')):
        if '.git' in path.parts or path.suffix not in ('.html', '.js', '.css'):
            continue
        source = path.relative_to(SITE).as_posix()
        text = path.read_text(encoding='utf-8')
        if path.suffix == '.html':
            parser = HTMLReferences()
            parser.feed(text)
            for line, url in parser.references:
                yield source, line, posixpath.dirname(source), url
        if path.suffix == '.js':
            for match in re.finditer(r'''(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]''', text):
                yield source, text.count('\n', 0, match.start()) + 1, posixpath.dirname(source), match[1]
            # Pick complete path strings; prose, shader text and computed images
            # are deliberately excluded. Import paths were handled above.
            for match in re.finditer(r'''["'`]((?:\$\{base\})?(?:/?(?:data|models)/|/?(?:index|part|milestone)\.html)[^"'`\s<>]*)["'`]''', text):
                yield source, text.count('\n', 0, match.start()) + 1, '', match[1].replace('${base}', '')
        if path.suffix == '.css':
            for match in re.finditer(r'''url\(\s*['"]?([^\s'"()]+)['"]?\s*\)''', text):
                yield source, text.count('\n', 0, match.start()) + 1, posixpath.dirname(source), match[1]


def expanded_urls(url):
    machine = json.loads((SITE / 'data/machine.json').read_text(encoding='utf-8'))
    index = json.loads((SITE / 'data/index.json').read_text(encoding='utf-8'))['slots']
    if '${' not in url:
        return [url]
    if url.startswith('data/milestones/') or 'goal=' in url:
        ids = [g['id'] for g in machine['goals']]
    else:
        ids = [s['id'] for s in machine['slots']]
    result = []
    for item in ids:
        kind = next((key for prefix, key in (
            ('models/', 'model'), ('data/judge/', 'judge'), ('data/reports/', 'report')
        ) if url.startswith(prefix)), None)
        if kind and not index[item][kind]:
            continue
        result.append(re.sub(r'\$\{[^}]+\}', item, url))
    return result


def exact_path(base, url):
    parsed = urlsplit(url)
    if parsed.scheme or parsed.netloc or not parsed.path:
        return None
    assert not parsed.path.startswith(('/', '\\')), f'Root-relative URL: {url}'
    relative = posixpath.normpath(posixpath.join(base, unquote(parsed.path)))
    assert relative != '..' and not relative.startswith('../'), url
    current = SITE
    for part in relative.split('/'):
        assert current.is_dir(), relative
        assert part in {p.name for p in current.iterdir()}, f'Missing or wrong case: {relative}'
        current /= part
    assert current.is_file(), relative
    return relative


def test_page_references_have_exact_case_and_relative_paths():
    for source, line, base, url in references():
        for expanded in expanded_urls(url):
            try:
                exact_path(base, expanded)
            except AssertionError as exc:
                raise AssertionError(f'{source}:{line}: {expanded}: {exc}') from exc


def test_resource_index_matches_files_and_ids():
    machine = json.loads((SITE / 'data/machine.json').read_text(encoding='utf-8'))
    index = json.loads((SITE / 'data/index.json').read_text(encoding='utf-8'))['slots']
    assert set(index) == {s['id'] for s in machine['slots']}
    for sid, entry in index.items():
        for key, template in (
            ('judge', 'data/judge/{}.json'), ('model', 'models/{}.schem'),
            ('report', 'data/reports/{}.json')
        ):
            relative = template.format(sid)
            assert isinstance(entry[key], bool)
            assert (SITE / relative).is_file() == entry[key], relative
            if entry[key]:
                exact_path('', relative)
    for goal in machine['goals']:
        exact_path('', f'data/milestones/{goal["id"]}.json')


def test_nojekyll_marker_is_empty():
    assert (SITE / '.nojekyll').read_bytes() == b''


def test_static_module_count_matches_the_module_list():
    # Crawlers and the no-script fallback read the numeral written in the HTML;
    # scripts replace it from machine.json. Both must say the same.
    digits = '零一二三四五六七八九'
    n = len(json.loads((SITE / 'data/machine.json').read_text(encoding='utf-8'))['slots'])
    word = digits[n] if n < 10 else f"{digits[n // 10] if n >= 20 else ''}十{digits[n % 10] if n % 10 else ''}"
    for page in ('index.html', 'part.html', 'milestone.html'):
        html = (SITE / page).read_text(encoding='utf-8')
        counts = re.findall(r'(?<![一-鿿])([零一二三四五六七八九十]+)(?:</span>)?个模块', html)
        assert counts and set(counts) == {word}, (page, counts)
