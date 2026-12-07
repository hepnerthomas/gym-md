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
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
DEFAULT_REPO = "https://github.com/hepnerthomas/gym-md"
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
SOURCE = re.compile(r"- \[(.+?)\]\((https?://\S+)\)")


@dataclass
class Gym:
    path: Path
    name: str
    address: str
    equipment: List[str]
    sources: List[Tuple[str, str]]
    checked: date
    raw: str


def read_gym(file):
    path = file.relative_to(ROOT)
    components = path.parts[1:-1]
    if len(components) != 3 or not re.fullmatch(r"[a-z]{2}", components[0]) or not all(
        SLUG.fullmatch(part) for part in components
    ):
        raise ValueError("expected gyms/<country>/<city>/<location>/GYM.md")

    raw = file.read_text(encoding="utf-8")
    lines = [line.strip() for line in raw.splitlines() if line.strip()]
    if len(lines) < 3 or not lines[0].startswith("# ") or lines[1].startswith("#"):
        raise ValueError("start with the gym heading and public address")
    items = []
    sources = []
    checked = None
    section = None
    for line in lines[2:]:
        if line.startswith("## "):
            section = line[3:].casefold()
        elif section == "equipment" and line.startswith("- "):
            items.append(line[2:])
        elif section == "sources" and line.startswith("- "):
            match = SOURCE.fullmatch(line)
            if not match or not urlsplit(match[2]).hostname:
                raise ValueError("each source needs a Markdown link to an HTTP(S) URL")
            sources.append((match[1], match[2]))
        elif line.startswith("Last checked: "):
            checked = date.fromisoformat(line[len("Last checked: "):])
    if not items or not sources or not checked:
        raise ValueError("provide equipment, at least one linked source and a last-checked date")
    return Gym(path, lines[0][2:], lines[1], items, sources, checked, raw)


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
    details = template(
        "gym.html", root="../../../../", name=esc(gym.name), address=esc(gym.address),
        items="".join("<li>" + esc(item) + "</li>" for item in gym.equipment),
        sources="".join(f'<li><a href="{esc(url)}">{esc(label)}</a></li>' for label, url in gym.sources),
        date=gym.checked.isoformat(), pretty_date=gym.checked.strftime("%B %d, %Y").replace(" 0", " "),
        edit=esc(f"{repo}/edit/master/{gym.path.as_posix()}"), raw=esc(gym.raw),
    )
    return page(details, gym.name + " | GYM.md", gym.address, "../../../../", repo)


def home_page(gyms, repo):
    esc = html.escape
    rows = []
    for gym in gyms:
        location = gym.path.parent.as_posix() + "/"
        search_text = " ".join([gym.name, gym.address, *gym.path.parts[1:-1]]).replace("-", " ")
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
