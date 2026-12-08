"""Build the static directory from its Markdown records. Requires Python 3.8+."""

import argparse
import html
import re
import shutil
import tempfile
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from string import Template
from typing import List, Tuple
from urllib.parse import urlencode, urlsplit

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
DEFAULT_REPO = "https://github.com/hepnerthomas/gym-md"
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
LINK = re.compile(r"\[([^\[\]]+)\]\(([^\s<>]+)\)")


@dataclass
class Photo:
    taken: date
    caption: str
    url: str
    credit: str


@dataclass
class Gym:
    path: Path
    name: str
    address: str
    equipment: List[str]
    sources: List[Tuple[str, str]]
    photos: List[Photo]
    checked: date
    raw: str


def record_date(value):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("dates must use YYYY-MM-DD")
    return date.fromisoformat(value)


def validate_url(url):
    parts = urlsplit(url)
    if (
        parts.scheme not in ("http", "https")
        or not parts.hostname
        or parts.username is not None
        or "\\" in url
        or any(char.isspace() or ord(char) < 32 for char in url)
    ):
        raise ValueError("links must be absolute HTTP(S) URLs without credentials")
    if parts.port == 0:
        raise ValueError("invalid URL port")


def web_link(value):
    match = LINK.fullmatch(value)
    if not match or not match[1].strip():
        raise ValueError("expected [link text](https://example.com/path)")
    label, url = match.groups()
    validate_url(url)
    return label, url


def parse_gym(path, raw):
    components = path.parts[1:-1]
    if (
        len(components) != 3
        or path.parts[0] != "gyms"
        or path.name != "GYM.md"
        or not re.fullmatch(r"[a-z]{2}", components[0])
        or not all(SLUG.fullmatch(part) for part in components)
    ):
        raise ValueError("expected gyms/<country>/<city>/<location>/GYM.md")

    lines = [line.strip() for line in raw.splitlines() if line.strip()]
    if len(lines) < 3 or not lines[0].startswith("# ") or lines[1].startswith("#"):
        raise ValueError("start with the gym heading and public address")
    items = []
    sources = []
    photos = []
    checked = None
    section = None
    for line in lines[2:]:
        if line.startswith("## "):
            section = line[3:].casefold()
            if section not in ("equipment", "sources", "photos"):
                raise ValueError(f"unknown section: {line}")
        elif line.startswith("Last checked: "):
            if checked is not None:
                raise ValueError("include only one inventory check date")
            checked = record_date(line[len("Last checked: "):])
        elif section == "equipment" and line.startswith("- "):
            items.append(line[2:])
        elif section == "sources" and line.startswith("- "):
            sources.append(web_link(line[2:]))
        elif section == "photos" and line.startswith("- "):
            fields = [field.strip() for field in line[2:].split(" | ")]
            if len(fields) not in (2, 3) or not all(fields):
                raise ValueError("use YYYY-MM-DD | [caption](photo URL) with an optional | credit")
            caption, url = web_link(fields[1])
            photos.append(Photo(record_date(fields[0]), caption, url, fields[2] if len(fields) == 3 else ""))
        else:
            raise ValueError(f"unexpected line: {line}")
    if not items or not sources or not checked:
        raise ValueError("provide equipment, at least one linked source and a last-checked date")
    return Gym(path, lines[0][2:], lines[1], items, sources, photos, checked, raw)


def read_gym(file):
    if file.resolve() != file:
        raise ValueError("gym records must be regular files inside the directory")
    return parse_gym(file.relative_to(ROOT), file.read_text(encoding="utf-8"))


def template(filename, **fields):
    return Template((WEB / filename).read_text(encoding="utf-8")).substitute(fields)


def page(content, title, description, root, repo):
    return template(
        "layout.html",
        content=content, title=html.escape(title), description=html.escape(description), root=root,
        repo=html.escape(repo), contribute=html.escape(repo + "/issues/new?template=add-gym.yml"),
        guide=html.escape(repo + "/blob/master/CONTRIBUTING.md"),
    )


def gym_page(gym, repo):
    esc = html.escape
    photos = []
    for photo in sorted(gym.photos, key=lambda entry: entry.taken, reverse=True):
        day = photo.taken.isoformat()
        credit = f" · {esc(photo.credit)}" if photo.credit else ""
        photos.append(
            f'<li><a href="{esc(photo.url)}">{esc(photo.caption)}</a>'
            f'<span class="photo-info"><time datetime="{day}">{day}</time>{credit}</span></li>'
        )
    update = repo + "/issues/new?" + urlencode({"template": "update-gym.yml", "path": gym.path.as_posix()})
    details = template(
        "gym.html", root="../../../../", name=esc(gym.name), address=esc(gym.address),
        items="".join("<li>" + esc(item) + "</li>" for item in gym.equipment),
        sources="".join(f'<li><a href="{esc(url)}">{esc(label)}</a></li>' for label, url in gym.sources),
        date=gym.checked.isoformat(), pretty_date=gym.checked.strftime("%B %d, %Y").replace(" 0", " "),
        photos=('<section class="photos"><h2>Photos</h2><ul>' + "".join(photos) + "</ul></section>"
                if photos else ""),
        update=esc(update), edit=esc(f"{repo}/edit/master/{gym.path.as_posix()}"), raw=esc(gym.raw),
    )
    return page(details, gym.name + " | GYM.md", gym.address, "../../../../", repo)


def home_page(gyms, repo):
    esc = html.escape
    rows = []
    for gym in gyms:
        location = gym.path.parent.as_posix() + "/"
        search_text = " ".join([gym.name, gym.address, *gym.path.parts[1:-1], *gym.equipment])
        rows.append(
            f'<li data-search="{esc(search_text)}"><a class="row-link" href="{esc(location)}">'
            f'<span><strong class="gym-name">{esc(gym.name)}</strong><span class="city">{esc(gym.address)}</span></span>'
            '<span class="row-action">View file <span aria-hidden="true">→</span></span></a></li>'
        )
    preview = ""
    if gyms:
        gym = gyms[0]
        sample = "\n".join("- " + esc(item) for item in gym.equipment[:3])
        preview = (
            '<aside class="file" aria-label="Example from the directory"><div class="file-top">'
            f'<span>GYM.md</span><a href="{esc(gym.path.parent.as_posix())}/">Open file ↗</a></div>'
            f'<pre><code><span class="md-head"># {esc(gym.name)}</span>\n\n'
            f'<span class="md-head">## Equipment</span>\n{sample}</code></pre></aside>'
        )
    count = f"{len(gyms)} location" + ("" if len(gyms) == 1 else "s")
    content = template("index.html", preview=preview, rows="".join(rows), count=count,
                       contribute=esc(repo + "/issues/new?template=add-gym.yml"))
    return page(content, "GYM.md | The gym equipment directory",
                "Find and share Markdown equipment lists for real gym locations.", "./", repo)


def build(repo):
    validate_url(repo)
    gyms = []
    for file in sorted((ROOT / "gyms").rglob("GYM.md")):
        try:
            gyms.append(read_gym(file))
        except ValueError as error:
            raise SystemExit(f"{file.relative_to(ROOT)}: {error}") from error
    gyms.sort(key=lambda gym: (gym.name.casefold(), gym.address.casefold()))
    destination = ROOT / "dist"
    with tempfile.TemporaryDirectory(dir=ROOT) as staging:
        output = Path(staging) / "site"
        assets = output / "assets"
        assets.mkdir(parents=True)
        for name in ("styles.css", "site.js", "icon.svg"):
            shutil.copyfile(WEB / name, assets / name)
        for gym in gyms:
            target = output / gym.path
            target.parent.mkdir(parents=True)
            shutil.copyfile(ROOT / gym.path, target)
            (target.parent / "index.html").write_text(gym_page(gym, repo), encoding="utf-8")
        (output / "index.html").write_text(home_page(gyms, repo), encoding="utf-8")
        if destination.exists():
            shutil.rmtree(destination)
        output.rename(destination)
    print(f"Built {len(gyms)} gym files into {destination.name}/")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-url", default=DEFAULT_REPO, help="GitHub repository for contribution links")
    args = parser.parse_args()
    build(args.repo_url.rstrip("/"))
