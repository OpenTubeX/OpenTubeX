#!/usr/bin/env python3
"""Compile the lib/ and ui/ changes of our shaka-player patch into the minified file the app runs.

Usage: python3 _scripts/shaka/compilePatch.py WORK_DIR

The first run clones the installed shaka-player version to WORK_DIR/src and applies the
patch's lib/ and ui/ changes there. Edit the sources in WORK_DIR/src and run it again to
refresh patches/shaka-player@<version>.patch. Needs Java, Git and pnpm.

After a version bump without a patch yet, the clone starts unpatched: port the changes of
the previous patch to WORK_DIR/src, then run it again.

Shaka's own build compiles the sources. Its unpatched output must equal the published file,
and the names Closure Compiler chose there are pinned for the patched build. The result keeps
the line layout of the published file, so the patch only contains what changed.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUNDLE = 'shaka-player.ui-es2021'
# Shaka's package.json takes a fork of the library from Git, which only changes files outside this build
CLOSURE_LIBRARY = 'google-closure-library@20230802.0.0'


def run(*command, cwd=ROOT, **options):
    return subprocess.run(command, cwd=cwd, check=True, text=True, **options)


def read(path):
    with open(path, encoding='utf-8') as file:
        return file.read()


def write(path, text):
    with open(path, 'w', encoding='utf-8') as file:
        file.write(text)


def patch_state(patch):
    """Identify the patch that a work directory's sources belong to."""
    return hashlib.sha256(read(patch).encode()).hexdigest() if os.path.exists(patch) else 'no patch'


def check_patch(patch, state, work):
    """Stop unless the repository's patch is the one that the work directory's sources are based on."""
    if read(state) != patch_state(patch):
        sys.exit(f'{os.path.relpath(patch, ROOT)} changed since {work} last matched it, use a new directory and '
                 'move your changes there')


def prepare(work, version, patch):
    """Clone Shaka twice, one copy with our changes, and install what its build needs."""
    src, base = os.path.join(work, 'src'), os.path.join(work, 'base')
    run('git', '-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth', '1', '--branch', f'v{version}',
        'https://github.com/shaka-project/shaka-player.git', src)
    run('git', 'worktree', 'add', '--quiet', '--detach', base, cwd=src)
    compiler = json.loads(read(os.path.join(src, 'package.json')))['devDependencies']['google-closure-compiler-java']
    write(os.path.join(work, 'package.json'), '{"private": true}\n')
    run('pnpm', 'add', '--silent', '--ignore-workspace', '--ignore-scripts', '--config.node-linker=hoisted',
        f'google-closure-compiler-java@{compiler}', CLOSURE_LIBRARY, cwd=work)
    for checkout in (src, base):
        os.symlink(os.path.join(work, 'node_modules'), os.path.join(checkout, 'node_modules'))
    if os.path.exists(patch):
        run('git', 'apply', '--include=lib/*', '--include=ui/*', patch, cwd=src)


def build(checkout, version, maps, pinned):
    """Compile the UI bundle of a checkout. Runs in its own process, as it changes Shaka's build modules."""
    os.chdir(checkout)
    sys.path.insert(0, os.path.join(checkout, 'build'))
    import build as shaka_build
    import compiler
    import generateLocalizations

    shaka_build.release_closure_defines[-1] = f'shaka.Player.version="v{version}"'
    compile_js = compiler.ClosureCompiler.compile

    def compile_with_maps(self, options, force=False):
        map_options = []
        if os.path.basename(self.compiled_js_path).startswith(BUNDLE):
            for kind in ('variable', 'property'):
                path = os.path.join(maps, kind)
                if pinned:
                    map_options.append(f'--{kind}_map_input_file={path}')
                map_options.append(f'--{kind}_renaming_report={path}{".new" if pinned else ""}')
        return compile_js(self, map_options + list(options), True)

    compiler.ClosureCompiler.compile = compile_with_maps
    os.makedirs('dist', exist_ok=True)
    os.makedirs(maps, exist_ok=True)
    bundle = shaka_build.Build()
    # Like the npm package's ui bundle, see allBuilds in Shaka's build/all.py
    ok = bundle.parse_build(['+@complete', '-@msf', '-@mkv'], checkout)
    bundle.add_closure()
    ok = ok and bundle.add_core()
    bundle.generate_localizations(generateLocalizations.DEFAULT_LOCALES, True)
    ok = ok and bundle.build_worker_bundle('ECMASCRIPT_2021', True, False)
    ok = ok and compiler.ClosureCompiler(bundle.include, BUNDLE).compile(
        shaka_build.common_closure_opts + shaka_build.common_closure_defines +
        ['--language_out', 'ECMASCRIPT_2021'] +
        shaka_build.release_closure_opts + shaka_build.release_closure_defines, True)
    sys.exit(0 if ok else 'Compiling failed, see the errors above')


def compile_checkout(checkout, version, maps, pinned):
    run(sys.executable, os.path.abspath(__file__), '--build', checkout, version, maps, str(int(pinned)))
    return read(os.path.join(checkout, 'dist', f'{BUNDLE}.js'))


def move_pinned_names(maps):
    """
    Closure Compiler numbers the names it creates itself, and code we add shifts the numbers. Move the pins
    of the names that shifted, and return whether any did.
    """
    moved = False
    for kind in ('variable', 'property'):
        path = os.path.join(maps, kind)
        pinned = [line.rsplit(':', 1) for line in read(path).splitlines() if ':' in line]
        current = {line.rsplit(':', 1)[0] for line in read(f'{path}.new').splitlines() if ':' in line}
        taken = {name for name, _ in pinned}
        for entry in pinned:
            number = re.search(r'JSC\$(\d+)_', entry[0])
            if entry[0] in current or number is None:
                continue
            for shift in (1, -1, 2, -2, 3, -3):
                name = f'{entry[0][:number.start(1)]}{int(number[1]) + shift}{entry[0][number.end(1):]}'
                if name in current and name not in taken:
                    entry[0] = name
                    moved = True
                    break
        write(path, ''.join(f'{name}:{value}\n' for name, value in pinned))
    return moved


def tokenize(code):
    """Return the code's tokens, each with the whitespace before it, and the whitespace at the end."""
    tokens, space = [], ''
    for token in re.findall(r'[\w$]+|\s+|[^\w$\s]', code):
        if token.isspace():
            space += token
        else:
            tokens.append((token, space))
            space = ''
    return tokens, space


def keep_layout(published, compiled):
    """Put the compiled code on the line layout of the published file."""
    old, end = tokenize(published)
    new, _ = tokenize(compiled)
    with tempfile.TemporaryDirectory() as directory:
        paths = []
        for name, tokens in (('old', old), ('new', new)):
            paths.append(os.path.join(directory, name))
            # Longer whitespace than a space or line break is part of a string, not of the layout
            write(paths[-1], ''.join(f'{repr(space) if len(space) > 1 else ""}{token}\n' for token, space in tokens))
        # Much faster than difflib for hundreds of thousands of tokens
        edits = subprocess.run(['diff', '--minimal', *paths], capture_output=True, text=True, check=False).stdout
    result, position = [], 0
    for edit in re.finditer(r'^(\d+)(?:,(\d+))?([acd])(\d+)(?:,(\d+))?$', edits, re.MULTILINE):
        old_start, old_end = int(edit[1]), int(edit[2] or edit[1])
        new_start, new_end = int(edit[4]), int(edit[5] or edit[4])
        if edit[3] == 'a':
            old_start, old_end = old_start + 1, old_start
        elif edit[3] == 'd':
            new_start, new_end = new_start + 1, new_start
        result += old[position:old_start - 1] + new[new_start - 1:new_end]
        position = old_end
    result += old[position:]

    code, previous = [], ''
    for token, space in result:
        if not space and re.match(r'[\w$]', previous) and re.match(r'[\w$]', token):
            space = ' '
        code.append(space + token)
        previous = token[-1]
    return ''.join(code) + end


def check_same_code(merged, compiled):
    """Fail unless both files have the same syntax tree."""
    script = '''
const { createRequire } = require('node:module')
const { readFileSync } = require('node:fs')
const { parse } = createRequire(createRequire(process.cwd() + '/package.json').resolve('eslint'))('espree')
const [merged, compiled] = process.argv.slice(1).map(path => JSON.stringify(
  parse(readFileSync(path, 'utf8'), { ecmaVersion: 'latest' }),
  (key, value) => key === 'start' || key === 'end' ? undefined : typeof value === 'bigint' ? String(value) : value))
if (merged !== compiled) throw new Error('Keeping the line layout changed the code')
'''
    run('node', '-e', script, merged, compiled)


def main(work):
    version = json.loads(read(os.path.join(ROOT, 'node_modules/shaka-player/package.json')))['version']
    patch = os.path.join(ROOT, f'patches/shaka-player@{version}.patch')
    src, base, maps = (os.path.join(work, name) for name in ('src', 'base', 'maps'))
    package, dist = os.path.join(work, 'package'), f'dist/{BUNDLE}.js'
    # Names the patch that src was made from or last written to, so that neither an interrupted
    # setup nor sources older than the repository's patch can replace it
    state = os.path.join(work, 'patch-state')
    if not os.path.exists(work):
        os.makedirs(work)
        prepare(work, version, patch)
        write(state, patch_state(patch))
    if not os.path.exists(state):
        sys.exit(f'The setup of {work} did not finish, use a new directory')
    if version != json.loads(read(os.path.join(src, 'package.json')))['version']:
        sys.exit(f'{src} is not Shaka {version}, use a new directory')
    check_patch(patch, state, work)

    # pnpm unpacks the published package without our patch
    shutil.rmtree(package, ignore_errors=True)
    run('pnpm', 'patch', f'shaka-player@{version}', '--edit-dir', package, '--ignore-existing', stdout=subprocess.DEVNULL)
    published = read(os.path.join(package, dist))
    if not os.path.exists(maps):
        # Moved into place at the end, so that a failed run starts over
        unpinned = f'{maps}.tmp'
        if compile_checkout(base, version, unpinned, pinned=False) != published:
            sys.exit("The unpatched build differs from the published file: check Shaka's build/all.py for new options")
        os.rename(unpinned, maps)

    for _ in range(4):
        compiled = compile_checkout(src, version, maps, pinned=True)
        if not move_pinned_names(maps):
            break
    merged = keep_layout(published, compiled)
    write(os.path.join(package, dist), merged)
    check_same_code(os.path.join(package, dist), os.path.join(src, dist))

    changed = run('git', 'diff', '--name-only', 'HEAD', '--', 'lib', 'ui', cwd=src, capture_output=True).stdout.split()
    for path in changed:
        shutil.copyfile(os.path.join(src, path), os.path.join(package, path))
    if os.path.exists(patch):
        run('git', 'apply', '--include=*.d.ts', patch, cwd=package)
    # Compiling takes a while, in which a pull or another checkout can replace the patch
    check_patch(patch, state, work)
    run('pnpm', 'patch-commit', package)
    write(state, patch_state(patch))
    print(f'Updated {os.path.relpath(patch, ROOT)}: {len(changed)} source files')


if __name__ == '__main__':
    if sys.argv[1:2] == ['--build']:
        build(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5] == '1')
    elif len(sys.argv) == 2:
        main(os.path.abspath(sys.argv[1]))
    else:
        sys.exit(__doc__)
