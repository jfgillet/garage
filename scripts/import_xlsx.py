"""One-time import of Toy_Boat_List.xlsx -> data/assets.json.
Usage: python scripts/import_xlsx.py path/to/Toy_Boat_List.xlsx data/assets.json
"""
import sys, json, re, datetime, hashlib
import openpyxl

def clean(v):
    if v is None: return None
    if isinstance(v, str):
        v = v.replace('\xa0', ' ').strip()
        if v == '' or v.lower() == 'none': return None
        return v
    if isinstance(v, datetime.datetime): return v.date().isoformat()
    if isinstance(v, float) and v.is_integer(): return int(v)
    return v

def sid(*parts):
    return hashlib.md5('|'.join(str(p) for p in parts).encode()).hexdigest()[:8]

wb = openpyxl.load_workbook(sys.argv[1])
assets = []
for sheet in ('Vehicles', 'Boats|Toys|Misc'):
    rows = list(wb[sheet].iter_rows(values_only=True))
    for r in rows[1:]:
        r = [clean(c) for c in r]
        if not any(r): continue
        status, typ, make, model, year, serial, pdate, ins, reg, price, sold, notes = r[:12]
        status = {'active': 'Active', 'sold': 'Sold', 'traded': 'Traded'}.get((status or 'Active').lower(), status)
        if notes == 'SOLD': notes = None
        assets.append(dict(
            id=sid(typ, make, model, year, serial), status=status, type=typ, make=make,
            model=model, year=year, serial=str(serial) if serial is not None else None,
            purchaseDate=pdate, insurance=ins, regExp=reg, purchasePrice=price,
            saleDate=str(sold) if sold is not None else None, notes=notes,
            parentId=None, specs={}, maintenance=[], docs=[]))

def find(pred):
    m = [a for a in assets if pred(a)]
    assert len(m) == 1, m
    return m[0]

by_serial = lambda s: find(lambda a: a['serial'] == s)
tyee = find(lambda a: (a['model'] or '').startswith('Tyee'))

# Outboard motors become their own assets (own specs + logs) linked to a boat.
def motor(make, model, mnum, serial, year, parent, note=None):
    a = dict(id=sid('Motor', make, serial), status='Active', type='Motor', make=make,
             model=f"{model} ({mnum})", year=year, serial=serial, purchaseDate=None,
             insurance=None, regExp=None, purchasePrice=None, saleDate=None, notes=note,
             parentId=parent['id'] if parent else None, specs={}, maintenance=[], docs=[])
    assets.append(a); return a

sections = {  # spreadsheet maintenance header text -> asset
    'Mercury Verado 300HP Outboard Motor': motor('Mercury', 'Verado 300HP Outboard', '1302V23KD', '2B040604', 2014, tyee),
    'Mercury Kicker 9.9HP Outboard Motor (Command Thrust)': motor('Mercury', 'Kicker 9.9HP Command Thrust', '1F10462KK', '0R600559', 2014, tyee),
    'Suzuki 60HP Outboard Motor': motor('Suzuki', '60HP Outboard', 'DF60', '06001F-031245', 2000, None, 'Imported without a boat assigned - set "Mounted on".'),
    'Suzuki 200HP Outboard Motor': motor('Suzuki', '200HP Outboard', 'DF200', '20001F-880929', 2007, None, 'Imported without a boat assigned - set "Mounted on".'),
    'Polaris Ranger XP900 EPS': by_serial('4XAUH9EA0EG867954'),
    'Polaris Sportsman 850 FP': by_serial('4XASXE853FA216274'),
    'CAN-AM Outlander 570': by_serial('3JBLKAT40JJ000014'),
    'Coolster ATB': by_serial('L6ZSCJLA2H1034948'),
    'Glasstron Boat': by_serial('GLA18404E999'),
    'Club Car': by_serial('PQ0627-644864'),
    'Indy 700 XC SP': by_serial('4XASP7ASXYB043805'),
    'Indy 500 XC SP|SN1NP5AS83C3O7950': by_serial('SN1NP5AS83C3O7950'),
    'Indy 500 XC SP|SN1NP5CS95C502990': by_serial('SN1NP5CS95C502990'),
    'Vmax 600 Touring (VX600STU)': by_serial('8CC005452'),
    'Indy 600 XC SP Legacy': by_serial('SN1NP6ES64C412407'),
    'Indy Classic FS': by_serial('SN1PD7ESX6C643188'),
    '1626, 1626H HST Tractor': by_serial('162611128'),
    "2020 Ford F150 Lariat (Jason's Truck)": by_serial('1FTEW1EP2LFB71348'),
    '2013 Toyota Highlander': by_serial('5TDDK3EH9DS268138'),
    '2022 Ford Exporer': by_serial('1FMSK8DH0NGC05958'),
}

SPEC_KEYS = {'Oil Filter', 'Oil Type', 'Oil Amount', 'Oil Change Kit', 'Gear Oil'}
cur, header = None, None
for r in wb['MAINTENANCE'].iter_rows(values_only=True):
    r = [clean(c) for c in r]
    if not any(r): continue
    a0, b = r[0], r[1]
    if b in ('Description',):  # header row
        header = r; continue
    if a0 in (None, 'SOLD') and b and (r[2] is not None or r[3] is not None) and not isinstance(r[2], int) or b in sections:
        key = b
        if b in ('Polaris', 'Yamaha', 'Mahindra', 'Club Car') and r[2]:
            key = r[2] if b != 'Club Car' else 'Club Car'
            if key == 'Indy 500 XC SP': key += '|' + str(r[3])
        if key in sections:
            cur, header = sections[key], None
            continue
    if b in ('Toys & Boats', 'Vehicles & Trucks') or cur is None or header is None:
        continue
    if b is None:  # spec-only row with no service entry
        if r[6]: cur['specs'].setdefault('Oil Type', str(r[6]))
        continue
    entry = dict(id=sid(cur['id'], *r), date=str(a0) if a0 is not None else None,
                 description=b, nextDue=str(r[2]) if r[2] is not None else None,
                 meter=None, notes=None)
    if header[3] and 'Mileage' in str(header[3]) and r[3] is not None:
        entry['meter'] = str(r[3]).replace(' miles', '').replace(',', '')
        if entry['nextDue'] and re.fullmatch(r'[\d,]+( miles)?', entry['nextDue']):
            entry['nextDue'] = entry['nextDue'].replace(' miles', '').replace(',', '') + ' miles'
    extras = []
    for i in range(5, 10):
        h, v = header[i] if i < len(header) else None, r[i]
        if v is None: continue
        label = h or 'Part note'
        other_fluid = any(w in (b or '').lower() for w in ('transmission', 'gear case', 'lower unit'))
        if label in SPEC_KEYS and not other_fluid: cur['specs'].setdefault(label, str(v))
        elif label == 'Part note': cur['specs'].setdefault(label, str(v))
        else: extras.append(f"{label}: {v}")
    if extras: entry['notes'] = '; '.join(extras)
    if entry['date'] is None: entry['open'] = True  # undated = open to-do
    cur['maintenance'].append(entry)

sections['Mercury Verado 300HP Outboard Motor']['specs']['Parts catalog'] = 'https://www.mercurymarine.com/en/us/parts-and-accessories/parts-catalog'

# Motor details now live on the motor records; shorten long model strings
tyee['model'] = 'Tyee 208GL'
rg = by_serial('4XAUH9EA0EG867954'); rg['model'] = 'Ranger XP 900 EPS Sunset Red LE (R14UH9EAS)'

# Can-Am notes were really specs
ca = by_serial('3JBLKAT40JJ000014')
ca['specs'].update({'Oil Type': '5W-40', 'Gear Oil': '75W-90', 'Spark Plug': 'DCPR8E (4339)', 'Air Filter Cleaner': '707800371'})
ca['notes'] = None

out = dict(version=1, updated=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), assets=assets)
json.dump(out, open(sys.argv[2], 'w'), indent=2)
print(len(assets), 'assets;', sum(len(a['maintenance']) for a in assets), 'log entries')
