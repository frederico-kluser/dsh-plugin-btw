#!/usr/bin/env python3
"""roadmap_tool.py — valida e exporta o DAG do ROADMAP.md (somente stdlib).

Uso:
  python3 roadmap_tool.py validate ROADMAP.md                    # 0 = DAG íntegro
  python3 roadmap_tool.py waves    ROADMAP.md                    # ondas (paralelismo) e caminho crítico
  python3 roadmap_tool.py ready    ROADMAP.md --done F0-01,F0-02 # tarefas prontas (ou --from-board: lê o quadro 8.8)
  python3 roadmap_tool.py prompt   ROADMAP.md F1-03              # imprime o prompt (copiar e colar)
  python3 roadmap_tool.py payloads ROADMAP.md [--ids A,B]        # JSON Lines p/ team_task_create (ordem topológica)
  python3 roadmap_tool.py dot      ROADMAP.md                    # grafo em Graphviz DOT
"""
import json
import re
import sys
from collections import defaultdict, deque

EFFORT = {"S": 1.0, "M": 2.0, "L": 4.0, "XL": 8.0, "gate": 0.5}
LABELS = ["Objetivo.", "Entradas.", "Prompt (copiar e colar inteiro)", "Critérios de aceite.", "Como testar.", "Saídas.", "Riscos e mitigação."]


def load(path):
    text = open(path, encoding="utf-8").read()
    m = re.search(r"<!-- dag:json:start -->\s*```json\n(.*?)\n```\s*<!-- dag:json:end -->", text, re.S)
    if not m:
        sys.exit("ERRO: bloco <!-- dag:json:start --> não encontrado")
    tasks = json.loads(m.group(1))["tasks"]
    return text, {t["id"]: t for t in tasks}


def toposort(tasks):
    indeg = {i: len(t["depends_on"]) for i, t in tasks.items()}
    rev = defaultdict(list)
    for i, t in tasks.items():
        for d in t["depends_on"]:
            rev[d].append(i)
    q = deque(sorted(i for i, n in indeg.items() if n == 0))
    order, level = [], {}
    while q:
        n = q.popleft()
        order.append(n)
        level[n] = 1 + max((level[d] for d in tasks[n]["depends_on"]), default=-1)
        for m in sorted(rev[n]):
            indeg[m] -= 1
            if indeg[m] == 0:
                q.append(m)
    return order, level, rev


def block(text, tid):
    """Texto da tarefa: da âncora <a id="f1-03"> até a próxima âncora de tarefa/seção."""
    start = text.find('<a id="%s"></a>' % tid.lower())
    if start < 0:
        return None
    rest = text[start + 1:]
    m = re.search(r'\n<a id="f[0-5]-[a-z0-9]+"></a>\n|\n### Fase |\n## ', rest)
    return text[start: start + 1 + (m.start() if m else len(rest))]


def section(blk, label, nxt):
    i = blk.find("**%s**" % label)
    if i < 0:
        return None
    j = blk.find("**%s**" % nxt, i + 1) if nxt else len(blk)
    return blk[i: j if j > 0 else len(blk)]


def prompt_of(blk):
    m = re.search(r"\*\*Prompt \(copiar e colar inteiro\)\*\*\n\n(`{4,})text\n(.*?)\n\1\n", blk, re.S)
    return m.group(2) if m else None


def validate(path):
    text, tasks = load(path)
    errs = []
    order, level, rev = toposort(tasks)
    for i, t in tasks.items():
        for d in t["depends_on"]:
            if d not in tasks:
                errs.append("%s depende de inexistente %s" % (i, d))
            if d == i:
                errs.append("%s depende de si mesmo" % i)
    if len(order) != len(tasks):
        errs.append("CICLO envolvendo: %s" % sorted(set(tasks) - set(order)))
    # coerência com o grafo mermaid (§8.1)
    mm = re.search(r"```mermaid\nflowchart LR\n(.*?)```", text, re.S)
    if mm:
        edges = set(re.findall(r"^\s+(\w+) --> (\w+)$", mm.group(1), re.M))
        want = {(d.replace("-", "_"), i.replace("-", "_")) for i, t in tasks.items() for d in t["depends_on"]}
        if edges != want:
            errs.append("mermaid ≠ JSON: faltam %s; sobram %s" % (sorted(want - edges)[:5], sorted(edges - want)[:5]))
    for i, t in tasks.items():
        blk = block(text, i)
        if blk is None:
            errs.append("%s: âncora/bloco da tarefa ausente" % i)
            continue
        for lb in LABELS:
            if "**%s**" % lb not in blk:
                errs.append("%s: seção ausente '%s'" % (i, lb))
        if prompt_of(blk) is None:
            errs.append("%s: bloco de prompt não encontrado" % i)
        ac = section(blk, "Critérios de aceite.", "Como testar.") or ""
        if len(re.findall(r"^\s*- \[ \]", ac, re.M)) < 3:
            errs.append("%s: < 3 critérios de aceite" % i)
        row = re.search(r"\| \*\*Depende de\*\* \| (.*?) \|\n", blk)
        if row:
            got = set(re.findall(r"\[(F[0-5]-[A-Z0-9]+)\]", row.group(1)))
            if got != set(t["depends_on"]):
                errs.append("%s: tabela 'Depende de' ≠ JSON (%s × %s)" % (i, sorted(got), sorted(t["depends_on"])))
    covered = {c for t in tasks.values() for c in t["covers"]}
    for c in [f"R{n}" for n in range(1, 9)] + [f"N{n}" for n in range(1, 10)]:
        if c not in covered:
            errs.append("requisito sem tarefa: %s" % c)
    roots = [i for i, t in tasks.items() if not t["depends_on"]]
    sinks = [i for i in tasks if not rev[i]]
    print("nós=%d arestas=%d ondas=%d raízes=%s folhas=%s" % (len(tasks), sum(len(t['depends_on']) for t in tasks.values()),
                                                               1 + max(level.values(), default=0), roots, sinks))
    for e in errs:
        print("ERRO:", e)
    print("OK — DAG íntegro" if not errs else "FALHOU: %d erro(s)" % len(errs))
    return 1 if errs else 0


def waves(path):
    _, tasks = load(path)
    order, level, _ = toposort(tasks)
    by = defaultdict(list)
    for i in order:
        by[level[i]].append(i)
    for lv in sorted(by):
        print("onda %2d: %s" % (lv, ", ".join(by[lv])))
    best, prev = {}, {}
    for n in order:
        ds = tasks[n]["depends_on"]
        w = EFFORT.get(tasks[n]["effort"], 2.0)
        if ds:
            d = max(ds, key=lambda x: best[x])
            best[n], prev[n] = best[d] + w, d
        else:
            best[n], prev[n] = w, None
    end = max(best, key=best.get)
    path_, x = [], end
    while x:
        path_.append(x)
        x = prev[x]
    print("caminho crítico (%.1f): %s" % (best[end], " -> ".join(reversed(path_))))
    return 0


def board_done(text):
    sec = text.split("### 8.8 Quadro de progresso", 1)[-1]
    return {m.group(1) for m in re.finditer(r"\| \[x\] \| \[(F[0-5]-[A-Z0-9]+)\]", sec, re.I)}


def ready(path, args):
    text, tasks = load(path)
    done = set(board_done(text)) if "--from-board" in args else set()
    for a in args:
        if a.startswith("--done"):
            val = a.split("=", 1)[1] if "=" in a else args[args.index(a) + 1]
            done |= {x.strip() for x in val.split(",") if x.strip()}
    order, _, _ = toposort(tasks)
    for i in order:
        if i not in done and all(d in done for d in tasks[i]["depends_on"]):
            t = tasks[i]
            print("%-8s %-4s %-8s hitl=%s  %s" % (i, t["effort"], t["runs_on"], "sim" if t["hitl"] != "none" else "não", t["title"]))
    return 0


def payloads(path, args):
    text, tasks = load(path)
    order, _, _ = toposort(tasks)
    only = None
    for a in args:
        if a.startswith("--ids"):
            val = a.split("=", 1)[1] if "=" in a else args[args.index(a) + 1]
            only = {x.strip() for x in val.split(",")}
    for i in order:
        if only is not None and i not in only:
            continue
        blk = block(text, i) or ""
        ac = section(blk, "Critérios de aceite.", "Como testar.") or ""
        desc = (prompt_of(blk) or "") + "\n\n" + ac.strip()
        print(json.dumps({"id": i, "subject": "%s — %s" % (i, tasks[i]["title"]), "description": desc,
                          "blocked_by": tasks[i]["depends_on"], "write_scopes": tasks[i]["write_scopes"]}, ensure_ascii=False))
    return 0


def main(argv):
    if len(argv) < 3:
        print(__doc__)
        return 2
    cmd, path, rest = argv[1], argv[2], argv[3:]
    if cmd == "validate":
        return validate(path)
    if cmd == "waves":
        return waves(path)
    if cmd == "ready":
        return ready(path, rest)
    if cmd == "payloads":
        return payloads(path, rest)
    if cmd == "dot":
        _, tasks = load(path)
        print("digraph dag {\n  rankdir=LR;")
        for i, t in tasks.items():
            for d in t["depends_on"]:
                print('  "%s" -> "%s";' % (d, i))
        print("}")
        return 0
    if cmd == "prompt":
        text, tasks = load(path)
        tid = rest[0] if rest else ""
        if tid not in tasks:
            print("ID desconhecido: %r" % tid)
            return 2
        print(prompt_of(block(text, tid) or "") or "")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
