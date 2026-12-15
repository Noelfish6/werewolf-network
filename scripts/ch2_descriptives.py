#!/usr/bin/env python3
"""第二章 支持—怀疑网络结构画像：描述统计。

只读 datasets/human/<局>/csv/，输出到 analysis/ch2/。
口径：
- 每日投票前快照，分母一律用 analysis_known_mask（A）=1 的方向；NA 不当 0。
- 支持/怀疑在同一方向上互斥，合起来视为符号网络（+ / -）。
- 真实身份只用于事后对照；公开信息（警长、跳预言家、查验声称）单独列出。
用法：python3 scripts/ch2_descriptives.py [--perm 5000]
"""
import csv, json, random, argparse, collections, itertools
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "datasets" / "human"
OUT = ROOT / "analysis" / "ch2"
GAMES = ["H1", "H3", "H6", "H8"]
RULES = {"H1": "预女猎白", "H3": "预女猎白", "H6": "白狼王+守卫", "H8": "白狼王+守卫"}

# 跳预言家名单默认从 key_events 自动识别（当天及之前声称过预言家）。
# 如组内对某局某天的对跳认定不同，在这里手动覆盖，例如 {("H8", 1): ["H8-P07", "H8-P08"]}
SEER_CLAIM_OVERRIDE = {}


def rd(path):
    with open(path, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def wr(path, rows, fields=None):
    fields = fields or list(rows[0].keys())
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)


def r3(x):
    return "" if x is None else round(x, 3)


def ratio(a, b):
    return a / b if b else None


def load(g):
    d = DATA / g / "csv"
    G = {
        "players": {r["player_id"]: r for r in rd(d / "players.csv")},
        "dyads": rd(d / "snapshot_dyads.csv"),
        "status": rd(d / "player_status.csv"),
        "key": rd(d / "key_events.csv"),
        "utt": rd(d / "utterances.csv"),
    }
    G["days"] = sorted({int(r["day"]) for r in G["dyads"]})
    return G


def day_layers(G, day):
    known, S, D = set(), set(), set()
    for r in G["dyads"]:
        if int(r["day"]) != day or r["analysis_known_mask"] != "1":
            continue
        e = (r["source"], r["target"])
        known.add(e)
        if r["support"] == "1":
            S.add(e)
        if r["suspect"] == "1":
            D.add(e)
    return known, S, D


def seer_claimants(G, g, day):
    if (g, day) in SEER_CLAIM_OVERRIDE:
        return set(SEER_CLAIM_OVERRIDE[(g, day)])
    out = set()
    for k in G["key"]:
        if k["event_type"] == "role_claim" and int(k["day"] or 0) <= day:
            v = k["value"].strip().lower()
            if v.startswith("seer") and k["actor"] == (k["target"] or k["actor"]):
                out.add(k["actor"])
    return out


def inspection_edges(G, day):
    """查验声称：报金水→对应支持，报查杀→对应怀疑。只取当天，忽略撤回的条目。"""
    sup, sus = set(), set()
    for k in G["key"]:
        if k["event_type"] != "inspection_claim" or int(k["day"] or 0) != day:
            continue
        v = k["value"]
        if "撤回" in v:
            continue
        e = (k["actor"], k["target"])
        if v.startswith("good"):
            sup.add(e)
        elif v.startswith("wolf"):
            sus.add(e)
    return sup, sus


def signed_triads(S, D):
    sign = {}
    for a, b in S | D:
        key = frozenset((a, b))
        s = 1 if (a, b) in S else -1
        if key in sign and sign[key] != s:
            sign[key] = 0  # 双向矛盾（一方支持、一方怀疑）
        else:
            sign.setdefault(key, s)
    nodes = {x for k in sign for x in k}
    bal = unbal = 0
    types = collections.Counter()
    for a, b, c in itertools.combinations(sorted(nodes), 3):
        ss = [sign.get(frozenset(p)) for p in ((a, b), (b, c), (a, c))]
        if None in ss or 0 in ss:
            continue
        neg = ss.count(-1)
        types[f"{3-neg}+{neg}-"] += 1
        if neg % 2 == 0:
            bal += 1
        else:
            unbal += 1
    mixed = sum(1 for v in sign.values() if v == 0)
    return bal, unbal, mixed, types


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--perm", type=int, default=5000)
    ap.add_argument("--seed", type=int, default=20261215)
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    random.seed(args.seed)

    data = {g: load(g) for g in GAMES}
    gd_rows, nd_rows, node_rows, kp_rows, side_rows = [], [], [], [], []
    cache = {}

    for g, G in data.items():
        P = G["players"]
        result = next((k["value"] for k in G["key"] if k["event_type"] == "game_result"), "")
        per_node = collections.defaultdict(collections.Counter)
        for day in G["days"]:
            known, S, D = day_layers(G, day)
            cache[(g, day)] = (known, S, D)
            st = {r["player_id"]: r for r in G["status"] if int(r["day"]) == day}
            cells = collections.Counter(r["cell_status"] for r in G["dyads"] if int(r["day"]) == day)
            alive = [p for p, r in st.items() if r.get("alive_at_prevote") == "1"]
            mutS = sum(1 for a, b in S if (b, a) in S) // 2
            mutD = sum(1 for a, b in D if (b, a) in D) // 2
            cross = sum(1 for a, b in S if (b, a) in D)
            insp_s, insp_d = inspection_edges(G, day)
            bal, unbal, mixed, types = signed_triads(S, D)
            no_disc = cells.get("NA_NO_DISCUSSION", 0) > 0 and not known
            sheriff = [p for p, r in st.items() if r.get("is_sheriff") == "1"]
            gd_rows.append({
                "game": g, "rules": RULES[g], "result": result, "day": day,
                "alive_prevote": len(alive), "known_dyads": len(known),
                "no_discussion_day": int(no_disc),
                "pending_dyads": cells.get("NA_PENDING", 0),
                "support_edges": len(S), "suspect_edges": len(D),
                "support_density": r3(ratio(len(S), len(known))),
                "suspect_density": r3(ratio(len(D), len(known))),
                "support_mutual_dyads": mutS, "suspect_mutual_dyads": mutD,
                "support_reciprocity": r3(ratio(2 * mutS, len(S))),
                "suspect_reciprocity": r3(ratio(2 * mutD, len(D))),
                "support_vs_suspect_dyads": cross,
                "support_from_inspection_claim": len(S & insp_s),
                "suspect_from_inspection_claim": len(D & insp_d),
                "balanced_triads": bal, "unbalanced_triads": unbal,
                "triad_types": json.dumps(dict(types), ensure_ascii=False),
                "sheriff": "|".join(P[p]["seat"] for p in sheriff),
                "seer_claimant_seats": "|".join(sorted((P[p]["seat"] for p in seer_claimants(G, g, day)), key=int)),
            })
            if not known:
                continue

            # 发言顺序：当天放逐讨论阶段（非警上）首次公开发言的名次；没有则用警上
            first = {}
            for phase_ok in (lambda ph: ph not in ("campaign", "setup"), lambda ph: ph == "campaign"):
                for u in sorted((u for u in G["utt"] if int(u["day"] or 0) == day), key=lambda u: int(u["utterance_order"])):
                    if u["speaker_kind"] == "player" and u["public_prevote"] == "1" and u["speaker_id"] and phase_ok(u["phase"]):
                        first.setdefault(u["speaker_id"], int(u["utterance_order"]))
                if first:
                    break
            rank = {p: i + 1 for i, p in enumerate(sorted(first, key=first.get))}
            claim = seer_claimants(G, g, day)

            for p in P:
                c = collections.Counter(
                    out_known=sum(1 for a, b in known if a == p), in_known=sum(1 for a, b in known if b == p),
                    out_S=sum(1 for a, b in S if a == p), out_D=sum(1 for a, b in D if a == p),
                    in_S=sum(1 for a, b in S if b == p), in_D=sum(1 for a, b in D if b == p))
                if c["out_known"] == 0 and c["in_known"] == 0:
                    continue
                per_node[p].update(c)
                per_node[p]["days"] += 1
                nd_rows.append({
                    "game": g, "day": day, "player_id": p, "seat": P[p]["seat"], "name": P[p]["display_name"],
                    "true_camp": P[p]["true_camp"], "camp_status": P[p]["camp_status"], "true_role": P[p]["true_role"],
                    "is_sheriff": int(p in sheriff), "seer_claimant": int(p in claim),
                    "speech_rank": rank.get(p, ""), **c,
                    "in_S_rate": r3(ratio(c["in_S"], c["in_known"])), "in_D_rate": r3(ratio(c["in_D"], c["in_known"])),
                    "out_S_rate": r3(ratio(c["out_S"], c["out_known"])), "out_D_rate": r3(ratio(c["out_D"], c["out_known"])),
                })

            # 关键人物（静态）：当日支持入度前三，附警长/跳预言家标记，提示规则性中心
            ins = collections.Counter(b for a, b in S)
            for p, n in ins.most_common(3):
                kp_rows.append({"game": g, "day": day, "seat": P[p]["seat"], "name": P[p]["display_name"],
                                "in_support": n, "in_known": sum(1 for a, b in known if b == p),
                                "is_sheriff": int(p in sheriff), "seer_claimant": int(p in claim),
                                "true_camp": P[p]["true_camp"], "camp_status": P[p]["camp_status"]})

            # 站边：对当天仍在场的跳预言家的净立场（支持=+1，怀疑=-1）；少于两人对跳则不计
            claim = {c_ for c_ in claim if any(b == c_ for a, b in known)}
            if len(claim) >= 2:
                for p in sorted(P, key=lambda x: int(P[x]["seat"])):
                    if p in claim or not any(a == p for a, b in known):
                        continue
                    net = {c_: (1 if (p, c_) in S else -1 if (p, c_) in D else 0) for c_ in claim}
                    pos = [c_ for c_, v in net.items() if v > 0]
                    neg = [c_ for c_, v in net.items() if v < 0]
                    if len(pos) == 1:
                        side = P[pos[0]]["seat"]
                    elif len(pos) > 1:
                        side = "多方支持"
                    elif neg and len(neg) == len(claim) - 1:
                        side = P[next(c_ for c_ in claim if c_ not in neg)]["seat"] + "（排除法）"
                    else:
                        side = "未表态"
                    seat_of = {P[c_]["seat"]: c_ for c_ in claim}
                    pick = seat_of.get(side.replace("（排除法）", ""))
                    side_rows.append({"game": g, "day": day, "seat": P[p]["seat"], "name": P[p]["display_name"],
                                      "true_camp": P[p]["true_camp"], "side_with_seat": side,
                                      "side_true_role": P[pick]["true_role"] if pick else "",
                                      "side_true_camp": P[pick]["true_camp"] if pick else "",
                                      **{f"to_seat{P[c_]['seat']}": net[c_] for c_ in sorted(claim, key=lambda x: int(P[x]["seat"]))}})

        exiled = {k["target"]: k["day"] for k in G["key"] if k["event_type"] == "exile" and k["target"]}
        for p, c in per_node.items():
            node_rows.append({
                "game": g, "player_id": p, "seat": P[p]["seat"], "name": P[p]["display_name"],
                "true_role": P[p]["true_role"], "role_status": P[p]["role_status"],
                "true_camp": P[p]["true_camp"], "camp_status": P[p]["camp_status"],
                "ever_sheriff": int(any(r["player_id"] == p and r.get("is_sheriff") == "1" for r in G["status"])),
                "ever_seer_claimant": int(p in seer_claimants(G, g, max(G["days"]))),
                "exiled_day": exiled.get(p, ""), "analysable_days": c["days"],
                **{k: c[k] for k in ("out_known", "in_known", "out_S", "out_D", "in_S", "in_D")},
                "in_S_rate": r3(ratio(c["in_S"], c["in_known"])), "in_D_rate": r3(ratio(c["in_D"], c["in_known"])),
                "out_S_rate": r3(ratio(c["out_S"], c["out_known"])), "out_D_rate": r3(ratio(c["out_D"], c["out_known"])),
            })

    wr(OUT / "game_day_metrics.csv", gd_rows)
    wr(OUT / "node_day_metrics.csv", nd_rows)
    wr(OUT / "node_metrics.csv", node_rows)
    wr(OUT / "key_person_static.csv", kp_rows)
    if side_rows:
        fields = list(dict.fromkeys(k for r in side_rows for k in r))
        wr(OUT / "seer_side_taking.csv", side_rows, fields)

    # ---- 阵营分块密度 + 置换检验 ----
    def block_counts(camp_of, days_filter, confirmed_only=False):
        n = collections.Counter(); s = collections.Counter(); d = collections.Counter()
        for (g, day), (known, S, D) in cache.items():
            if not days_filter(day):
                continue
            P = data[g]["players"]
            for e in known:
                a, b = e
                if confirmed_only and not (P[a]["camp_status"] == "confirmed" and P[b]["camp_status"] == "confirmed"):
                    continue
                k = (camp_of[g][a], camp_of[g][b])
                n[k] += 1; s[k] += e in S; d[k] += e in D
        return n, s, d

    true_camp = {g: {p: r["true_camp"] for p, r in data[g]["players"].items()} for g in GAMES}
    scopes = {"第1天": lambda d: d == 1, "全部白天": lambda d: True}
    block_rows, perm_rows = [], []
    for scope, f in scopes.items():
        for conf in (False, True):
            n, s, d = block_counts(true_camp, f, conf)
            for k in [("good", "good"), ("good", "wolf"), ("wolf", "good"), ("wolf", "wolf")]:
                block_rows.append({"scope": scope, "sample": "仅旁白确认身份" if conf else "全部（含推定）",
                                   "source_camp": k[0], "target_camp": k[1], "known_dyads": n[k],
                                   "support_density": r3(ratio(s[k], n[k])), "suspect_density": r3(ratio(d[k], n[k]))})

        def stats(camp_of):
            n, s, d = block_counts(camp_of, f)
            gg, gw, ww = ("good", "good"), ("good", "wolf"), ("wolf", "wolf")
            return {
                "好人怀疑狼 − 好人怀疑好人": ratio(d[gw], n[gw]) - ratio(d[gg], n[gg]),
                "狼支持狼 − 好人支持好人": ratio(s[ww], n[ww]) - ratio(s[gg], n[gg]),
                "好人怀疑好人 − 狼怀疑狼": ratio(d[gg], n[gg]) - ratio(d[ww], n[ww]),
            }
        obs = stats(true_camp)
        null = collections.defaultdict(list)
        for _ in range(args.perm):
            perm = {}
            for g in GAMES:
                ps = list(true_camp[g]); labels = [true_camp[g][p] for p in ps]
                random.shuffle(labels); perm[g] = dict(zip(ps, labels))
            for k, v in stats(perm).items():
                null[k].append(v)
        for k, v in obs.items():
            p = (sum(1 for x in null[k] if x >= v) + 1) / (args.perm + 1)
            perm_rows.append({"scope": scope, "statistic": k, "observed": r3(v),
                              "null_mean": r3(sum(null[k]) / len(null[k])), "p_one_sided": round(p, 4),
                              "n_perm": args.perm})
    wr(OUT / "camp_block_density.csv", block_rows)
    wr(OUT / "camp_permutation_test.csv", perm_rows)

    # ---- 按真实身份/阵营汇总个体位置（合并比率 = 总边数 / 总可分析方向） ----
    role_rows = []
    for key in ("true_camp", "true_role"):
        groups = collections.defaultdict(list)
        for r in node_rows:
            groups[r[key]].append(r)
        for k, rs in sorted(groups.items(), key=lambda kv: kv[0] or "unknown"):
            k = k or "unknown"
            tot = {c: sum(r[c] for r in rs) for c in ("out_known", "in_known", "out_S", "out_D", "in_S", "in_D")}
            role_rows.append({"group_by": key, "group": k, "players": len(rs),
                              "in_S_rate": r3(ratio(tot["in_S"], tot["in_known"])), "in_D_rate": r3(ratio(tot["in_D"], tot["in_known"])),
                              "out_S_rate": r3(ratio(tot["out_S"], tot["out_known"])), "out_D_rate": r3(ratio(tot["out_D"], tot["out_known"]))})
    wr(OUT / "role_position_summary.csv", role_rows)
    print("written to", OUT)


if __name__ == "__main__":
    main()
