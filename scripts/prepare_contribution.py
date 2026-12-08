"""Maintain one proposed branch and one compare-link comment per gym issue."""

import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlencode

from contribution import FormError, propose

BOT = 'github-actions[bot]'
BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com'
MARKER = '<!-- gym-md:contribution -->'


def git(*args):
    return subprocess.run(['git', *args], check=True, text=True, stdout=subprocess.PIPE).stdout.strip()


def api(endpoint, method='GET', body=None, pages=False):
    args = ['gh', 'api', '--method', method, endpoint]
    if pages:
        args.extend(['--paginate', '--slurp'])
    if body is not None:
        args.extend(['--input', '-'])
    output = subprocess.run(args, input=json.dumps(body) if body is not None else None,
                            text=True, stdout=subprocess.PIPE, check=True).stdout
    return json.loads(output)


def comment(repo, number, message):
    endpoint = f'repos/{repo}/issues/{number}/comments'
    body = MARKER + '\n' + message
    for page in api(endpoint + '?per_page=100', pages=True):
        for entry in page:
            if entry['user']['login'] == BOT and entry['body'].startswith(MARKER + '\n'):
                if entry['body'] != body:
                    api(f"repos/{repo}/issues/comments/{int(entry['id'])}", 'PATCH', {'body': body})
                return
    api(endpoint, 'POST', {'body': body})


def compare_link(repo, branch, number):
    params = urlencode({'expand': '1', 'title': f'Update gym inventory from issue #{number}',
                        'body': f'Closes #{number}\n\nReview the inventory, sources, and photo evidence in the proposed change.'})
    return f'https://github.com/{repo}/compare/master...{branch}?{params}'


def issue_is_current(endpoint, before):
    now = api(endpoint)
    return now['state'] == 'open' and before['body'] == now['body']


def prepare(root, repo, number):
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo) or type(number) is not int or number <= 0:
        raise ValueError('Invalid repository or issue number.')
    endpoint = f'repos/{repo}/issues/{number}'
    issue = api(endpoint)
    if issue['state'] != 'open' or 'pull_request' in issue:
        return
    try:
        proposed = propose(root, issue['body'] or '')
    except ValueError as error:
        detail = str(error) if isinstance(error, FormError) else 'Check the format of the record and its evidence links.'
        if issue_is_current(endpoint, issue):
            comment(repo, number, f'{detail} Edit the issue to try again. The proposal has not been updated.')
        return
    if proposed is None:
        return
    path, body = proposed
    # Only validated record paths can be staged. Never execute code from a contribution branch.
    branch = f'contributions/issue-{number}'
    ref = 'refs/heads/' + branch
    subject = f'Prepare gym contribution from issue #{number}'
    remote = git('ls-remote', '--heads', 'origin', ref)
    previous = ''
    if remote:
        git('fetch', '--no-tags', 'origin', ref)
        previous = git('rev-parse', 'FETCH_HEAD')
        identity = git('show', '-s', '--format=%ce%n%s', previous)
        if identity != BOT_EMAIL + '\n' + subject:
            comment(repo, number, 'This branch contains changes made outside the form. A maintainer can update it directly; automatic updates have stopped.')
            return
    target = root / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(body, encoding='utf-8')
    git('add', '--', path.as_posix())
    tree = git('write-tree')
    base_tree = git('rev-parse', 'HEAD^{tree}')
    previous_tree = git('rev-parse', previous + '^{tree}') if previous else base_tree
    if not issue_is_current(endpoint, issue):
        return
    if tree != previous_tree:
        git('-c', f'user.name={BOT}', '-c', f'user.email={BOT_EMAIL}',
            'commit', '--allow-empty', '-m', subject)
        # A maintainer's simultaneous push or a competing branch creation makes this fail safely.
        git('push', f'--force-with-lease={ref}:{previous}', 'origin', f'HEAD:{ref}')
    if tree == base_tree:
        comment(repo, number, 'These details already match the current directory. Edit this issue to suggest a different change.')
        return
    url = compare_link(repo, branch, number)
    file_url = f'https://github.com/{repo}/blob/{branch}/{path.as_posix()}'
    comment(repo, number, f'Thanks for the submission. [View the proposed gym file]({file_url}). '
            f'**Maintainers:** [open the pull request]({url}) and request another maintainer’s review. '
            'Editing this issue refreshes the proposed branch.')


if __name__ == '__main__':
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text(encoding='utf-8'))
    prepare(Path.cwd(), os.environ['GITHUB_REPOSITORY'], event['issue']['number'])
