"""Regression tests for the published directory. Runs offline with unittest."""

import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urljoin, urlsplit

from scripts import build


RECORD = Path("gyms/us/test-city/test-gym/GYM.md")
BASE = """# Example Gym

123 Example Street, Test City

## Equipment

- Kettlebells (8–24 kg)
- Rowing machine

## Sources

- [Gym's equipment list](https://example.org/equipment)

Last checked: 2026-12-01
"""
PHOTOS = """## Photos

- 2026-12-03 | [Racks & plates](https://example.org/photo/1?view=large&n=1) | A. Photographer
- 2026-12-08 | [Cable machine](https://example.org/photo/2)
"""


class Page(HTMLParser):
    def __init__(self, document):
        super().__init__()
        self.elements = []
        self.feed(document)

    def handle_starttag(self, tag, attrs):
        self.elements.append((tag, dict(attrs)))

    @property
    def links(self):
        return [attrs["href"] for tag, attrs in self.elements if tag == "a"]


class DirectoryTests(unittest.TestCase):
    def test_photo_only_update_preserves_equipment_and_verification_date(self):
        original = build.parse_gym(RECORD, BASE)
        with_photos = build.parse_gym(RECORD, BASE + "\n" + PHOTOS)
        self.assertEqual(original.checked, with_photos.checked)
        self.assertEqual(original.equipment, with_photos.equipment)
        self.assertEqual(original.sources, with_photos.sources)
        page = build.gym_page(with_photos, build.DEFAULT_REPO)
        self.assertLess(page.index("Cable machine</a>"), page.index("Racks &amp; plates</a>"))
        self.assertIn("A. Photographer", page)
        self.assertIn("https://example.org/photo/1?view=large&n=1", Page(page).links)
        self.assertNotIn("img", [tag for tag, _ in Page(page).elements])
        self.assertIn('datetime="2026-12-01"', page)

    def test_preexisting_record_and_equipment_correction(self):
        original = build.parse_gym(RECORD, BASE)
        corrected = build.parse_gym(RECORD, BASE.replace("8–24 kg", "8–32 kg"))
        self.assertFalse(corrected.photos)
        self.assertEqual(corrected.sources, original.sources)
        page = build.gym_page(corrected, build.DEFAULT_REPO)
        self.assertNotIn("8–24 kg", page)
        self.assertIn("8–32 kg", page)
        self.assertNotIn('<section class="photos">', page)

    def test_invalid_links_and_dates_fail_validation(self):
        urls = ("about:blank", "/relative", "//example.org/path", "https://", "https://user@example.org/a")
        for url in urls:
            for raw in (BASE.replace("https://example.org/equipment", url),
                        BASE + PHOTOS.replace("https://example.org/photo/2", url)):
                with self.subTest(url=url, raw=raw), self.assertRaises(ValueError):
                    build.parse_gym(RECORD, raw)
        for invalid in ("December 8", "2026-12-40", "20261208"):
            with self.subTest(date=invalid), self.assertRaises(ValueError):
                build.parse_gym(RECORD, BASE + PHOTOS.replace("2026-12-03", invalid))
        with self.assertRaises(ValueError):
            build.parse_gym(RECORD, BASE + PHOTOS.replace(" | A. Photographer", " | A | B"))

    def test_contributed_text_displays_literally(self):
        raw = (BASE + PHOTOS).replace("Racks & plates", "<b>Rack & plates</b>").replace("A. Photographer", "<i>Local</i>")
        page = build.gym_page(build.parse_gym(RECORD, raw), build.DEFAULT_REPO)
        self.assertNotIn("<b>Rack", page)
        self.assertNotIn("<i>Local", page)
        self.assertIn("&lt;b&gt;Rack &amp; plates&lt;/b&gt;", page)

    def test_build_under_a_subpath_and_prefilled_issue_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            original = root / RECORD
            original.parent.mkdir(parents=True)
            original.write_text(BASE + PHOTOS, encoding="utf-8")
            with patch.object(build, "ROOT", root):
                build.build("https://github.com/example/gym-directory")
            output = root / "dist"
            detail = Page((output / RECORD.with_name("index.html")).read_text(encoding="utf-8"))
            index = (output / "index.html").read_text(encoding="utf-8")
            self.assertIn(RECORD.parent.as_posix() + "/", Page(index).links)
            self.assertIn("Kettlebells", next(attrs["data-search"] for _, attrs in Page(index).elements if "data-search" in attrs))
            self.assertEqual((output / RECORD).read_bytes(), original.read_bytes())
            prefix = "https://example.org/team/project/"
            absolute = prefix + RECORD.parent.as_posix() + "/"
            self.assertIn(prefix, [urljoin(absolute, href) for href in detail.links])
            self.assertIn(urljoin(absolute, "GYM.md"), [urljoin(absolute, href) for href in detail.links])
            form = next(url for url in detail.links if "update-gym.yml" in url)
            self.assertEqual(parse_qs(urlsplit(form).query), {"template": ["update-gym.yml"], "path": [RECORD.as_posix()]})
            self.assertIn("https://github.com/example/gym-directory/issues/new?template=add-gym.yml", detail.links)
            self.assertIn("https://github.com/example/gym-directory/edit/master/" + RECORD.as_posix(), detail.links)
            self.assertIn("https://github.com/example/gym-directory/blob/master/CONTRIBUTING.md#open-a-pull-request-directly", Page(index).links)
            for tag, attrs in detail.elements:
                if tag in ("link", "script"):
                    asset = urljoin(absolute, attrs.get("src") or attrs.get("href"))
                    self.assertTrue((output / asset[len(prefix):]).is_file(), asset)


if __name__ == "__main__":
    unittest.main()
