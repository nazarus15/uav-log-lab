#!/usr/bin/env python3
"""Порівнює наші парсери зі сторонніми: pymavlink для .bin, blackbox_decode для .bbl. Див. docs/VALIDATION.md.

python3 tools/validate.py [--blackbox-decode ШЛЯХ] лог [лог ...]
"""
import argparse, json, os, re, subprocess, sys, tempfile
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def ours(path, tmp):
    subprocess.run(["node", os.path.join(HERE, "dump.ts"), path, tmp], check=True)
    meta = json.load(open(os.path.join(tmp, "index.json")))
    cols = {(c["table"], c["column"]): np.fromfile(os.path.join(tmp, c["file"]), dtype="<f8") for c in meta["index"]}
    return meta, cols


def check_bin(path, meta, cols):
    from pymavlink import DFReader
    log = DFReader.DFReader_binary(path, zero_time_base=False)
    theirs = {}
    while (m := log.recv_msg()) is not None:
        t = m.get_type()
        row = theirs.setdefault(t, {})
        for k in m._fieldnames:
            v = getattr(m, k)
            if isinstance(v, (int, float)):
                row.setdefault(k, []).append(v)
    bad, n = [], 0
    for t, row in theirs.items():
        for k, v in row.items():
            if (t, k) not in cols:
                continue
            a, b = cols[(t, k)], np.array(v, dtype=float)
            n += len(b)
            if len(a) != len(b):
                bad.append(f"{t}.{k}: рядків {len(a)} і {len(b)}")
                continue
            same = np.isclose(a, b, rtol=1e-6, atol=1e-9, equal_nan=True)
            if not same.all():
                i = int(np.argmin(same))
                bad.append(f"{t}.{k}: різних {int((~same).sum())}, рядок {i}: {a[i]} і {b[i]}")
    missing = [t for t in meta["counts"] if meta["counts"][t] and t not in theirs]
    return n, len(theirs), bad + [f"{t}: є лише в нас ({meta['counts'][t]})" for t in missing]


def check_bbl(path, meta, cols, tool):
    bad, n, fields = [], 0, 0
    for s in meta["sessions"]:
        r = subprocess.run([tool, "--index", str(s["index"] + 1), "--stdout", "--unit-vbat", "raw", "--unit-amperage", "raw", "--unit-frame-time", "us", path], capture_output=True)
        text = r.stdout.decode("latin1").splitlines()
        if len(text) < 2:
            if s["rows"]:
                bad.append(f"запис {s['index'] + 1}: сторонній декодер нічого не прочитав, у нас {s['rows']}")
            continue
        head = [re.sub(r"\s*\(.*\)", "", h).strip() for h in text[0].split(",")]
        rows = [x.split(",") for x in text[1:] if x.count(",") == len(head) - 1]
        it = head.index("loopIteration")
        ours_it = cols[(str(s["index"]), "loopIteration")]
        their_it = np.array([float(x[it]) for x in rows])
        common, ia, ib = np.intersect1d(ours_it, their_it, return_indices=True)
        if len(ours_it) == len(their_it) and len(common) != len(their_it):
            # blackbox_decode не розуміє нового запису «P interval:4» і нумерує кадри підряд: зіставляємо за порядком
            common, ia, ib = their_it, np.arange(len(their_it)), np.arange(len(their_it))
            print(f"    запис {s['index'] + 1}: нумерація ітерацій різна (P interval), зіставлено за порядком кадрів")
        elif len(common) != len(their_it) or len(common) != len(ours_it):
            bad.append(f"запис {s['index'] + 1}: кадрів {len(ours_it)} і {len(their_it)}, спільних {len(common)}")
        for j, h in enumerate(head):
            a = cols.get((str(s["index"]), h))
            if a is None or h == "loopIteration":
                continue
            try:
                b = np.array([float(rows[i][j]) for i in ib])
            except ValueError:
                continue
            a = a[ia]
            fields += 1
            n += len(b)
            d = a != b
            if d.any():
                i = int(np.argmax(d))
                bad.append(f"запис {s['index'] + 1} {h}: різних {int(d.sum())}, ітерація {common[i]}: {a[i]} і {b[i]}")
    return n, fields, bad


p = argparse.ArgumentParser()
p.add_argument("--blackbox-decode", default="blackbox_decode")
p.add_argument("logs", nargs="+")
a = p.parse_args()
failed = 0
for path in a.logs:
    with tempfile.TemporaryDirectory() as tmp:
        try:
            meta, cols = ours(path, tmp)
        except subprocess.CalledProcessError:
            print(f"НЕ ПРОЧИТАНО {os.path.basename(path)}")
            failed += 1
            continue
        n, fields, bad = check_bin(path, meta, cols) if meta["kind"] == "dataflash" else check_bbl(path, meta, cols, a.blackbox_decode)
        print(f"{'ЗБІГ' if not bad else 'РІЗНИЦЯ'} {os.path.basename(path)}: значень {n}, {'типів' if meta['kind'] == 'dataflash' else 'стовпців'} {fields}")
        for b in bad[:12]:
            print("   ", b)
        failed += bool(bad)
sys.exit(1 if failed else 0)
