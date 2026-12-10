"""A notebook grows one landscape per seven illustrated entries and one thematic painting per four weeks."""
import json
import secrets
from collections import defaultdict
from io import BytesIO
from itertools import accumulate
from math import ceil, sqrt
from pathlib import Path

from PIL import Image, ImageOps

BACKGROUND = Path(__file__).parent / 'static/assets/week-landscape.webp'
WEEK = 7
WEEKS = 4
MONTH = WEEK * WEEKS
MONTH_SIZE = (1800,1200)
# Normalized painting areas, matched to the sky, meadow and pond in the backdrop.
REGIONS = {'sky': (.05, .01, .95, .22), 'land': (.05, .35, .95, .82), 'water': (.06, .84, .68, .99)}


def initialize(c):
    if 'canvas_turn' not in {row['name'] for row in c.execute('PRAGMA table_info(diary_entries)')}:
        c.execute('ALTER TABLE diary_entries ADD COLUMN canvas_turn INTEGER')
    if 'canvas_zone' not in {row['name'] for row in c.execute('PRAGMA table_info(diary_segments)')}:
        c.execute('ALTER TABLE diary_segments ADD COLUMN canvas_zone TEXT')
    c.execute('CREATE UNIQUE INDEX IF NOT EXISTS diary_canvas_turn ON diary_entries(book,canvas_turn)')
    c.execute('''CREATE TABLE IF NOT EXISTS diary_canvases(
        book TEXT NOT NULL, cycle INTEGER NOT NULL, week INTEGER NOT NULL, turns INTEGER NOT NULL,
        image BLOB NOT NULL, PRIMARY KEY(book,cycle,week,turns))''')
    # Give existing finished diaries permanent positions in diary-date order on first use.
    old = c.execute("""SELECT id,book FROM diary_entries d WHERE status='done' AND canvas_turn IS NULL
        AND EXISTS(SELECT 1 FROM diary_segments s WHERE s.entry=d.id AND s.image IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM diary_segments s WHERE s.entry=d.id AND s.image IS NULL)
        ORDER BY book,day,created,rowid""").fetchall()
    for entry in old:
        assign_turn(c, entry['id'], entry['book'])

    if 'cycle' not in {row['name'] for row in c.execute('PRAGMA table_info(diary_reflections)')}:
        c.execute('ALTER TABLE diary_reflections ADD COLUMN cycle INTEGER')
    c.execute("CREATE UNIQUE INDEX IF NOT EXISTS diary_month ON diary_reflections(book,cycle) WHERE kind='month'")
    # Previously completed cycles can be remade on demand, without charging for a migration.
    for row in c.execute("""SELECT d.book,d.canvas_turn / ? AS cycle FROM diary_entries d
            WHERE d.canvas_turn % ?=0 AND NOT EXISTS (SELECT 1 FROM diary_reflections r
            WHERE r.book=d.book AND r.kind='month' AND r.cycle=d.canvas_turn / ?)""",
            (MONTH, MONTH, MONTH)).fetchall():
        create_month(c, row['book'], row['cycle'], 'queued')


def create_month(c, book, cycle, status):
    """Freeze source IDs by completion turn, including every segment of each of the 28 entries."""
    if c.execute("SELECT 1 FROM diary_reflections WHERE book=? AND cycle=? AND kind='month'", (book,cycle)).fetchone():
        return None
    groups = {}
    days = []
    for row in c.execute("""SELECT s.id,s.event,e.title,d.day FROM diary_entries d
            JOIN diary_segments s ON s.entry=d.id LEFT JOIN diary_events e ON e.id=s.event
            WHERE d.book=? AND d.canvas_turn BETWEEN ? AND ? AND s.image IS NOT NULL
            ORDER BY d.canvas_turn,s.ordinal""", (book, (cycle-1)*MONTH+1, cycle*MONTH)):
        group = groups.setdefault(row['event'], {'event': row['event'], 'title': row['title'] or '이야기', 'segments': []})
        group['segments'].append(row['id'])
        days.append(row['day'])
    key = secrets.token_hex(16)
    c.execute("""INSERT INTO diary_reflections
        (id,book,kind,cycle,first_day,last_day,size,cols,rows,status,run_id,sources)
        VALUES(?,?,'month',?,?,?,3,24,16,?,?,?)""",
        (key,book,cycle,min(days),max(days),status,secrets.token_hex(16),json.dumps(list(groups.values()),ensure_ascii=False)))
    return key


def assign_turn(c, key, book):
    turn = c.execute('SELECT COALESCE(MAX(canvas_turn),0)+1 FROM diary_entries WHERE book=?', (book,)).fetchone()[0]
    c.execute('UPDATE diary_entries SET canvas_turn=? WHERE id=?', (turn, key))
    return turn


def address(turn):
    cycle, offset = divmod(turn - 1, MONTH)
    week, day = divmod(offset, WEEK)
    return cycle + 1, week + 1, day + 1


def artwork_url(book, cycle, week, turns):
    return f'/api/journal/books/{book}/canvases/{cycle}/{week}/{turns}/image'


def album(c, book, last_turn):
    monthly = {r['cycle']: r for r in c.execute("""SELECT id,cycle,status,run_id,stage,error,plan
        FROM diary_reflections WHERE book=? AND kind='month'""", (book,))}
    months = []
    for start in range(0, last_turn, MONTH):
        cycle = start // MONTH + 1
        count = min(MONTH, last_turn - start)
        weeks = []
        for i in range(WEEKS):
            n = max(0, min(WEEK, count - i * WEEK))
            weeks.append({'week': i + 1, 'count': n, 'complete': n == WEEK,
                          'image': artwork_url(book, cycle, i + 1, n) if n else None})
        month = {'cycle':cycle, 'weeks':weeks, 'count':count, 'image':None, 'work':None, 'themes':[]}
        record = monthly.get(cycle)
        if record:
            month['work'] = {k:record[k] for k in ('id','run_id','stage','status','error')} | {'workflow':'month'}
            if record['status'] == 'ready':
                plan = json.loads(record['plan'])
                month.update(title=plan['title'],themes=plan['themes'],
                             image=f"/api/journal/reflections/{record['id']}/image")
        months.append(month)
    return months


def cells(n, region, size):
    left, top, right, bottom = region
    width, height = size
    span_x, span_y = (right - left) * width, (bottom - top) * height
    cols = min(n, max(1, round(sqrt(n * span_x / span_y))))
    rows = ceil(n / cols)
    dy = span_y / rows
    short_row, extra = divmod(n, rows)
    for row in range(rows):
        used = short_row + (row < extra)
        dx = span_x / used
        # A little depth across the meadow keeps feet at different heights.
        # Insets keep each silhouette entirely inside its own area.
        for col in range(used):
            depth = (0, .09, -.07, .04, -.04)[(col + row * 2) % 5]
            x = left * width + (col + .5 + depth / 2) * dx
            baseline = top * height + (row + .84 + depth) * dy
            scale = .90 + .10 * (row + 1) / rows + depth / 2
            yield x, baseline, (max(1, round(min(width * .235, dx * .85) * scale)),
                                max(1, round(min(height * .22, dy * .74) * scale)))


def paint_week(c, book, first, count):
    records = c.execute('''SELECT s.id,s.canvas_zone FROM diary_segments s JOIN diary_entries d ON d.id=s.entry
        WHERE d.book=? AND d.canvas_turn BETWEEN ? AND ? AND s.image IS NOT NULL
        ORDER BY d.canvas_turn,s.ordinal''', (book, first, first + count - 1))
    zones = defaultdict(list)
    for record in records:
        zones[record['canvas_zone'] or 'land'].append(record['id'])
    with Image.open(BACKGROUND) as background:
        canvas = background.convert('RGB')
    for zone, ids in zones.items():
        for key, position in zip(ids, cells(len(ids), REGIONS[zone], canvas.size)):
            paste_segment(c, canvas, key, position)
    return canvas


def paste_segment(c, canvas, key, position):
    x, baseline, box = position
    raw = c.execute('SELECT image FROM diary_segments WHERE id=?', (key,)).fetchone()[0]
    with Image.open(BytesIO(raw)) as source:
        art = source.convert('RGBA')
    bounds = art.getchannel('A').point(lambda a: 255 if a >= 16 else 0).getbbox()
    if bounds:
        art = ImageOps.contain(art.crop(bounds), box, method=Image.Resampling.LANCZOS)
        canvas.paste(art, (round(x-art.width/2), round(baseline-art.height)), art)


def image_bytes(c, book, cycle, week, turns):
    if cycle < 1 or not (1 <= week <= WEEKS and 1 <= turns <= WEEK or week == 0 and turns == MONTH):
        return None
    last = c.execute('SELECT MAX(canvas_turn) FROM diary_entries WHERE book=?', (book,)).fetchone()[0] or 0
    if cycle > (last + MONTH - 1) // MONTH:
        return None
    first = (cycle - 1) * MONTH + max(0, week - 1) * WEEK + 1
    if first + turns - 1 > last:
        return None
    if week == 0:
        # Old bookmarks should resolve to the new painting, even if a montage was cached.
        row = c.execute("""SELECT image FROM diary_reflections WHERE book=? AND cycle=?
            AND kind='month' AND status='ready'""", (book,cycle)).fetchone()
        return row[0] if row else None
    params = (book, cycle, week, turns)
    cached = c.execute('SELECT image FROM diary_canvases WHERE book=? AND cycle=? AND week=? AND turns=?', params).fetchone()
    if cached:
        return cached[0]
    canvas = paint_week(c, book, first, turns)
    out = BytesIO()
    canvas.save(out, 'WEBP', quality=88, method=4)
    raw = out.getvalue()
    c.execute('INSERT OR IGNORE INTO diary_canvases VALUES(?,?,?,?,?)', (*params, raw))
    return raw


def complete(c, key):
    c.execute('BEGIN IMMEDIATE')
    entry = c.execute('SELECT book,canvas_turn FROM diary_entries WHERE id=?', (key,)).fetchone()
    total, illustrated = c.execute('SELECT COUNT(*),COUNT(image) FROM diary_segments WHERE entry=?', (key,)).fetchone()
    if not total or total != illustrated:
        raise ValueError('Diary illustrations are incomplete')
    book = entry['book']
    turn = entry['canvas_turn'] or assign_turn(c, key, book)
    cycle, week, day = address(turn)
    image_bytes(c, book, cycle, week, day)
    c.execute("UPDATE diary_entries SET status='done',error='' WHERE id=?", (key,))
    if week == WEEKS and day == WEEK:
        return create_month(c, book, cycle, 'composing')


def theme_regions(themes, area=(.045, .19, .955, .94)):
    """Partition an unbroken landscape by theme size. Divisions guide placement only."""
    if len(themes) == 1:
        return [area]
    cumulative = list(accumulate(len(t['segments']) for t in themes))
    total = cumulative[-1]
    split = min(range(1, len(themes)), key=lambda i: abs(total / 2 - cumulative[i-1]))
    fraction = cumulative[split-1] / total
    x1, y1, x2, y2 = area
    if (x2 - x1) * 1.5 >= y2 - y1:
        mid = x1 + fraction * (x2 - x1)
        first, second = (x1,y1,mid,y2), (mid,y1,x2,y2)
    else:
        mid = y1 + fraction * (y2 - y1)
        first, second = (x1,y1,x2,mid), (x1,mid,x2,y2)
    return theme_regions(themes[:split],first) + theme_regions(themes[split:],second)


def month_positions(themes):
    for theme in themes:
        positions = cells(len(theme['segments']), theme['region'], MONTH_SIZE)
        for key, position in zip(theme['segments'], positions):
            yield key, position


def paint_month(c, background, themes):
    canvas = ImageOps.fit(background.convert('RGB'), MONTH_SIZE, method=Image.Resampling.LANCZOS)
    for key, position in month_positions(themes):
        paste_segment(c, canvas, key, position)
    return canvas
