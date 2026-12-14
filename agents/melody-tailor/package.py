"""Build a stand-alone source bundle with an explicit allowlist."""
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FILES = ('agent.py', 'demo.py', 'wire_demo.py', 'fetch_users_ping.py',
         'compose.mjs', 'render.mjs', 'requirements.txt',
         'test_agent.py', 'compose.test.mjs', 'AGENT.md', 'package.py', '.gitignore')


def package(target):
    with ZipFile(target, 'x', ZIP_DEFLATED) as bundle:
        bundle.write(HERE / 'README.md', 'README.md')
        bundle.write(HERE / 'README.md', 'agents/melody-tailor/README.md')
        for path in [HERE / name for name in FILES] + [
            ROOT / 'minis/lab/melody-tailor' / name for name in ('music.js', 'sound.js')
        ]:
            bundle.write(path, path.relative_to(ROOT))


if __name__ == '__main__':
    package(sys.argv[1])
