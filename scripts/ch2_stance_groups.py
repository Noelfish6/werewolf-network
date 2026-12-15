#!/usr/bin/env python3
"""第二章 2.4 抱团群组：用网页同一份 dist/stance-groups.js 计算每日投票前快照的群组，
再与真实阵营对照。输出 analysis/ch2/stance_groups*.csv。
用法：python3 scripts/ch2_stance_groups.py [--perm 5000]
"""
import csv, json, subprocess, random, argparse, collections, itertools
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
DATA, OUT = ROOT / "datasets" / "human", ROOT / "analysis" / "ch2"
GAMES = ["H1", "H3", "H6", "H8"]
rd = lambda p: list(csv.DictReader(open(p, encoding="utf-8-sig")))

NODE = r"""
const SG=require(process.argv[1]);
const inp=JSON.parse(require('fs').readFileSync(0,'utf8'));
const out=inp.map(s=>({game:s.game,day:s.day,groups:SG.groupsAt({alive:new Set(s.alive),out:new Set(),edges:s.edges})}));
process.stdout.write(JSON.stringify(out));
"""

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--perm", type=int, default=5000); ap.add_argument("--seed", type=int, default=20261215)
    a = ap.parse_args(); random.seed(a.seed)
    snaps, players = [], {}
    for g in GAMES:
        players[g] = {r["player_id"]: r for r in rd(DATA / g / "csv" / "players.csv")}
        st = rd(DATA / g / "csv" / "player_status.csv")
        D = rd(DATA / g / "csv" / "snapshot_dyads.csv")
        for day in sorted({int(r["day"]) for r in D}):
            edges = [{"layer": L, "source": r["source"], "target": r["target"]} for r in D if int(r["day"]) == day and r["analysis_known_mask"] == "1"
                     for L in ("support", "suspect") if r[L] == "1"]
            if not edges: continue
            alive = [r["player_id"] for r in st if int(r["day"]) == day and r["alive_at_prevote"] == "1"]
            snaps.append({"game": g, "day": day, "alive": alive, "edges": edges})
    res = json.loads(subprocess.run(["node", "-e", NODE, str(ROOT / "dist" / "stance-groups.js")], input=json.dumps(snaps),
                                    capture_output=True, text=True, check=True).stdout)
    camp = lambda g, p: players[g][p]["true_camp"]
    seat = lambda g, p: players[g][p]["seat"]
    rows, pair_rows = [], []
    # 每个“理由”（同一图层、同一目标）算一个群组；成员相同的理由在网页上共用轮廓
    for s in res:
        g, day = s["game"], s["day"]
        for grp in s["groups"]:
            for rs in grp["reasons"]:
                m = grp["members"]; cs = [camp(g, p) for p in m]
                rows.append({"game": g, "day": day, "layer": rs["layer"], "target_seat": seat(g, rs["target"]),
                             "target_camp": camp(g, rs["target"]), "size": len(m),
                             "member_seats": "|".join(sorted((seat(g, p) for p in m), key=int)),
                             "n_good": cs.count("good"), "n_wolf": cs.count("wolf"),
                             "camp_pure": int(len(set(cs)) == 1), "shared_outline_with": len(grp["reasons"]) - 1})
    with open(OUT / "stance_groups.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)

    # 同组共现对子：两人至少共同属于一个群组
    def co_pairs(layer=None, day1=False):
        P = set()
        for s in res:
            if day1 and s["day"] != 1: continue
            for grp in s["groups"]:
                if layer and not any(r["layer"] == layer for r in grp["reasons"]): continue
                for x, y in itertools.combinations(sorted(grp["members"]), 2): P.add((s["game"], s["day"], x, y))
        return P
    def same_share(P, cmap):
        return sum(cmap[g][x] == cmap[g][y] for g, d, x, y in P) / len(P) if P else None
    true = {g: {p: r["true_camp"] for p, r in players[g].items()} for g in GAMES}
    summary = []
    for scope, d1 in (("第1天", True), ("全部白天", False)):
        for layer, lab in ((None, "支持或怀疑"), ("support", "共同支持"), ("suspect", "共同怀疑")):
            P = co_pairs(layer, d1); obs = same_share(P, true)
            # 置换：每局内打乱阵营标签
            null = []
            for _ in range(a.perm):
                perm = {}
                for g in GAMES:
                    ps = list(true[g]); lb = [true[g][p] for p in ps]; random.shuffle(lb); perm[g] = dict(zip(ps, lb))
                null.append(same_share(P, perm))
            p = (sum(x >= obs for x in null) + 1) / (a.perm + 1)
            summary.append({"scope": scope, "group_type": lab, "co_member_pairs": len(P), "same_camp_share": round(obs, 3),
                            "null_mean": round(sum(null) / len(null), 3), "p_one_sided": round(p, 4)})
        R = [r for r in rows if (r["day"] == 1) == d1 or not d1]
        for layer in ("support", "suspect"):
            X = [r for r in R if r["layer"] == layer]
            summary.append({"scope": scope, "group_type": f"{'支持' if layer=='support' else '怀疑'}群组概况",
                            "co_member_pairs": "", "same_camp_share": "", "null_mean": "", "p_one_sided": "",
                            "n_groups": len(X), "mean_size": round(sum(r["size"] for r in X) / len(X), 2) if X else "",
                            "camp_pure_share": round(sum(r["camp_pure"] for r in X) / len(X), 3) if X else "",
                            "target_is_wolf_share": round(sum(r["target_camp"] == "wolf" for r in X) / len(X), 3) if X else "",
                            "groups_with_wolf_member": sum(r["n_wolf"] > 0 for r in X),
                            "wolf_in_group_targeting_wolf": sum(r["n_wolf"] for r in X if r["target_camp"] == "wolf")})
    with open(OUT / "stance_groups_summary.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(dict.fromkeys(k for r in summary for k in r))); w.writeheader(); w.writerows(summary)
    # 跨群组：一名玩家同时在几个群组
    multi = collections.Counter()
    for s in res:
        cnt = collections.Counter(p for grp in s["groups"] for r in grp["reasons"] for p in grp["members"])
        for p, c in cnt.items(): multi[(s["game"], s["day"], c)] += 1
    print("written")

if __name__ == "__main__": main()
