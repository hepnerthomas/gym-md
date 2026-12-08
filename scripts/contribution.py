"""Convert a GitHub issue form into one proposed gym record. No network access."""

import re
import unicodedata
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

from build import parse_gym, record_date, web_link

ADD_FIELDS = {'Gym and branch name', 'City and two-letter country code', 'Public street address', 'Equipment observed'}
UPDATE_FIELDS = {'Gym record', 'Equipment to add', 'Equipment to remove'}
SHARED_FIELDS = {'Observation date', 'Source links', 'Equipment photos'}
SLUG = r'[a-z0-9]+(?:-[a-z0-9]+)*'
RECORD = re.compile(rf'gyms/[a-z]{{2}}/{SLUG}/{SLUG}/GYM\.md')


class FormError(ValueError):
    """An actionable message safe to publish as plain text to the submitter."""


def form_fields(body):
    # These headings are the labels GitHub writes into issue bodies for issue forms.
    parts = re.split(r'^### ([^\n]+)\n', (body or '').replace('\r\n', '\n'), flags=re.MULTILINE)
    headings = parts[1::2]
    if not {'Gym and branch name', 'Gym record'}.intersection(headings):
        return None
    if len(body) > 48000 or parts[0].strip() or len(headings) != len(set(headings)):
        raise FormError('Use each form field once, with no text before the first heading.')
    allowed = (UPDATE_FIELDS if 'Gym record' in headings else ADD_FIELDS) | SHARED_FIELDS
    if set(headings) - allowed:
        raise FormError('Use the field headings from a single gym form.')
    return {key: value.strip() for key, value in zip(headings, parts[2::2]) if value.strip() != '_No response_'}


def plain(value, field):
    if not value or len(value) > 300 or any(unicodedata.category(c).startswith('C') or c in '[]<>|`\\' for c in value):
        raise FormError(f'{field} must be one line of plain text (up to 300 characters).')
    return value


def slug(value):
    folded = unicodedata.normalize('NFKD', value.casefold())
    stripped = ''.join(c for c in folded if not unicodedata.combining(c))
    result = re.sub(r'[^a-z0-9]+', '-', stripped).strip('-')
    if any(c.isalnum() and not c.isascii() for c in stripped):
        result = re.sub(r'[^a-z0-9]+', '-', stripped.encode('punycode').decode('ascii')).strip('-')
    if not result or len(result) > 120:
        raise FormError('Provide a shorter identifiable gym and city name.')
    return result


def observation_date(value):
    try:
        result = record_date(value)
    except ValueError:
        raise FormError('Enter a valid calendar date in YYYY-MM-DD format.') from None
    if result > datetime.now(timezone.utc).date() + timedelta(days=1):
        raise FormError('Please enter the date the observation was made.')
    return result


def entry_lines(value):
    lines = [re.sub(r'^[-*] +', '', line.strip()) for line in value.splitlines() if line.strip()]
    if len(lines) > 100:
        raise FormError('Limit each form field to 100 items.')
    return lines


def record_path(value):
    prefix = 'https://gym-md.tech/'
    if value.startswith(prefix):
        value = value[len(prefix):].rstrip('/')
        if not value.endswith('/GYM.md'):
            value += '/GYM.md'
    if len(value) > 300 or not RECORD.fullmatch(value):
        raise FormError('Paste a gym-md.tech gym page or gyms/<country>/<city>/<gym>/GYM.md.')
    return Path(value)


class Attachment(HTMLParser):
    """Accept GitHub's single pasted HTML image without copying any HTML to the record."""

    def __init__(self):
        super().__init__()
        self.images = []

    def handle_starttag(self, tag, attrs):
        if tag != 'img' or self.images:
            raise FormError('Use one photo link or image attachment per line.')
        attributes = dict(attrs)
        self.images.append((attributes.get('alt') or 'Equipment photo', attributes.get('src') or ''))


def link(value, default_caption, photo=False):
    if photo and re.fullmatch(r'<img\s+[^<>]+/?>', value, flags=re.IGNORECASE):
        attachment = Attachment()
        attachment.feed(value)
        attachment.close()
        if len(attachment.images) != 1:
            raise FormError('Invalid photo attachment.')
        label, url = attachment.images[0]
    elif value.startswith('https://'):
        label, url = default_caption, value
    else:
        if photo and value.startswith('!['):
            value = value[1:]
            if value.startswith('[]('):
                value = '[Equipment photo]' + value[2:]
        label, url = web_link(value)
    plain(label, 'Link caption')
    if len(url) > 2048 or not url.startswith('https://') or any(c.isspace() or c in "<>[]|\\\"'`" for c in url):
        raise FormError('Provide one public HTTPS URL per line.')
    # Preserve URL semantics while keeping parentheses out of Markdown delimiters.
    url = url.replace('(', '%28').replace(')', '%29')
    web_link(f'[{label}]({url})')
    return label, url


def photo_line(value, observed):
    fields = value.split(' | ')
    if len(fields) == 1:
        day, attachment, credit = observed, fields[0], ''
    elif len(fields) in (2, 3):
        day, attachment = observation_date(fields[0]), fields[1]
        credit = plain(fields[2], 'Photo credit') if len(fields) == 3 else ''
    else:
        raise FormError('Use a photo link or YYYY-MM-DD | [caption](URL) | optional credit.')
    label, url = link(attachment, 'Equipment photo', photo=True)
    return f'{day} | [{label}]({url})' + (f' | {credit}' if credit else ''), url


def extend_section(lines, name, additions):
    if not additions:
        return
    heading = '## ' + name
    for pos, line in enumerate(lines):
        if line.strip().casefold() == heading.casefold():
            end = pos + 1
            while end < len(lines) and not lines[end].strip().startswith(('## ', 'Last checked: ')):
                end += 1
            while end > pos + 1 and not lines[end - 1].strip():
                end -= 1
            lines[end:end] = ['- ' + item for item in additions]
            return
    pos = next(i for i, line in enumerate(lines) if line.strip().startswith('Last checked: '))
    lines[pos:pos] = [heading, '', *('- ' + item for item in additions), '']


def propose(root, body):
    fields = form_fields(body)
    if fields is None:
        return None
    observed = observation_date(fields.get('Observation date', ''))
    updating = 'Gym record' in fields
    if updating:
        path = record_path(fields['Gym record'])
    else:
        name = plain(fields.get('Gym and branch name', ''), 'Gym name')
        address = plain(fields.get('Public street address', ''), 'Public street address')
        location = fields.get('City and two-letter country code', '').rsplit(',', 1)
        if len(location) != 2 or not re.fullmatch(r'[a-zA-Z]{2}', location[1].strip()):
            raise FormError('Enter city, two-letter country code, e.g. London, GB.')
        city, country = plain(location[0].strip(), 'City'), location[1].strip().upper()
        path = Path('gyms', country.lower(), slug(city), slug(name), 'GYM.md')

    target = root / path
    if any((root / parent).is_symlink() for parent in [path, *path.parents]):
        raise FormError('The gym record must be a regular file under gyms/.')
    if updating != target.is_file():
        raise FormError('Use an existing gym record for updates and the add form for a new location.')
    if updating:
        original = target.read_text(encoding='utf-8')
        current = parse_gym(path, original)
        lines = original.splitlines()
        inventory, prior_sources = set(current.equipment), {url for _, url in current.sources}
        prior_photos = {photo.url for photo in current.photos}
    else:
        lines = [f'# {name}', '', f'{address}, {city}, {country}', '', '## Equipment', '', '## Sources', '', f'Last checked: {observed}']
        inventory, prior_sources, prior_photos = set(), set(), set()

    equipment = [plain(item, 'Equipment') for item in entry_lines(fields.get('Equipment to add' if updating else 'Equipment observed', ''))]
    removals = {plain(item, 'Equipment') for item in entry_lines(fields.get('Equipment to remove', ''))}
    if removals - inventory:
        raise FormError('Copy equipment to remove exactly as it appears in the existing inventory.')
    if removals.intersection(equipment):
        raise FormError('An item appears in both additions and removals.')
    if removals:
        section = ''
        remaining = []
        for line in lines:
            stripped = line.strip()
            if stripped.startswith('## '):
                section = stripped[3:].casefold()
            if section != 'equipment' or not stripped.startswith('- ') or stripped[2:] not in removals:
                remaining.append(line)
        lines = remaining
    additions = [item for item in dict.fromkeys(equipment) if item not in inventory]
    extend_section(lines, 'Equipment', additions)

    sources = entry_lines(fields.get('Source links', ''))
    photos = entry_lines(fields.get('Equipment photos', ''))
    if not (sources or photos):
        raise FormError('Include at least one supporting source or photo.')
    new_sources = []
    for value in sources:
        label, url = link(value, f'Branch source checked {observed}')
        if url not in prior_sources:
            new_sources.append(f'[{label}]({url})')
            prior_sources.add(url)
    new_photos = []
    for value in photos:
        item, url = photo_line(value, observed)
        if url not in prior_photos:
            new_photos.append(item)
            prior_photos.add(url)
    extend_section(lines, 'Sources', new_sources)
    extend_section(lines, 'Photos', new_photos)
    if updating and (additions or removals) and observed > current.checked:
        lines = [f'Last checked: {observed}' if line.strip().startswith('Last checked: ') else line for line in lines]
    if not (inventory - removals or additions):
        raise FormError('Include at least one observed equipment item in the gym inventory.')
    if not prior_sources:
        raise FormError('Add at least one branch-specific source link.')
    result = '\n'.join(lines) + '\n'
    parse_gym(path, result)
    return path, result
