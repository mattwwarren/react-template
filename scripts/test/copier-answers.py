"""Compare saved Copier answers for template-output.mjs --update-answers."""

import json, sys
from pathlib import Path
import yaml

mode, *args = sys.argv[1:]
def load(project):
    path = Path(project)
    if path.is_dir(): path /= '.copier-answers.yml'
    value = yaml.safe_load(path.read_text(encoding='utf-8'))
    if not isinstance(value, dict): raise SystemExit(f'{path} did not contain a YAML mapping')
    return path, value

def check_current(args):
    project, template, revision, profile, provider, name, slug, description, port, api_url, mocks = args
    path, answers = load(project)
    expected = {'_src_path': str(Path(template).resolve()), '_commit': revision, 'project_name': name,
                'project_slug': slug, 'profile': profile, 'description': description, 'port': int(port),
                'api_url': api_url, 'use_mocks': mocks == 'true'}
    for key, value in expected.items():
        if answers.get(key) != value: raise SystemExit(f'{path}: expected {key}={value!r}, got {answers.get(key)!r}')
    if type(answers.get('port')) is not int or type(answers.get('use_mocks')) is not bool:
        raise SystemExit(f'{path}: port/use_mocks answer types are wrong')
    if 'auth_enabled' in answers: raise SystemExit(f'{path}: retired auth_enabled answer remains')
    if profile == 'demo' and answers.get('auth_provider') != provider:
        raise SystemExit(f'{path}: expected auth_provider={provider!r}, got {answers.get("auth_provider")!r}')
    if profile == 'minimal' and 'auth_provider' in answers: raise SystemExit(f'{path}: minimal project saved auth_provider')
    package = json.loads((Path(project) / 'package.json').read_text(encoding='utf-8'))
    if package.get('name') != slug or package.get('description') != description:
        raise SystemExit(f'{Path(project) / "package.json"}: generated identity or description differs')

def check_previous(args):
    project, revision = args
    path, answers = load(project)
    if answers.get('_commit') != revision or answers.get('project_name') != 'Test Project':
        raise SystemExit(f'{path}: previous project revision or name changed')
    if type(answers.get('port')) is not int or type(answers.get('use_mocks')) is not bool:
        raise SystemExit(f'{path}: previous project has invalid port or use_mocks types')
    profile, provider = answers.get('profile', 'demo'), answers.get('auth_provider')
    if profile not in ('demo', 'minimal'): raise SystemExit(f'{path}: unsupported profile {profile!r}')
    if profile == 'demo' and provider not in (None, 'none', 'mock', 'ory', 'auth0', 'keycloak', 'cognito'):
        raise SystemExit(f'{path}: unsupported demo provider {provider!r}')
    package = json.loads((Path(project) / 'package.json').read_text(encoding='utf-8'))
    if package.get('name') != answers.get('project_slug', 'test-project'):
        raise SystemExit(f'{Path(project) / "package.json"}: package name does not match saved slug')

def normalize(answers):
    answers.pop('_commit', None); answers.pop('_src_path', None); answers.pop('auth_enabled', None)
    answers['profile'] = answers.get('profile', 'demo')
    if answers['profile'] == 'demo' and answers.get('auth_provider') in (None, '', 'none'):
        answers['auth_provider'] = 'mock'
    return answers

if mode == 'current': check_current(args)
elif mode == 'previous': check_previous(args)
elif mode == 'snapshot':
    path, answers = load(args[0]); Path(args[1]).write_text(json.dumps(normalize(answers), sort_keys=True), encoding='utf-8')
elif mode == 'compare':
    path, answers = load(args[0]); before = json.loads(Path(args[1]).read_text(encoding='utf-8'))
    if normalize(answers) != before: raise SystemExit(f'{path}: saved Copier answers changed during update')
else: raise SystemExit(f'unknown Copier answer check mode: {mode}')
