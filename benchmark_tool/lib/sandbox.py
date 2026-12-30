"""Exécution du code Python écrit par un modèle, dans un bac à sable (30/12) : on compare les vrais résultats aux
résultats attendus, au lieu de faire relire le code par un juge, qui se trompe en le déroulant de tête.

Isolation par `bwrap` (Linux) : ni réseau, ni fichiers personnels (seul /usr est visible, en lecture seule), ni autres
programmes, ni variables d'environnement ; mémoire, processeur, processus et durée limités. Sans bwrap (autre système,
paquet absent, espaces de noms interdits) ou avec BENCHMARK_RUN_CODE=0, le code n'est JAMAIS exécuté : available()
renvoie False et le test est noté par le juge (`checks.judge_criteria`).

Un test porte `code_tests` : {"name": "<fonction ou classe demandée>", "cases": [{"name", "expr", "expected" | "raises",
"setup"?}]}. `setup` (instructions) puis `expr` (expression) sont écrits par nous et évalués après le code du modèle."""
import ast
import functools
import json
import os
import re
import shutil
import subprocess

PYTHON = "/usr/bin/python3"  # celui du système : /usr est le seul dossier visible
TOTAL_SEC = 20

# Lancé dans le bac à sable, reçoit {code, cases} sur son entrée standard et écrit une ligne JSON par cas.
# Les sorties du code du modèle partent dans /dev/null : seul `out` (copie de la sortie d'origine) est lu.
RUNNER = r'''
import json, os, resource, signal, sys
job = json.load(sys.stdin)
out = os.fdopen(os.dup(1), "w")
null = os.open("/dev/null", os.O_RDWR)
for fd in (0, 1, 2):
    os.dup2(null, fd)
for limit, value in ((resource.RLIMIT_AS, 512 << 20), (resource.RLIMIT_FSIZE, 1 << 20), (resource.RLIMIT_CPU, 15),
                     (resource.RLIMIT_NPROC, 8), (resource.RLIMIT_NOFILE, 32), (resource.RLIMIT_CORE, 0)):
    resource.setrlimit(limit, (value, value))

class TooLong(BaseException):
    pass

def alarm(*_):
    raise TooLong

def plain(value):
    """tuples = listes, comme dans le JSON des résultats attendus ; bool et int restent distincts"""
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    return value

def same(a, b):
    if isinstance(a, bool) != isinstance(b, bool):
        return False
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(map(same, a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) < 1e-9
    return type(a) is type(b) and a == b

def limited(action):
    signal.setitimer(signal.ITIMER_REAL, 2)
    try:
        return action(), None
    except TooLong:
        return None, "trop long (plus de 2 s)"
    except BaseException as e:
        return None, type(e).__name__
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)

def say(**line):
    out.write(json.dumps(line) + "\n")
    out.flush()

signal.signal(signal.SIGALRM, alarm)
space = {"__name__": "solution"}  # les exemples sous « if __name__ == "__main__" » ne sont pas lancés
_, error = limited(lambda: exec(compile(job["code"], "solution", "exec"), space))
if error:
    say(load=error)
else:
    for i, case in enumerate(job["cases"]):
        def run():
            exec(case.get("setup", ""), space)
            return plain(eval(case["expr"], space))
        value, error = limited(run)
        if "raises" in case:
            ok = error == case["raises"]
        else:
            ok = error is None and limited(lambda: same(value, case["expected"]))[0] is True
        shown = limited(lambda: repr(value)[:80])[0]
        say(case=i, ok=ok, got=error or shown or "?")
'''


def _command() -> list[str]:
    links = [arg for name in ("bin", "lib", "lib64") if os.path.exists(f"/usr/{name}")
             for arg in ("--symlink", f"usr/{name}", f"/{name}")]
    return ["bwrap", "--unshare-all", "--unshare-user", "--disable-userns", "--cap-drop", "ALL", "--die-with-parent", "--new-session",
            "--clearenv", "--ro-bind", "/usr", "/usr", *links, "--proc", "/proc", "--dev", "/dev",
            "--size", str(16 << 20), "--tmpfs", "/tmp", "--chdir", "/tmp", PYTHON, "-I", "-c", RUNNER]


def _run(code: str, cases: list[dict]) -> list[dict]:
    """Lignes écrites par RUNNER ; incomplètes si le code a dépassé une limite."""
    proc = subprocess.Popen(_command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            env={"PATH": "/usr/bin:/bin"})
    try:
        stdout, _ = proc.communicate(json.dumps({"code": code, "cases": cases}).encode(), timeout=TOTAL_SEC)
    except subprocess.TimeoutExpired:
        proc.kill()  # tout ce qui tourne dans le bac à sable s'arrête avec bwrap
        stdout, _ = proc.communicate()
    lines = []
    for line in stdout.decode("utf-8", "replace").splitlines():
        try:
            lines.append(json.loads(line))
        except ValueError:
            pass  # ligne coupée
    return lines


@functools.cache
def available() -> bool:
    """Vérifié par un vrai essai : bwrap peut être installé mais interdit (AppArmor, conteneur)."""
    if os.environ.get("BENCHMARK_RUN_CODE") == "0" or not shutil.which("bwrap") or not os.path.exists(PYTHON):
        return False
    try:
        return _run("def f(): return 1", [{"expr": "f()", "expected": 1}]) == [{"case": 0, "ok": True, "got": "1"}]
    except OSError:
        return False


def extract_code(response: str, name: str) -> str | None:
    """Dernier bloc de code qui définit `name` (un modèle montre souvent l'ancien code, puis le corrigé) ; sans bloc,
    la réponse entière si c'est du Python."""
    blocks = re.findall(r"^[ \t]*```[^\n]*\n(.*?)^[ \t]*```", response, re.DOTALL | re.MULTILINE) or [response]
    defines = re.compile(rf"^\s*(?:async\s+)?(?:def|class)\s+{re.escape(name)}\b", re.MULTILINE)
    candidates = [b for b in blocks if defines.search(b)]
    for block in reversed(candidates):
        try:
            ast.parse(block)
            return block
        except (SyntaxError, ValueError):
            continue
    return candidates[-1] if candidates else None  # code invalide : l'erreur de syntaxe sera signalée


def score_code(response: str, tests: dict) -> tuple[int, str, str]:
    """(note, points forts, points faibles) : 1 + 4 × part des cas justes, arrondi vers le bas."""
    code = extract_code(response, tests["name"])
    if code is None:
        return 1, "", f"aucun code définissant « {tests['name']} » dans la réponse"
    cases = tests["cases"]
    lines = _run(code, cases)
    load = next((line["load"] for line in lines if "load" in line), None)
    if load:
        return 1, "", f"le code ne se charge pas : {load}"
    results = {line["case"]: line for line in lines if "case" in line}
    ok = [c["name"] for i, c in enumerate(cases) if results.get(i, {}).get("ok") is True]
    bad = [f"{c['name']} (obtenu : {results[i]['got'] if i in results else 'arrêté'})"
           for i, c in enumerate(cases) if results.get(i, {}).get("ok") is not True]
    return (1 + 4 * len(ok) // len(cases), f"code exécuté, cas justes : {', '.join(ok)}" if ok else "",
            f"code exécuté, cas faux : {' ; '.join(bad)}" if bad else "")
