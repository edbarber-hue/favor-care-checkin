#!/usr/bin/env python3
"""Copy Favor Kids Manila data from Rock (prod, read-only) into the care app's Firestore.

  python3 sync/sync_rock.py --full       kids, parents, health, attendance, volunteers, roster
  python3 sync/sync_rock.py --live       just this Sunday's check-ins and roster (every few minutes)
  add --dry-run OUT.json                 write what would be saved to a local file instead of Firestore

Rock:      ROCK_API_URL, ROCK_API_TOKEN (falls back to ~/.config/rock-favor/.env)
Firestore: FIREBASE_SERVICE_ACCOUNT (the service-account JSON as a string) or GOOGLE_APPLICATION_CREDENTIALS

Only reads from Rock. Prints counts only, never names or contact details,
because GitHub Actions logs on a public repo are public.
"""
import argparse, collections, datetime as dt, json, os, re, sys, time, unicodedata
import http.client, urllib.error, urllib.parse, urllib.request

MANILA = dt.timezone(dt.timedelta(hours=8))
KIDS_ROOM_ATTR = 11408          # FavorKidsRoomMNL, set by rsvp.favor.church, e.g. "2026:Royals"
KIDS_GROUP = 31692              # "MNL | Favor Kids": Sunday kids check-in
TEAM_GROUP = 19098              # "MNL Favor Kids Team": volunteer roster (Group Scheduler)
TEAM_GROUPS = [19098, 19117, 33410, 33411, 33412, 33413]  # team + sub-teams
HEALTH_ATTRS = {11115: 'conditions', 11116: 'meds', 11117: 'support', 11118: 'other',
                11109: 'emergencyConsent', 11124: 'photoConsent'}
FAMILY_TYPE, ADULT_ROLE = 10, 3
ROOMS = ['Junior Heroes', 'Big Heroes', 'Royals', 'Champions & Legends']
PHONE_TYPES = {12: 'Mobile', 13: 'Home', 19: 'Home', 20: 'Work', 136: 'Work'}
WEEKS_BACK, WEEKS_AHEAD = 12, 3


def room_of(name):
    """'Royals' or 'Royals - Media' -> 'Royals'; Champions and Legends share a room; Babies aren't ours."""
    n = (name or '').split(' - ')[0].strip().lower()
    if n in ('champions', 'legends', 'champions & legends'):
        return 'Champions & Legends'
    for r in ROOMS:
        if n == r.lower():
            return r
    return None


# Kids teams, from the role half of a roster position ("Royals - Media" -> Stage & Media).
TEAMS = [
    ('Small Group Leaders', ('small group',)),
    ('Service Captains', ('service captain',)),
    ('Worship', ('worship', 'guitar', 'keyboard', 'drums', 'cajon', 'vocals', 'bass')),
    ('Preach & MC', ('preacher', 'mc', 'host')),
    ('Stage & Media', ('media', 'stage manager', 'offstage')),
    ('Safety', ('safety',)),
    ('Operations', ('facility', 'logistics', 'check-in', 'packdown', 'set up')),
]


def team_of(position):
    role = (position or '').split(' - ', 1)[-1].lower()
    for team, words in TEAMS:
        if any(w in role for w in words):
            return team
    return None


def service_of(schedule_name):
    m = re.search(r'(\d{1,2}(?::\d{2})?\s*[AP]M)', schedule_name or '', re.I)
    return m.group(1).replace(' ', '').upper() if m else None


def venue_of(schedule_name):
    m = re.search(r'MNL\s+(\w+)', schedule_name or '')
    return m.group(1) if m else None


def slug(s):
    s = unicodedata.normalize('NFD', str(s).lower())
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'\(.*?\)', '', s)
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def ymd(d):
    return d.strftime('%Y-%m-%d')


# ---------- Rock ----------
class Rock:
    def __init__(self):
        url, token = os.environ.get('ROCK_API_URL'), os.environ.get('ROCK_API_TOKEN')
        if not (url and token):
            path = os.path.expanduser('~/.config/rock-favor/.env')
            if os.path.exists(path):
                for line in open(path):
                    if '=' in line and not line.startswith('#'):
                        k, v = line.strip().split('=', 1)
                        os.environ.setdefault(k, v.strip('"\''))
            url, token = os.environ.get('ROCK_API_URL'), os.environ.get('ROCK_API_TOKEN')
        if not (url and token):
            sys.exit('ROCK_API_URL and ROCK_API_TOKEN are required.')
        self.base, self.token = url.rstrip('/'), token

    def get(self, path, params):
        # Rock is only ever read. This class has no way to write; everything is saved to Firestore.
        url = self.base + path + '?' + urllib.parse.urlencode(params, safe="$',()")
        req = urllib.request.Request(url, method='GET', headers={'Authorization-Token': self.token, 'Accept': 'application/json',
                                                                 'User-Agent': 'favor-care-sync/1.0'})
        for attempt in range(4):
            try:
                return json.load(urllib.request.urlopen(req, timeout=180))
            except urllib.error.HTTPError as e:
                if e.code < 500 or attempt == 3:
                    sys.exit(f'Rock returned HTTP {e.code} for {path}.')
            except (urllib.error.URLError, TimeoutError, http.client.IncompleteRead, ValueError, ConnectionError):
                # ValueError: Rock sometimes cuts a large response off mid-JSON
                if attempt == 3:
                    sys.exit(f'Could not reach Rock for {path}.')
            time.sleep(5 * (attempt + 1))

    def all(self, path, flt, select, page=500):
        out, skip = [], 0
        while True:
            rows = self.get(path, {'$filter': flt, '$select': select, '$top': page, '$skip': skip})
            out += rows
            if len(rows) < page:
                return out
            skip += page

    def by_ids(self, path, field, ids, select, extra='', n=15):
        """OData here allows ~100 nodes per filter, so ask in small batches."""
        out, ids = [], sorted(set(ids))
        for i in range(0, len(ids), n):
            flt = '(' + ' or '.join(f'{field} eq {x}' for x in ids[i:i + n]) + ')' + (f' and {extra}' if extra else '')
            out += self.all(path, flt, select)
        return out


def alias_map(rock, alias_ids):
    return {a['Id']: a['PersonId'] for a in rock.by_ids('/PersonAlias', 'Id', alias_ids, 'Id,PersonId', n=20)}


def occurrences(rock, group_id, start, end):
    occ = rock.all('/AttendanceOccurrences',
                   f"GroupId eq {group_id} and OccurrenceDate ge datetime'{ymd(start)}T00:00:00' and OccurrenceDate le datetime'{ymd(end)}T23:59:59'",
                   'Id,LocationId,ScheduleId,OccurrenceDate')
    scheds = {s['Id']: s['Name'] for s in rock.by_ids('/Schedules', 'Id', [o['ScheduleId'] for o in occ if o['ScheduleId']], 'Id,Name', n=20)}
    locs = {l['Id']: l['Name'] for l in rock.by_ids('/Locations', 'Id', [o['LocationId'] for o in occ if o['LocationId']], 'Id,Name', n=20)}
    for o in occ:
        sn = scheds.get(o['ScheduleId'], '')
        o['date'], o['svc'], o['venue'] = o['OccurrenceDate'][:10], service_of(sn), venue_of(sn)
        o['location'] = locs.get(o['LocationId'], '')
    return {o['Id']: o for o in occ}


def attendances(rock, occ):
    rows = rock.by_ids('/Attendances', 'OccurrenceId', list(occ),
                       'Id,OccurrenceId,PersonAliasId,DidAttend,RSVP,RequestedToAttend,ScheduledToAttend,DeclineReasonValueId,StartDateTime', n=10)
    amap = alias_map(rock, [r['PersonAliasId'] for r in rows if r['PersonAliasId']])
    for r in rows:
        r['pid'] = amap.get(r['PersonAliasId'])
        r['occ'] = occ[r['OccurrenceId']]
    return [r for r in rows if r['pid']]


def vol_status(a):
    if a['DidAttend']:
        return 'attended'
    if a['RSVP'] == 0 or a['DeclineReasonValueId']:
        return 'declined'
    if a['RSVP'] == 1:
        return 'confirmed'
    if a['RequestedToAttend'] or a['ScheduledToAttend']:
        return 'pending'
    return None


CONNECT_TYPE, SECTION_TYPE = 25, 24          # Connect Group; "Connect Group Section" (Region // …, Cluster // …)
CONNECT_LEADER_ROLES = {24, 81}              # Leader, Assistant Leader


def heads(name):
    """'Region // Job Lumahan' -> 'Job Lumahan'"""
    return name.split('//', 1)[1].strip() if '//' in (name or '') else (name or '').strip()


def phone_map(rock, ids):
    phones = collections.defaultdict(list)
    for ph in rock.by_ids('/PhoneNumbers', 'PersonId', ids, 'PersonId,Number,NumberFormatted,CountryCode,NumberTypeValueId'):
        cc, num = ph.get('CountryCode') or '', re.sub(r'\D', '', ph.get('Number') or '')
        if not num:
            continue
        phones[ph['PersonId']].append({'text': (f'+{cc} ' if cc else '') + (ph.get('NumberFormatted') or num) + f" ({PHONE_TYPES.get(ph['NumberTypeValueId'], 'Other')})",
                                       'dial': f'+{cc}{num.lstrip("0")}' if cc else num})
    return phones


def address_map(rock, pids):
    """Home address ('Street, City') of each person's family in Rock. Read only; never leaves Firestore."""
    mem = [m for m in rock.by_ids('/GroupMembers', 'PersonId', pids, 'GroupId,PersonId,IsArchived', f'GroupTypeId eq {FAMILY_TYPE}') if not m['IsArchived']]
    fams = collections.defaultdict(list)
    for m in mem:
        fams[m['PersonId']].append(m['GroupId'])
    gls = rock.by_ids('/GroupLocations', 'GroupId', {g for gs in fams.values() for g in gs}, 'GroupId,LocationId,IsMailingLocation')
    locs = {l['Id']: l for l in rock.by_ids('/Locations', 'Id', {g['LocationId'] for g in gls}, 'Id,Street1,City', n=20)}
    by_group = {}
    for g in sorted(gls, key=lambda g: not g.get('IsMailingLocation')):
        by_group.setdefault(g['GroupId'], locs.get(g['LocationId']))
    out = {}
    for pid, gs in fams.items():
        for g in gs:
            loc = by_group.get(g)
            text = ', '.join(x.strip() for x in (loc.get('Street1'), loc.get('City')) if x and x.strip()) if loc else ''
            if text:
                out[pid] = text
                break
    return out


def oversight(rock, pids):
    """Who looks after each person in the connect structure: Connect group -> Region -> Cluster.
    Member -> their connect leader; connect leader -> regional head; regional head -> cluster head;
    cluster head -> their section."""
    mem = [m for m in rock.by_ids('/GroupMembers', 'PersonId', pids, 'GroupId,PersonId,GroupRoleId,GroupMemberStatus,IsArchived,GroupTypeId',
                                  f'(GroupTypeId eq {CONNECT_TYPE} or GroupTypeId eq {SECTION_TYPE})')
           if not m['IsArchived'] and m['GroupMemberStatus'] == 1]
    groups, need = {}, {m['GroupId'] for m in mem}
    for _ in range(3):                       # the group, its region, its cluster
        need -= set(groups)
        if not need:
            break
        for g in rock.by_ids('/Groups', 'Id', need, 'Id,Name,GroupTypeId,ParentGroupId,IsActive'):
            groups[g['Id']] = g
        need = {g['ParentGroupId'] for g in groups.values() if g['ParentGroupId']}
    out = {}
    rank = {'Cluster head': 3, 'Regional head': 2, 'Connect leader': 1, 'Member': 0}
    for m in mem:
        g = groups.get(m['GroupId'])
        if not g or not g['IsActive']:
            continue
        parent = groups.get(g['ParentGroupId'])
        if g['GroupTypeId'] == CONNECT_TYPE:
            if m['GroupRoleId'] in CONNECT_LEADER_ROLES:
                row = {'role': 'Connect leader', 'overseerTitle': 'Regional head', 'overseer': heads(parent['Name']) if parent else None}
            else:
                row = {'role': 'Member', 'overseerTitle': 'Connect leader', 'overseer': heads(g['Name'])}
            row['group'] = g['Name']
        elif g['Name'].lower().startswith('region'):
            row = {'role': 'Regional head', 'overseerTitle': 'Cluster head', 'overseer': heads(parent['Name']) if parent else None, 'group': g['Name']}
        elif g['Name'].lower().startswith('cluster'):
            row = {'role': 'Cluster head', 'overseerTitle': 'Section', 'overseer': parent['Name'] if parent else None, 'group': g['Name']}
        else:
            continue
        cur = out.get(m['PersonId'])
        if not cur or rank[row['role']] > rank[cur['role']]:   # show the highest role they hold
            out[m['PersonId']] = row
    return out


def people(rock, ids, select):
    return {p['Id']: p for p in rock.by_ids('/People', 'Id', ids, select, n=20)}


def full_name(p):
    return f"{p.get('NickName') or p.get('FirstName') or ''} {p.get('LastName') or ''}".strip()


# ---------- the sync ----------
def sundays():
    now = dt.datetime.now(MANILA).date()
    last = now - dt.timedelta(days=(now.weekday() + 1) % 7)   # most recent Sunday (today if Sunday)
    live = now + dt.timedelta(days=(6 - now.weekday()) % 7)   # today if Sunday, else the next one
    return now, last, live


def kid_rooms(rock):
    rooms = {}
    for v in rock.all('/AttributeValues', f'AttributeId eq {KIDS_ROOM_ATTR}', 'EntityId,Value'):
        room = room_of((v['Value'] or '').split(':', 1)[-1])
        if room:
            rooms[v['EntityId']] = room
    return rooms


def live_doc(rock, rooms, live_day, now, names):
    """This Sunday: kids checked in (only on the day) and every volunteer slot on the roster."""
    kids = {}
    if live_day == now:
        kocc = occurrences(rock, KIDS_GROUP, live_day, live_day)
        for a in attendances(rock, kocc):
            if a['DidAttend'] and a['pid'] in rooms:
                kids[str(a['pid'])] = {'svc': a['occ']['svc'], 'venue': a['occ']['venue'], 'room': rooms[a['pid']], 'at': a['StartDateTime']}
    tocc = occurrences(rock, TEAM_GROUP, live_day, live_day)
    vols = {}
    team_att = attendances(rock, tocc)
    missing = [a['pid'] for a in team_att if a['pid'] not in names]
    if missing:
        names.update({pid: full_name(p) for pid, p in people(rock, missing, 'Id,NickName,FirstName,LastName').items()})
    for a in team_att:
        st = vol_status(a)
        if not st:
            continue
        v = vols.setdefault(str(a['pid']), {'name': names.get(a['pid'], 'Volunteer'), 'slots': []})
        v['slots'].append({'svc': a['occ']['svc'], 'venue': a['occ']['venue'], 'room': room_of(a['occ']['location']) or 'Other',
                           'position': a['occ']['location'], 'status': st})
    return {'date': ymd(live_day), 'updatedAt': dt.datetime.now(dt.timezone.utc).isoformat(), 'kids': kids, 'vols': vols}


def full_sync(rock, now, last, live_day):
    out = {'kids': {}, 'kidsPrivate': {}, 'people': {}}
    rooms = kid_rooms(rock)
    kp = people(rock, list(rooms), 'Id,NickName,FirstName,LastName,BirthDate,RecordStatusValueId,IsDeceased')
    kp = {i: p for i, p in kp.items() if p['RecordStatusValueId'] == 3 and not p['IsDeceased']}

    # parents: the adults in each kid's Rock family
    km = [m for m in rock.by_ids('/GroupMembers', 'PersonId', list(kp), 'GroupId,PersonId,IsArchived', f'GroupTypeId eq {FAMILY_TYPE}')
          if not m['IsArchived']]
    fams = collections.defaultdict(list)
    for m in km:
        fams[m['PersonId']].append(m['GroupId'])
    fm = [m for m in rock.by_ids('/GroupMembers', 'GroupId', [g for gs in fams.values() for g in gs], 'GroupId,PersonId,GroupRoleId,IsArchived')
          if not m['IsArchived'] and m['GroupRoleId'] == ADULT_ROLE]
    fam_adults = collections.defaultdict(list)
    for m in fm:
        fam_adults[m['GroupId']].append(m['PersonId'])
    adult_ids = {m['PersonId'] for m in fm}
    ap = people(rock, adult_ids, 'Id,NickName,FirstName,LastName,Email,IsEmailActive,IsDeceased')
    phones = phone_map(rock, adult_ids)
    addr = address_map(rock, adult_ids)

    over = oversight(rock, adult_ids)

    health = collections.defaultdict(dict)
    for aid, key in HEALTH_ATTRS.items():
        for v in rock.all('/AttributeValues', f'AttributeId eq {aid}', 'EntityId,Value'):
            if v['EntityId'] in kp and (v['Value'] or '').strip():
                health[v['EntityId']][key] = v['Value'].strip()

    # kids attendance, last 12 Sundays
    kocc = occurrences(rock, KIDS_GROUP, last - dt.timedelta(weeks=WEEKS_BACK), now)
    kweeks, ksvc, klast = collections.defaultdict(set), collections.defaultdict(collections.Counter), {}
    for a in attendances(rock, kocc):
        if a['DidAttend'] and a['pid'] in kp:
            kweeks[a['pid']].add(a['occ']['date'])
            if a['occ']['svc']:
                ksvc[a['pid']][a['occ']['svc']] += 1
            stamp = (a['occ']['date'], a['StartDateTime'] or '')
            if a['pid'] not in klast or stamp > klast[a['pid']][0]:
                klast[a['pid']] = (stamp, a['occ']['svc'])

    for pid, p in kp.items():
        b = p.get('BirthDate')
        age = None
        if b:
            bd = dt.date.fromisoformat(b[:10])
            age = now.year - bd.year - ((now.month, now.day) < (bd.month, bd.day))
        parents = []
        seen = set()
        for g in fams.get(pid, []):
            for a in fam_adults.get(g, []):
                if a in seen or a not in ap or ap[a]['IsDeceased']:
                    continue
                seen.add(a)
                email = ap[a].get('Email') if ap[a].get('IsEmailActive') else None
                parents.append({'name': full_name(ap[a]), 'phones': phones.get(a, []), 'email': email or None, 'rockId': a,
                                'address': addr.get(a), 'connect': over.get(a)})
        complete = any(x['name'] and x['phones'] and x['email'] for x in parents)
        if complete:
            lacking = ''
        elif not parents:
            lacking = 'no parent on file'
        else:
            miss = [w for w, ok in (('phone', any(x['phones'] for x in parents)), ('email', any(x['email'] for x in parents))) if not ok]
            lacking = 'no parent ' + ' or '.join(miss) if miss else 'no single parent has both phone and email'
        weeks = sorted(kweeks.get(pid, set()))
        hl = health.get(pid, {})
        out['kids'][str(pid)] = {'name': full_name(p), 'room': rooms[pid], 'age': age, 'weeks': weeks,
                                 'lastAttended': weeks[-1] if weeks else None, 'lastSvc': klast[pid][1] if pid in klast else None,
                                 'services': dict(ksvc.get(pid, {})),
                                 'lacking': bool(lacking)}
        out['kidsPrivate'][str(pid)] = {'room': rooms[pid], 'parents': parents, 'lacking': lacking, 'health': hl,
                                        'hasHealth': any(hl.get(k) for k in ('conditions', 'meds', 'support', 'other'))}

    # volunteers: everyone on the Manila kids team, with their serving pattern
    members = [m for m in rock.by_ids('/GroupMembers', 'GroupId', TEAM_GROUPS, 'GroupId,PersonId,GroupMemberStatus,IsArchived', n=6)
               if not m['IsArchived'] and m['GroupMemberStatus'] == 1]
    in_worship = {m['PersonId'] for m in members if m['GroupId'] == 19117}       # MNL Kids Worship Team
    vids = {m['PersonId'] for m in members}
    vp = {i: p for i, p in people(rock, vids, 'Id,NickName,FirstName,LastName,Email,IsEmailActive,RecordStatusValueId,IsDeceased').items()
          if not p['IsDeceased']}
    vover = oversight(rock, vp)
    vphones, vaddr = phone_map(rock, vp), address_map(rock, vp)
    tocc = occurrences(rock, TEAM_GROUP, last - dt.timedelta(weeks=WEEKS_BACK), live_day + dt.timedelta(weeks=WEEKS_AHEAD))
    slots = collections.defaultdict(list)
    for a in attendances(rock, tocc):
        st = vol_status(a)
        if st and a['pid'] in vp:
            slots[a['pid']].append({'date': a['occ']['date'], 'svc': a['occ']['svc'], 'room': room_of(a['occ']['location']),
                                    'position': a['occ']['location'], 'status': st})
    for pid, p in vp.items():
        sl = slots.get(pid, [])
        past = [s for s in sl if s['date'] <= ymd(last)]
        served = sorted({s['date'] for s in past if s['status'] == 'attended'})
        last_served = served[-1] if served else None
        since = (last - dt.date.fromisoformat(last_served)).days // 7 if last_served else WEEKS_BACK
        declined_after = any(s['status'] == 'declined' and (not last_served or s['date'] > last_served) for s in sl)
        streak, d = 0, last
        while ymd(d) in served:
            streak += 1
            d -= dt.timedelta(weeks=1)
        per_day = collections.defaultdict(set)
        for s in past:
            if s['status'] == 'attended' and s['date'] > ymd(last - dt.timedelta(weeks=4)):
                per_day[s['date']].add(s['svc'])
        upcoming = sorted((s for s in sl if s['date'] >= ymd(now) and s['status'] != 'attended'), key=lambda s: (s['date'], s['svc'] or ''))
        room_votes = collections.Counter(s['room'] for s in sl if s['room'] and s['date'] > ymd(last - dt.timedelta(weeks=8)))
        team_votes = collections.Counter(team_of(s['position']) for s in sl if team_of(s['position']))
        out['people'][pid] = {
            'name': full_name(p), 'email': (p.get('Email') or '').lower() if p.get('IsEmailActive') else '',
            'rosterRoom': room_votes.most_common(1)[0][0] if room_votes else None,
            'rosterTeam': team_votes.most_common(1)[0][0] if team_votes else ('Worship' if pid in in_worship else None),
            'connect': vover.get(pid),
            'private': {'phones': vphones.get(pid, []), 'address': vaddr.get(pid), 'email': (p.get('Email') or '').lower() if p.get('IsEmailActive') else ''},
            'serving': {'last': last_served, 'sinceWeeks': since, 'capped': not last_served, 'toldUs': declined_after,
                        'streak': streak, 'maxOneDay': max((len(v) for v in per_day.values()), default=0),
                        'count12': len(served),
                        'next': {k: upcoming[0][k] for k in ('date', 'svc', 'room', 'position', 'status')} if upcoming else None}}
    names = {pid: v['name'] for pid, v in out['people'].items()}
    out['live'] = live_doc(rock, rooms, live_day, now, names)
    out['trends'] = trends(rock, now, rooms)
    return out


# ---------- trends (weekly, this year and the two before) ----------
# Kids numbers are counted from the actual check-ins in "MNL | Favor Kids" (Manila only), not from
# Rock's "KIDS Attendance" metric, which before mid-2026 holds headcounts that don't match check-ins.
# Volunteer numbers use the Manila "MNL Kids Volunteers" metrics: volunteer check-ins only start in
# Rock in July 2026, so the metric is the only history there is.
VOL_METRIC = 74                 # MNL Kids Volunteers (partitioned by campus and service schedule)
UNIQUE_VOLS_METRIC = 126        # MNL Kids Unique Volunteers (one weekly total)
MANILA_CAMPUS_ID = 1


def trends(rock, now, rooms):
    start = dt.date(now.year - 2, 1, 1)
    weeks = collections.defaultdict(lambda: {'kids': 0, 'checkins': 0, 'kidsNew': 0, 'vols': 0, 'uvols': None, 'svc': {}, 'rooms': {}})
    # every kids check-in since the group began, so "new" means a child's first check-in ever
    occ = occurrences(rock, KIDS_GROUP, dt.date(2015, 1, 1), now)
    rows = rock.by_ids('/Attendances', 'OccurrenceId', list(occ), 'OccurrenceId,PersonAliasId', 'DidAttend eq true', n=10)
    amap = alias_map(rock, {r['PersonAliasId'] for r in rows if r['PersonAliasId']})
    for r in rows:
        r['pid'], r['occ'] = amap.get(r['PersonAliasId']), occ[r['OccurrenceId']]
    rows = [r for r in rows if r['pid']]
    first, seen = {}, collections.defaultdict(set)
    for a in sorted(rows, key=lambda a: a['occ']['date']):
        first.setdefault(a['pid'], a['occ']['date'])
    for a in rows:
        d = a['occ']['date']
        if d < ymd(start):
            continue
        w, svc = weeks[d], a['occ']['svc']
        if svc == '11:30PM':          # one Rock schedule is misnamed "11:30PM"; it's the 11:30AM service
            svc = '11:30AM'
        w['checkins'] += 1
        if svc:
            s = w['svc'].setdefault(svc, {})
            s['kids'] = s.get('kids', 0) + 1
        if a['pid'] in seen[d]:
            continue                  # a child at two services counts once for the day
        seen[d].add(a['pid'])
        w['kids'] += 1
        if first[a['pid']] == d:
            w['kidsNew'] += 1
        room = rooms.get(a['pid'])    # the room they're tagged to now
        if room:
            w['rooms'][room] = w['rooms'].get(room, 0) + 1
    since = f"datetime'{ymd(start)}T00:00:00'"
    vals = {v['Id']: v for v in rock.all('/MetricValues', f'MetricId eq {VOL_METRIC} and MetricValueDateTime ge {since}', 'Id,MetricValueDateTime,YValue')}
    parts = {p['Id']: p['Label'] for p in rock.all('/MetricPartitions', f'MetricId eq {VOL_METRIC}', 'Id,Label')}
    by_val = collections.defaultdict(dict)
    for pid, label in parts.items():
        for r in rock.all('/MetricValuePartitions', f'MetricPartitionId eq {pid}', 'MetricValueId,EntityId'):
            if r['MetricValueId'] in vals:
                by_val[r['MetricValueId']][label] = r['EntityId']
    sched = {s['Id']: s['Name'] for s in rock.by_ids('/Schedules', 'Id', {p.get('Schedule') for p in by_val.values() if p.get('Schedule')}, 'Id,Name', n=20)}
    for vid, v in vals.items():
        p = by_val.get(vid, {})
        if p.get('Campus') != MANILA_CAMPUS_ID:
            continue
        svc = service_of(sched.get(p.get('Schedule'), ''))
        if svc == '11:30PM':
            svc = '11:30AM'
        if not svc:
            continue                  # Rock also stores a whole-day value; counting it too doubles the day
        d, y = v['MetricValueDateTime'][:10], int(round(v['YValue'] or 0))
        weeks[d]['vols'] += y
        s = weeks[d]['svc'].setdefault(svc, {})
        s['vols'] = s.get('vols', 0) + y
    for v in rock.all('/MetricValues', f'MetricId eq {UNIQUE_VOLS_METRIC} and MetricValueDateTime ge {since}', 'MetricValueDateTime,YValue'):
        weeks[v['MetricValueDateTime'][:10]]['uvols'] = int(round(v['YValue'] or 0))
    return {'from': ymd(start), 'weeks': [{'d': d, **weeks[d]} for d in sorted(weeks)],
            'source': 'checkins', 'updatedAt': dt.datetime.now(dt.timezone.utc).isoformat()}


# ---------- Firestore ----------
def firestore_client():
    import firebase_admin
    from firebase_admin import credentials, firestore
    raw = os.environ.get('FIREBASE_SERVICE_ACCOUNT')
    cred = credentials.Certificate(json.loads(raw)) if raw else credentials.ApplicationDefault()
    firebase_admin.initialize_app(cred)
    return firestore.client()


class Writer:
    def __init__(self, db):
        self.db, self.batch, self.n, self.total = db, db.batch(), 0, 0

    def op(self, fn, *args, **kw):
        getattr(self.batch, fn)(*args, **kw)
        self.n += 1
        self.total += 1
        if self.n >= 400:
            self.flush()

    def flush(self):
        if self.n:
            self.batch.commit()
        self.batch, self.n = self.db.batch(), 0


def save_full(db, out):
    w = Writer(db)
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    for coll in ('kids', 'kidsPrivate'):
        keep = set(out[coll])
        for ref in db.collection(coll).list_documents():
            if ref.id not in keep:          # no longer tagged for a Manila room
                w.op('delete', ref)
        for kid, data in out[coll].items():
            w.op('set', db.collection(coll).document(kid), {**data, 'updatedAt': now})

    # volunteers join the existing people list: match by Rock id, then email, then name
    existing = [(d.id, d.to_dict()) for d in db.collection('people').stream()]
    by_rock = {str(x.get('rockId')): i for i, x in existing if x.get('rockId')}
    by_email = {x['email']: i for i, x in existing if x.get('email')}
    by_name = {slug(x.get('name', '')): i for i, x in existing}
    linked = set()
    roster = {}
    for pid, v in out['people'].items():
        doc_id = by_rock.get(str(pid)) or (by_email.get(v['email']) if v['email'] else None) or by_name.get(slug(v['name']))
        data = {'rockId': pid, 'serving': v['serving'], 'rosterRoom': v['rosterRoom'], 'rosterTeam': v['rosterTeam'], 'connect': v['connect'], 'servingUpdatedAt': now}
        if doc_id:
            w.op('set', db.collection('people').document(doc_id), data, merge=True)
        else:
            doc_id = f'rock-{pid}'
            w.op('set', db.collection('people').document(doc_id),
                 {**data, 'name': v['name'], 'email': v['email'] or None, 'dept': '', 'active': True, 'source': 'rock'}, merge=True)
        linked.add(doc_id)
        if v['rosterRoom']:
            roster.setdefault(v['rosterRoom'], []).append({'id': doc_id, 'name': v['name'], 'team': v['rosterTeam'] or ''})
        w.op('set', db.collection('peoplePrivate').document(doc_id), {'rockId': pid, 'name': v['name'], 'room': v['rosterRoom'] or '', **v['private'], 'updatedAt': now})
    for ref in db.collection('peoplePrivate').list_documents():
        if ref.id not in linked:
            w.op('delete', ref)
    # names only, so a volunteer can check teammates in without seeing anything private
    for ref in db.collection('roster').list_documents():
        if ref.id not in roster:
            w.op('delete', ref)
    for room, members in roster.items():
        w.op('set', db.collection('roster').document(room), {'room': room, 'members': sorted(members, key=lambda m: m['name']), 'updatedAt': now})
    for i, x in existing:                   # left the kids team in Rock
        if x.get('source') == 'rock' and x.get('active') is not False and i not in linked:
            w.op('update', db.collection('people').document(i), {'active': False})
    w.op('set', db.collection('live').document(out['live']['date']), out['live'])
    w.op('set', db.collection('stats').document('trends'), out['trends'])
    w.flush()
    return w.total


def run_once(rock, db, full):
    """One sync pass, saved to Firestore. Rock is only read."""
    now, last, live_day = sundays()
    if full:
        out = full_sync(rock, now, last, live_day)
        n = save_full(db, out)
        summary = {'kids': len(out['kids']), 'volunteers': len(out['people']), 'live kids': len(out['live']['kids']), 'live volunteers': len(out['live']['vols'])}
    else:
        rooms = kid_rooms(rock)
        out = {'live': live_doc(rock, rooms, live_day, now, {})}
        db.collection('live').document(out['live']['date']).set(out['live'])
        n = 1
        summary = {'live kids': len(out['live']['kids']), 'live volunteers': len(out['live']['vols'])}
    return n, summary


def serve():
    """Always-on mode for a small server: a live pass every minute during service hours (Sundays 7AM-10PM
    Manila), a full pass every 30 minutes then and hourly otherwise. Logs counts only."""
    import http.server, threading
    class Ok(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
        def log_message(self, *a):
            pass
    threading.Thread(target=http.server.ThreadingHTTPServer(('', int(os.environ.get('PORT', '10000'))), Ok).serve_forever, daemon=True).start()
    rock, db = Rock(), firestore_client()
    last_full = 0.0
    print('Sync server started.', flush=True)
    while True:
        t0 = time.time()
        now = dt.datetime.now(MANILA)
        service_time = now.weekday() == 6 and 7 <= now.hour < 22
        full = t0 - last_full >= (1800 if service_time else 3600)
        try:
            n, summary = run_once(rock, db, full)
            if full:
                last_full = t0
            print(('Full' if full else 'Live'), 'saved', n, 'writes.', json.dumps(summary), flush=True)
        except (SystemExit, Exception) as e:       # Rock hiccup: try again next round
            print('Sync failed:', type(e).__name__, str(e)[:120], flush=True)
        time.sleep(max(5, (60 if service_time else 300) - (time.time() - t0)))


def main():
    ap = argparse.ArgumentParser()
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument('--full', action='store_true')
    mode.add_argument('--live', action='store_true')
    mode.add_argument('--serve', action='store_true')
    ap.add_argument('--dry-run', metavar='OUT_JSON')
    args = ap.parse_args()

    if args.serve:
        serve()
        return
    rock = Rock()
    now, last, live_day = sundays()
    if args.full:
        out = full_sync(rock, now, last, live_day)
        summary = {'kids': len(out['kids']), 'kids lacking info': sum(1 for k in out['kids'].values() if k['lacking']),
                   'volunteers': len(out['people']), 'live kids': len(out['live']['kids']), 'live volunteers': len(out['live']['vols'])}
    else:
        rooms = kid_rooms(rock)
        out = {'live': live_doc(rock, rooms, live_day, now, {})}
        summary = {'live kids': len(out['live']['kids']), 'live volunteers': len(out['live']['vols'])}
    summary['live date'] = out['live']['date']

    if args.dry_run:
        with open(args.dry_run, 'w') as f:
            json.dump(out, f, indent=1, default=str)
        print('Dry run, nothing saved to Firestore.', json.dumps(summary))
        return
    db = firestore_client()
    if args.full:
        n = save_full(db, out)
    else:
        db.collection('live').document(out['live']['date']).set(out['live'])
        n = 1
    print('Saved', n, 'writes.', json.dumps(summary))


if __name__ == '__main__':
    main()
