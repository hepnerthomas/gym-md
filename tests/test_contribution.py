"""Offline regression checks for gym form data and branch handoffs."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import contribution
import prepare_contribution as review
from build import parse_gym

PATH = Path('gyms/us/portland/first-gym/GYM.md')
NEW = {'Gym and branch name': 'First Gym', 'City and two-letter country code': 'Portland, US',
       'Public street address': '100 Market Street', 'Equipment observed': 'Rack (2)\nDumbbells',
       'Source links': 'https://example.org/facility', 'Observation date': '2023-06-20'}
UPDATE = {'Gym record': 'https://gym-md.tech/gyms/us/portland/first-gym/', 'Observation date': '2024-05-15'}


def form(fields):
    return '\n\n'.join(f'### {key}\n\n{value}' for key, value in fields.items())


class IntakeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        path, self.original = contribution.propose(self.root, form(NEW))
        self.assertEqual(path, PATH)
        (self.root / path.parent).mkdir(parents=True)
        (self.root / path).write_text(self.original)

    def test_new_gym_and_existing_collision(self):
        gym = parse_gym(PATH, self.original)
        self.assertEqual(gym.equipment, ['Rack (2)', 'Dumbbells'])
        self.assertEqual(gym.address, '100 Market Street, Portland, US')
        with self.assertRaises(ValueError):
            contribution.propose(self.root, form(NEW))

    def test_photo_only_preserves_inventory_sources_and_dates(self):
        fields = {**UPDATE, 'Equipment to add': '_No response_', 'Equipment photos':
                  '<img width="200" alt="Rack" src="https://github.com/user-attachments/assets/abc" />\n'
                  '2022-06-12 | ![Old rack](https://example.org/photo.png) | J. Smith'}
        _, result = contribution.propose(self.root, form(fields))
        gym = parse_gym(PATH, result)
        self.assertEqual(str(gym.checked), '2023-06-20')
        self.assertEqual(gym.equipment, ['Rack (2)', 'Dumbbells'])
        self.assertEqual([p.caption for p in gym.photos], ['Rack', 'Old rack'])
        self.assertEqual(gym.photos[1].credit, 'J. Smith')
        self.assertEqual(str(gym.photos[1].taken), '2022-06-12')
        (self.root / PATH).write_text(result)
        self.assertEqual(contribution.propose(self.root, form(fields))[1], result)

    def test_corrections_preserve_other_equipment_and_provenance(self):
        fields = {**UPDATE, 'Equipment to remove': '- Rack (2)', 'Equipment to add': 'Rack (3)',
                  'Source links': '[Updated list](https://example.org/new)'}
        _, result = contribution.propose(self.root, form(fields))
        gym = parse_gym(PATH, result)
        self.assertEqual(gym.equipment, ['Dumbbells', 'Rack (3)'])
        self.assertEqual([url for _, url in gym.sources], ['https://example.org/facility', 'https://example.org/new'])
        self.assertEqual(str(gym.checked), '2024-05-15')
        self.assertEqual((self.root / PATH).read_text(), self.original)

    def test_malformed_or_unsafe_records_do_not_write_files(self):
        for overrides in [{'Gym record': '../outside'}, {'Gym record': 'gyms/us/../gym/GYM.md'},
                          {'Equipment photos': '<img alt="test" src="javascript:noop()" />'},
                          {'Equipment photos': '[Photo](https://user:pass@example.org/file)'},
                          {'Equipment to remove': 'Missing rack'}, {'Equipment to remove': 'Rack (2)\nDumbbells'},
                          {'Observation date': '2023-02-30'}, {'Equipment photos': '![x](file:///tmp/test)'}]:
            with self.subTest(fields=overrides), self.assertRaises(ValueError):
                contribution.propose(self.root, form({**UPDATE, 'Source links': 'https://example.org/', **overrides}))
        malicious = self.root / 'gyms' / 'us' / 'alias'
        malicious.symlink_to(self.root / 'gyms' / 'us' / 'portland')
        with self.assertRaises(ValueError):
            contribution.propose(self.root, form({**UPDATE, 'Gym record': 'gyms/us/alias/first-gym/GYM.md'}))
        self.assertEqual((self.root / PATH).read_text(), self.original)
        self.assertIsNone(contribution.propose(self.root, 'ordinary unrelated issue'))


class HandoffTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.issue = {'number': 42, 'body': form(NEW), 'state': 'open'}

    def run_flow(self, remote='', owner=None, same_tree=False, edited=False):
        calls = []
        ref = 'refs/heads/contributions/issue-42'

        def fake_git(*args):
            calls.append(args)
            if args[0] == 'ls-remote':
                return remote
            if args == ('rev-parse', 'FETCH_HEAD'):
                return 'aaa'
            if args[0] == 'show':
                return owner or review.BOT_EMAIL + '\nPrepare gym contribution from issue #42'
            if args == ('write-tree',):
                return 'new-tree'
            if args == ('rev-parse', 'HEAD^{tree}'):
                return 'base-tree'
            if args == ('rev-parse', 'aaa^{tree}'):
                return 'new-tree' if same_tree else 'old-tree'
            return ''

        after = {**self.issue, 'body': 'different'} if edited else self.issue
        with patch.object(review, 'api', side_effect=[self.issue, after]), patch.object(review, 'git', side_effect=fake_git), patch.object(review, 'comment') as comment:
            review.prepare(self.root, 'example/project', 42)
        return calls, comment, ref

    def test_one_branch_one_compare_url_no_pr_api(self):
        calls, comment, ref = self.run_flow()
        self.assertIn(('push', f'--force-with-lease={ref}:', 'origin', f'HEAD:{ref}'), calls)
        self.assertIn('**Maintainers:**', comment.call_args.args[-1])
        url = review.compare_link('example/project', 'contributions/issue-42', 42)
        self.assertTrue(urlsplit(url).path.endswith('master...contributions/issue-42'))
        self.assertIn('Closes #42', parse_qs(urlsplit(url).query)['body'][0])
        calls, _, _ = self.run_flow(remote='aaa', same_tree=True)
        self.assertFalse(any(args[0] == 'push' for args in calls))

    def test_no_overwrite_on_manual_edit_or_superseded_issue(self):
        calls, comment, _ = self.run_flow(remote='aaa', owner='a maintainer')
        self.assertIn('automatic updates have stopped', comment.call_args.args[-1])
        self.assertFalse(any(args[0] == 'push' for args in calls))
        calls, comment, _ = self.run_flow(edited=True)
        self.assertFalse(any(args[0] == 'push' for args in calls))
        comment.assert_not_called()

    def test_only_the_bots_own_comment_is_updated(self):
        body = review.MARKER + '\nold'
        comments = [[{'id': 11, 'user': {'login': 'outsider'}, 'body': body},
                     {'id': 12, 'user': {'login': review.BOT}, 'body': body}]]
        with patch.object(review, 'api', side_effect=[comments, {}]) as api:
            review.comment('example/project', 42, 'new')
        self.assertEqual(api.call_args.args[:2], ('repos/example/project/issues/comments/12', 'PATCH'))
        with patch.object(review, 'api', return_value=comments) as api:
            review.comment('example/project', 42, 'old')
        api.assert_called_once()
