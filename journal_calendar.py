"""A notebook grows one landscape per seven illustrated entries and one thematic painting per four weeks."""
import json
import secrets
from collections import defaultdict
from io import BytesIO
from itertools import accumulate
from math import ceil, sqrt

from PIL import Image, ImageOps
from motif_composer import GRID

WEEK_SIZE = (1200,800)
WEEK = 7
WEEKS = 4
MONTH = WEEK * WEEKS
MONTH_SIZE = (1800,1200)
# Initial placement bands; the editor and painting model both use normalized coordinates.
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
    columns = {row['name'] for row in c.execute('PRAGMA table_info(diary_reflections)')}
    for name in ('week','turns','layout_revision'):
        if name not in columns:
            c.execute(f'ALTER TABLE diary_reflections ADD COLUMN {name} INTEGER NOT NULL DEFAULT 0')
    c.execute("CREATE UNIQUE INDEX IF NOT EXISTS diary_week ON diary_reflections(book,cycle,week,turns) WHERE kind='week'")
    # Migrate the current snapshot of each week, preserving previously finished paintings.
    for r in c.execute("""SELECT book,(canvas_turn-1)/28+1 AS cycle,(canvas_turn-1)%28/7+1 AS week,
            MAX((canvas_turn-1)%7)+1 AS turns FROM diary_entries WHERE canvas_turn IS NOT NULL
            GROUP BY book,cycle,week""").fetchall():
        ensure_week(c,r['book'],r['cycle'],r['week'],r['turns'],legacy=True)
    for r in c.execute("""SELECT id,plan FROM diary_reflections WHERE kind='month' AND status='ready'
            AND placements IS NULL AND plan IS NOT NULL""").fetchall():
        items = month_items(json.loads(r['plan'])['themes'])
        c.execute('UPDATE diary_reflections SET placements=? WHERE id=?',(json.dumps(items),r['id']))
    # An opened notebook resumes old full-week drafts using their saved positions.
    c.execute("""UPDATE diary_reflections SET status='queued'
        WHERE kind='week' AND turns=? AND status='layout' AND image IS NULL""",(WEEK,))
    c.execute("""UPDATE diary_reflections SET status='queued'
        WHERE kind='month' AND status='layout' AND image IS NULL""")
    for row in c.execute("""SELECT book,cycle FROM diary_reflections
            WHERE kind='week' AND turns=? AND image IS NOT NULL GROUP BY book,cycle
            HAVING COUNT(*)=?""",(WEEK,WEEKS)).fetchall():
        month_after_weeks(c,row['book'],row['cycle'],'queued')


def weeks_painted(c, book, cycle):
    return c.execute("""SELECT COUNT(*) FROM diary_reflections WHERE book=? AND cycle=?
        AND kind='week' AND turns=? AND image IS NOT NULL""",(book,cycle,WEEK)).fetchone()[0] == WEEKS


def month_after_weeks(c, book, cycle, status):
    """Only four saved, full weekly paintings can release the monthly job."""
    if not weeks_painted(c, book, cycle):
        return None
    previous = c.execute("SELECT id,status FROM diary_reflections WHERE book=? AND cycle=? AND kind='month'",
                         (book,cycle)).fetchone()
    if previous:
        if status=='composing' and previous['status']=='queued':
            c.execute("UPDATE diary_reflections SET status='composing',run_id=? WHERE id=?",
                      (secrets.token_hex(16),previous['id']))
            return previous['id']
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
        VALUES(?,?,'month',?,?,?,3,?,?,?,?,?)""",
        (key,book,cycle,min(days),max(days),*GRID,status,secrets.token_hex(16),json.dumps(list(groups.values()),ensure_ascii=False)))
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
    monthly = {r['cycle']: r for r in c.execute("""SELECT id,cycle,image IS NOT NULL AS painted,status,run_id,stage,error,plan,placements,layout_revision
        FROM diary_reflections WHERE book=? AND kind='month'""", (book,))}
    weekly = {(r['cycle'],r['week'],r['turns']):r for r in c.execute("""SELECT id,cycle,week,turns,image IS NOT NULL AS painted,
        status,stage,error,run_id,placements,layout_revision FROM diary_reflections
        WHERE book=? AND kind='week'""",(book,))}
    months = []
    for start in range(0, last_turn, MONTH):
        cycle = start // MONTH + 1
        count = min(MONTH, last_turn - start)
        weeks = []
        for i in range(WEEKS):
            n = max(0, min(WEEK, count - i * WEEK))
            r = weekly.get((cycle,i+1,n))
            week_info = {'week':i+1,'count':n,'complete':bool(n==WEEK and r and r['painted']),'work':None,'image':None}
            if r:
                week_info['work'] = layout_work(r,'week')
                week_info['image'] = artwork_url(book,cycle,i+1,n) + f"?v={r['layout_revision']}"
            weeks.append(week_info)
        month = {'cycle':cycle, 'weeks':weeks, 'count':count, 'image':None, 'work':None, 'themes':[]}
        record = monthly.get(cycle)
        if record and (record['painted'] or all(w['complete'] for w in weeks)):
            month['work'] = layout_work(record,'month')
            if record['plan']:
                plan = json.loads(record['plan'])
                month.update(title=plan['title'],themes=plan['themes'])
            if record['status'] == 'ready':
                month['image'] = f"/api/journal/reflections/{record['id']}/image?v={record['layout_revision']}"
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


def layout_work(row,kind):
    return {k:row[k] for k in ('id','run_id','stage','status','error','layout_revision')} | {
        'workflow':kind,'painted':bool(row['painted']),'items':json.loads(row['placements'] or '[]')}


def normalized_items(ids, region, size):
    w,h=size
    for key,(x,base,(bw,bh)) in zip(ids,cells(len(ids),region,size)):
        yield {'source_id':key,'x':x/w,'y':(base-bh/2)/h,'width':bw/w,'height':bh/h}


def ensure_week(c,book,cycle,week,turns,legacy=False):
    params=(book,cycle,week,turns)
    existing=c.execute("""SELECT id FROM diary_reflections WHERE kind='week'
            AND book=? AND cycle=? AND week=? AND turns=?""",params).fetchone()
    if existing:return existing['id']
    first=(cycle-1)*MONTH+(week-1)*WEEK+1
    records=c.execute("""SELECT s.id,s.canvas_zone,d.day FROM diary_segments s JOIN diary_entries d ON d.id=s.entry
        WHERE d.book=? AND d.canvas_turn BETWEEN ? AND ? AND s.image IS NOT NULL
        ORDER BY d.canvas_turn,s.ordinal""",(book,first,first+turns-1)).fetchall()
    zones=defaultdict(list)
    for r in records:zones[r['canvas_zone'] or 'land'].append(r['id'])
    items=[item for zone,ids in zones.items() for item in normalized_items(ids,REGIONS[zone],WEEK_SIZE)]
    previous=c.execute("""SELECT placements FROM diary_reflections WHERE kind='week'
           AND book=? AND cycle=? AND week=? AND turns<? ORDER BY turns DESC LIMIT 1""",params).fetchone()
    pinned={p['source_id']:p for p in json.loads(previous[0]) if p.get('pinned')} if previous else {}
    for i,item in enumerate(items):
        if item['source_id'] in pinned:items[i]=pinned[item['source_id']]
    cached=None
    if legacy and turns==WEEK:
        cached=c.execute('SELECT image FROM diary_canvases WHERE book=? AND cycle=? AND week=? AND turns=?',params).fetchone()
    key=secrets.token_hex(16)
    days=[r['day'] for r in records]
    c.execute("""INSERT INTO diary_reflections(id,book,cycle,week,turns,kind,size,cols,rows,
        first_day,last_day,status,sources,placements,plan,image)
        VALUES(?,?,?,?,?,'week',3,?,?,?,?,?,'[]',?,?,?)""",
        (key,*params,*GRID,min(days),max(days),'ready' if cached else 'layout',json.dumps(items),
         json.dumps({'title':f'{week}주차 그림'},ensure_ascii=False),cached[0] if cached else None))
    return key


def foreground(c,items,size,theme_art=None):
    """The same centered contain geometry as the draggable cutouts in the browser."""
    layer=Image.new('RGBA',size)
    for box in items:
        key=box['source_id']
        raw=theme_art[key] if theme_art is not None else c.execute('SELECT image FROM diary_segments WHERE id=?',(key,)).fetchone()[0]
        with Image.open(BytesIO(raw)) as image:
            art=ImageOps.contain(image.convert('RGBA'),(max(1,round(box['width']*size[0])),
                                 max(1,round(box['height']*size[1]))),method=Image.Resampling.LANCZOS)
        xy=(round(box['x']*size[0]-art.width/2),round(box['y']*size[1]-art.height/2))
        layer.alpha_composite(art,xy)
    return layer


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
    key=ensure_week(c,book,cycle,week,turns)
    row=c.execute('SELECT status,image,placements FROM diary_reflections WHERE id=?',(key,)).fetchone()
    if row['status']=='ready':return row['image']
    canvas=foreground(c,json.loads(row['placements']),WEEK_SIZE)
    out=BytesIO()
    canvas.save(out,'WEBP',lossless=True,method=2)
    return out.getvalue()


def complete(c, key):
    c.execute('BEGIN IMMEDIATE')
    entry = c.execute('SELECT book,canvas_turn FROM diary_entries WHERE id=?', (key,)).fetchone()
    total, illustrated = c.execute('SELECT COUNT(*),COUNT(image) FROM diary_segments WHERE entry=?', (key,)).fetchone()
    if not total or total != illustrated:
        raise ValueError('Diary illustrations are incomplete')
    book = entry['book']
    turn = entry['canvas_turn'] or assign_turn(c, key, book)
    cycle, week, day = address(turn)
    weekly = ensure_week(c, book, cycle, week, day)
    c.execute("UPDATE diary_entries SET status='done',error='' WHERE id=?", (key,))
    if day == WEEK and entry['canvas_turn'] is None:
        c.execute("UPDATE diary_reflections SET status='composing',run_id=? WHERE id=?",
                  (secrets.token_hex(16),weekly))
        return weekly


def theme_regions(themes, area=(.045, .19, .955, .94)):
    """Partition an unbroken landscape by theme size. Divisions guide placement only."""
    if len(themes) == 1:
        return [area]
    cumulative = list(accumulate(len(t.get('highlights',t['segments'])) for t in themes))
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


def month_items(themes):
    items=[]
    for theme in themes:
        if 'highlights' not in theme:  # Existing paintings keep their original editable layout.
            items.extend(normalized_items(theme['segments'],theme['region'],MONTH_SIZE))
            continue
        highlights=theme['highlights']
        boxes=normalized_items([h['painting_id'] for h in highlights],theme['region'],MONTH_SIZE)
        for highlight,box in zip(highlights,boxes):
            items.append(dict(box,week=highlight['week'],label=theme['title'],place=theme['place']))
    return items
