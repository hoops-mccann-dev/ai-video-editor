"""Audit the staged Git snapshot, never copy worktree secrets to output."""
import re
import subprocess
from pathlib import Path, PurePosixPath
from workspace_files import is_agent_source

ROOT = Path(__file__).resolve().parents[1]
PRIVATE_PARTS = frozenset({
    'node_modules', 'private', 'projects', 'recordings', 'exports', 'models',
    'checkpoints', 'credentials', '.codex', '.claude', '.venv', '__pycache__',
    'test-results', 'local-data',
})
MEDIA_SUFFIXES = frozenset({
    '.mp4', '.mov', '.mkv', '.webm', '.wav', '.flac', '.mp3', '.avi', '.raw',
    '.exe', '.dll', '.zip', '.dmp', '.log', '.ttf', '.otf', '.woff', '.woff2',
})
SECRET_PATTERNS = [
    re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
    re.compile(rb'gh[pousr]_[A-Za-z0-9]{30,}'),
    re.compile(rb'github_pat_[A-Za-z0-9_]{40,}'),
    re.compile(rb'sk-(?:proj-)?[A-Za-z0-9_-]{32,}'),
]
# Private coordination and machine context must stay in ignored local-data:
# agent session ids, coordinator wording, decision numbers of the private
# register, and paths into a real person's Videos folder (placeholder names
# such as demo or me are allowed for examples and tests).
PRIVATE_TEXT_PATTERNS = [
    (re.compile(rb'local_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'), 'Agent session id'),
    (re.compile(rb'(?i)\b(?:main|video|urushi|hoi4)[ -]coordinator\b|coordinator[-]notes|machine[-]watch|heavy[-]slot\.sh'), 'Coordinator wording'),
    (re.compile(rb'\bD-[0-9]{3}\b'), 'Private decision number'),
    (re.compile(rb'(?i)users[\\/]+(?!(?:demo|me|user|example|name|<[^>]*>)[\\/])[a-z0-9._-]+[\\/]+videos\b'), 'Path in a real Videos folder'),
]


def audit_text(path: str, data: bytes):
    for pattern, label in PRIVATE_TEXT_PATTERNS:
        if pattern.search(data):
            raise ValueError(label + ' in public content: ' + path)


def audit_blob(path: str, data: bytes, mode: str):
    policy_path = path.casefold()
    parsed = PurePosixPath(policy_path)
    if mode not in {'100644', '100755'}:
        raise ValueError('Symlink/submodule or unsupported Git mode: ' + path)
    if parsed.name == 'claude.local.md':
        raise ValueError('Private Claude project context staged: ' + path)
    if any(part in PRIVATE_PARTS for part in parsed.parts) and not is_agent_source(policy_path):
        raise ValueError('Private/generated path staged: ' + path)
    if policy_path.startswith(('test-results/', 'local-data/')):
        raise ValueError('Private evidence staged: ' + path)
    if policy_path.startswith('fixtures/user-example/') and policy_path != 'fixtures/user-example/readme.md':
        raise ValueError('User example staged: ' + path)
    if parsed.name.startswith('.env') and parsed.name != '.env.example':
        raise ValueError('Environment credentials staged: ' + path)
    if parsed.suffix.lower() in MEDIA_SUFFIXES:
        raise ValueError('Runtime/media binary requires separate permission: ' + path)
    if len(data) > 10 * 1024 * 1024:
        raise ValueError('Large file requires separate review: ' + path)
    if any(pattern.search(data) for pattern in SECRET_PATTERNS):
        raise ValueError('Potential credential in staged content: ' + path)
    audit_text(path, data)
    # Reviewed images only: UI references, documentation screenshots that
    # scripts/capture_screenshots.ts renders from synthetic media, and the
    # project's own brand artwork (the Urushi icon, its renders and the
    # image-model drafts it was traced from).
    brand_art = (
        policy_path == 'apps/desktop/renderer/logo.png'
        or policy_path.startswith('apps/desktop/assets/')
    ) and parsed.suffix in ('.png', '.ico')
    if b'\x00' in data and not (
        (
            policy_path.startswith(('docs/references/screenshots/', 'docs/images/', 'docs/brand/imagegen/', 'docs/design/ui-previews/'))
            and parsed.suffix == '.png'
        )
        or brand_art
    ):
        raise ValueError('Unreviewed binary: ' + path)


class BlobReader:
    """One `git cat-file --batch` process for all blobs (one process per file was too slow)."""

    def __init__(self, root: Path):
        self.proc = subprocess.Popen(['git', 'cat-file', '--batch'], cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def read(self, oid: str) -> bytes:
        self.proc.stdin.write(oid.encode('ascii') + b'\n')
        self.proc.stdin.flush()
        header = self.proc.stdout.readline().split()
        if len(header) != 3 or header[1] != b'blob':
            raise ValueError('Cannot read blob ' + oid)
        data = self.proc.stdout.read(int(header[2]))
        self.proc.stdout.read(1)
        return data

    def close(self):
        self.proc.stdin.close()
        self.proc.wait()


def audit_index(root: Path):
    entries = subprocess.check_output(['git', 'ls-files', '--stage', '-z'], cwd=root).split(b'\0')
    reader = BlobReader(root)
    count = 0
    try:
        for entry in entries:
            if not entry:
                continue
            metadata, raw_path = entry.split(b'\t', 1)
            mode, oid, stage = metadata.decode('ascii').split()
            if stage != '0':
                raise ValueError('Unresolved index conflict')
            audit_blob(raw_path.decode('utf-8'), reader.read(oid), mode)
            count += 1
    finally:
        reader.close()
    if not count:
        raise ValueError('No staged source to audit')
    return count


def audit_range(root: Path, rev_range: str):
    """Audit every blob added or changed by every commit in the range, and each commit message."""
    commits = subprocess.check_output(['git', 'rev-list', '--reverse', rev_range], cwd=root).decode('ascii').split()
    reader = BlobReader(root)
    seen = set()
    try:
        for commit in commits:
            message = subprocess.check_output(['git', 'log', '-1', '--format=%B', commit], cwd=root)
            audit_text('commit ' + commit[:12] + ' message', message)
            raw = subprocess.check_output(
                ['git', 'diff-tree', '-r', '-z', '--no-renames', '--diff-filter=AM', '--root', '--no-commit-id', commit], cwd=root)
            fields = raw.split(b'\0')
            for k in range(0, len(fields) - 1, 2):
                meta, raw_path = fields[k], fields[k + 1]
                if not meta.startswith(b':'):
                    continue
                _, new_mode, _, new_oid, _ = meta[1:].decode('ascii').split()
                key = (new_oid, raw_path)
                if key in seen:
                    continue
                seen.add(key)
                path = raw_path.decode('utf-8')
                try:
                    audit_blob(path, reader.read(new_oid), new_mode)
                except ValueError as error:
                    raise ValueError(f'{error} (commit {commit[:12]})') from None
    finally:
        reader.close()
    return len(commits)


if __name__ == '__main__':
    import sys
    if len(sys.argv) == 2:
        print(f'History audited: {audit_range(ROOT, sys.argv[1])} commits in {sys.argv[1]}. Manual diff review is still required.')
    else:
        print(f'Staged snapshot audited: {audit_index(ROOT)} files. Manual diff review is still required.')
