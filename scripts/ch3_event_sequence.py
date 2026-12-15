#!/usr/bin/env python3
"""第三章 关系的形成与演化：事件序列分析。

数据：datasets/human/<局>/csv/ 的 relation_events（main_eligible=1 的支持/怀疑/未定）、
utterances、player_status、key_events、players。输出到 analysis/ch3/。

基本设计（简化版关系事件分析）：
- 风险集 = 每一段玩家公开发言（警上+放逐讨论，public_prevote=1）× 当天开场在场的其他每名玩家。
- 结果 = 该发言中，发言者对该目标新表达了怀疑（或支持）；已持有同一立场的对子不进入该结果的风险集。
- 解释变量取发言之前的当日状态（同一天内逐段累积，跨天清零）。
- 用逻辑回归估计各机制，并在每段发言内部打乱目标做置换检验（保留每段发言表达的次数）。
用法：python3 scripts/ch3_event_sequence.py [--perm 2000]
"""
import csv, json, random, argparse, collections
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "datasets" / "human"
OUT = ROOT / "analysis" / "ch3"
GAMES = ["H1", "H3", "H6", "H8"]
SPEECH_PHASES = {"campaign", "discussion"}
REL = {"support", "suspect", "undetermined"}


def rd(p):
    with open(p, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def wr(p, rows, fields=None):
    fields = fields or list(dict.fromkeys(k for r in rows for k in r))
    with open(p, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(rows)


def r3(x):
    return "" if x is None else round(float(x), 3)


def logit(X, y, iters=50):
    beta = np.zeros(X.shape[1])
    for _ in range(iters):
        p = 1 / (1 + np.exp(-X @ beta))
        W = p * (1 - p)
        H = X.T @ (X * W[:, None]) + 1e-6 * np.eye(X.shape[1])
        step = np.linalg.solve(H, X.T @ (y - p))
        beta += step
        if np.max(np.abs(step)) < 1e-8:
            break
    p = 1 / (1 + np.exp(-X @ beta))
    H = X.T @ (X * (p * (1 - p))[:, None]) + 1e-6 * np.eye(X.shape[1])
    se = np.sqrt(np.diag(np.linalg.inv(H)))
    return beta, se


def build(g):
    d = DATA / g / "csv"
    P = {r["player_id"]: r for r in rd(d / "players.csv")}
    status = rd(d / "player_status.csv")
    utt = sorted(rd(d / "utterances.csv"), key=lambda u: int(u["utterance_order"]))
    ev = [e for e in rd(d / "relation_events.csv") if e["main_eligible"] == "1" and e["relation"] in REL]
    key = rd(d / "key_events.csv")
    ev_by_u = collections.defaultdict(list)
    for e in ev:
        ev_by_u[e["utterance_id"]].append(e)
    for u in ev_by_u:
        ev_by_u[u].sort(key=lambda e: int(e["evidence_char_start"] or 0))
    key_by_u = collections.defaultdict(list)
    for k in key:
        key_by_u[k["utterance_id"]].append(k)
    return P, status, utt, ev_by_u, key_by_u


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--perm", type=int, default=2000)
    ap.add_argument("--seed", type=int, default=20261215)
    args = ap.parse_args(); random.seed(args.seed); OUT.mkdir(parents=True, exist_ok=True)

    risk = []          # 每行 = (发言, 目标, 结果类型)
    flips, timeline, expressions = [], [], []
    for g in GAMES:
        P, status, utt, ev_by_u, key_by_u = build(g)
        days = sorted({int(u["day"] or 0) for u in utt if u["day"]})
        for day in days:
            alive = {r["player_id"] for r in status if int(r["day"]) == day and r["alive_at_discussion_start"] == "1"}
            state = {}                     # (s,t) -> support/suspect
            sheriff, claim_seer = set(), set()
            insp_wolf, insp_good = set(), set()
            # 之前各天的跳预言家也算公开信息
            for u in utt:
                if int(u["day"] or 0) < day:
                    for k in key_by_u.get(u["utterance_id"], []):
                        if k["event_type"] == "role_claim" and k["value"].lower().startswith("seer"):
                            claim_seer.add(k["actor"])
            for r in status:
                if int(r["day"]) == day and r.get("is_sheriff") == "1" and day > 1:
                    sheriff.add(r["player_id"])
            step = 0
            for u in utt:
                if int(u["day"] or 0) != day:
                    continue
                # 先记录此前公开信息（本段之前的 key events 已在上一轮更新）
                spk = u["speaker_id"]
                is_speech = (u["speaker_kind"] == "player" and u["public_prevote"] == "1"
                             and u["phase"] in SPEECH_PHASES and spk in alive)
                evs = [e for e in ev_by_u.get(u["utterance_id"], []) if e["source"] == spk]
                if is_speech:
                    step += 1
                    new = collections.defaultdict(set)
                    for e in evs:
                        if e["relation"] in ("support", "suspect") and state.get((spk, e["target"])) != e["relation"]:
                            new[e["relation"]].add(e["target"])
                    for t in sorted(alive - {spk}):
                        cur = state.get((spk, t))
                        nD = sum(1 for (a, b), v in state.items() if b == t and a != spk and v == "suspect")
                        nS = sum(1 for (a, b), v in state.items() if b == t and a != spk and v == "support")
                        allies = {b for (a, b), v in state.items() if a == spk and v == "support"}
                        foes = {b for (a, b), v in state.items() if a == spk and v == "suspect"}
                        ally_D = sum(1 for j in allies if state.get((j, t)) == "suspect")
                        ally_S = sum(1 for j in allies if state.get((j, t)) == "support")
                        foe_D = sum(1 for j in foes if state.get((j, t)) == "suspect")
                        base = dict(game=g, day=day, utterance_id=u["utterance_id"], step=step, speaker=spk, target=t,
                                    recip_D=int(state.get((t, spk)) == "suspect"),
                                    recip_S=int(state.get((t, spk)) == "support"),
                                    n_others_D=nD, n_others_S=nS,
                                    ally_D=ally_D, ally_S=ally_S, foe_D=foe_D,
                                    tgt_seer_claim=int(t in claim_seer), tgt_sheriff=int(t in sheriff),
                                    tgt_insp_wolf=int(t in insp_wolf), tgt_insp_good=int(t in insp_good),
                                    spk_prev_opposite=0,
                                    speaker_camp=P[spk]["true_camp"], target_camp=P[t]["true_camp"])
                        for rel in ("suspect", "support"):
                            if cur == rel:
                                continue
                            row = dict(base, outcome=rel, y=int(t in new[rel]),
                                       spk_prev_opposite=int(cur == ("support" if rel == "suspect" else "suspect")))
                            risk.append(row)
                # 更新状态，记录翻转和表达
                for e in evs:
                    if not is_speech:
                        break
                    k_ = (spk, e["target"]); old = state.get(k_)
                    if e["relation"] == "undetermined":
                        state.pop(k_, None); continue
                    if old and old != e["relation"]:
                        prior_keys = [k for uu in utt if int(uu["day"] or 0) == day and int(uu["utterance_order"]) < int(u["utterance_order"])
                                      for k in key_by_u.get(uu["utterance_id"], []) if k["event_type"] in
                                      ("role_claim", "inspection_claim", "sheriff_elected", "self_explosion", "save_claim", "poison_claim", "sheriff_withdrawal")]
                        last = prior_keys[-1] if prior_keys else None
                        flips.append(dict(game=g, day=day, utterance_id=u["utterance_id"], timestamp=u["timestamp"],
                                          source_seat=P[spk]["seat"], target_seat=P[e["target"]]["seat"],
                                          change=f"{old}→{e['relation']}",
                                          source_camp=P[spk]["true_camp"], target_camp=P[e["target"]]["true_camp"],
                                          last_key_event=(f"{last['timestamp']} {last['event_type']} {last['value'][:20]}" if last else ""),
                                          quote=e["evidence_quote"][:60]))
                    if old != e["relation"]:
                        expressions.append(dict(game=g, day=day, step=step, source=spk, target=e["target"], relation=e["relation"],
                                                sheriff=int(spk in sheriff), seer_claim=int(spk in claim_seer)))
                    state[k_] = e["relation"]
                # 本段的公开事件在本段之后生效
                for k in key_by_u.get(u["utterance_id"], []):
                    et, v = k["event_type"], k["value"]
                    if et == "role_claim" and v.lower().startswith("seer"):
                        claim_seer.add(k["actor"])
                    if et in ("sheriff_elected",) and k["actor"]:
                        sheriff = {k["actor"]}
                    if et == "inspection_claim" and "撤回" not in v and k["target"]:
                        (insp_wolf if v.startswith("wolf") else insp_good if v.startswith("good") else set()).add(k["target"])
                if is_speech:
                    timeline.append(dict(game=g, day=day, step=step, utterance_id=u["utterance_id"], timestamp=u["timestamp"],
                                         speaker_seat=P[spk]["seat"],
                                         support_edges=sum(v == "support" for v in state.values()),
                                         suspect_edges=sum(v == "suspect" for v in state.values()),
                                         key_events="|".join(f"{k['event_type']}:{k['value'][:12]}" for k in key_by_u.get(u["utterance_id"], []))))
    wr(OUT / "risk_set.csv", risk)
    wr(OUT / "within_day_timeline.csv", timeline)
    wr(OUT / "stance_flips.csv", flips)

    # ---- 描述：条件概率 ----
    desc = []
    for rel in ("suspect", "support"):
        R = [r for r in risk if r["outcome"] == rel]
        base = np.mean([r["y"] for r in R])
        def add(label, sub):
            if sub:
                desc.append(dict(outcome=rel, condition=label, n=len(sub), events=sum(r["y"] for r in sub),
                                 rate=r3(np.mean([r["y"] for r in sub])), ratio_to_base=r3(np.mean([r["y"] for r in sub]) / base)))
        add("全部（基线）", R)
        add("对方此前怀疑我", [r for r in R if r["recip_D"]])
        add("对方此前支持我", [r for r in R if r["recip_S"]])
        for n in (0, 1, 2):
            add(f"已有 {n} 人怀疑该目标", [r for r in R if r["n_others_D"] == n])
        add("已有 3 人以上怀疑该目标", [r for r in R if r["n_others_D"] >= 3])
        for n in (0, 1):
            add(f"已有 {n} 人支持该目标", [r for r in R if r["n_others_S"] == n])
        add("已有 2 人以上支持该目标", [r for r in R if r["n_others_S"] >= 2])
        add("我支持的人怀疑该目标", [r for r in R if r["ally_D"] > 0])
        add("我支持的人支持该目标", [r for r in R if r["ally_S"] > 0])
        add("我怀疑的人也怀疑该目标", [r for r in R if r["foe_D"] > 0])
        add("目标是跳预言家者", [r for r in R if r["tgt_seer_claim"]])
        add("目标是警长", [r for r in R if r["tgt_sheriff"]])
        add("目标当天被报查杀", [r for r in R if r["tgt_insp_wolf"]])
        add("目标当天被报金水", [r for r in R if r["tgt_insp_good"]])
        add("目标真实为狼（事后对照）", [r for r in R if r["target_camp"] == "wolf"])
        add("目标真实为好人（事后对照）", [r for r in R if r["target_camp"] == "good"])
    wr(OUT / "conditional_rates.csv", desc)

    # ---- 逻辑回归 + 置换检验 ----
    preds = ["recip_D", "recip_S", "n_others_D", "n_others_S", "ally_D", "ally_S", "foe_D", "tgt_seer_claim", "tgt_sheriff",
             "tgt_insp_wolf", "tgt_insp_good", "spk_prev_opposite"]
    model_rows = []
    for rel in ("suspect", "support"):
        R = [r for r in risk if r["outcome"] == rel]
        cols = [p for p in preds if len({r[p] for r in R}) > 1]
        gd = sorted({r["game"] for r in R})[1:]
        names = ["截距"] + cols + [f"局_{x}" for x in gd]
        X = np.array([[1.0] + [float(r[c]) for c in cols] + [float(r["game"] == x) for x in gd] for r in R])
        y = np.array([r["y"] for r in R], float)
        beta, se = logit(X, y)
        # 置换：每段发言内部打乱 y 在目标间的分配
        groups = collections.defaultdict(list)
        for i, r in enumerate(R):
            groups[r["utterance_id"]].append(i)
        test_idx = {c: names.index(c) for c in ("recip_D", "recip_S", "n_others_D", "n_others_S", "ally_D", "ally_S", "foe_D") if c in names}
        null = {c: [] for c in test_idx}
        for _ in range(args.perm):
            yp = y.copy()
            for idx in groups.values():
                vals = yp[idx]; np.random.shuffle(vals); yp[idx] = vals
            b, _ = logit(X, yp, iters=25)
            for c, j in test_idx.items():
                null[c].append(b[j])
        for j, nm in enumerate(names):
            row = dict(outcome=rel, term=nm, coef=r3(beta[j]), se=r3(se[j]), odds_ratio=r3(np.exp(beta[j])),
                       z=r3(beta[j] / se[j]), n=len(R), events=int(y.sum()))
            if nm in null:
                arr = np.array(null[nm])
                row["perm_p_two_sided"] = round((np.sum(np.abs(arr - arr.mean()) >= abs(beta[j] - arr.mean())) + 1) / (len(arr) + 1), 4)
            model_rows.append(row)
    wr(OUT / "logit_models.csv", model_rows)

    # ---- 动态关键人物：表态后被同日后续发言者跟随的比例 ----
    follow = collections.defaultdict(lambda: collections.Counter())
    exp_by = collections.defaultdict(list)
    for e in expressions:
        exp_by[(e["game"], e["day"])].append(e)
    for (g, day), es in exp_by.items():
        for i, e in enumerate(es):
            later = [x for x in es if x["step"] > e["step"] and x["source"] not in (e["source"], e["target"])]
            later_spk = {x["source"] for x in later}
            followed = {x["source"] for x in later if x["target"] == e["target"] and x["relation"] == e["relation"]}
            opposed = {x["source"] for x in later if x["target"] == e["target"] and x["relation"] != e["relation"]}
            c = follow[(g, e["source"])]
            c["expressions"] += 1; c["later_speakers"] += len(later_spk)
            c["followers"] += len(followed); c["opposers"] += len(opposed)
            c["sheriff"] = max(c["sheriff"], e["sheriff"]); c["seer_claim"] = max(c["seer_claim"], e["seer_claim"])
    players = {g: {r["player_id"]: r for r in rd(DATA / g / "csv" / "players.csv")} for g in GAMES}
    infl = []
    for (g, p), c in follow.items():
        infl.append(dict(game=g, seat=players[g][p]["seat"], name=players[g][p]["display_name"],
                         true_camp=players[g][p]["true_camp"], ever_sheriff=c["sheriff"], seer_claimant=c["seer_claim"],
                         expressions=c["expressions"], followers=c["followers"], opposers=c["opposers"],
                         follow_rate=r3(c["followers"] / c["later_speakers"]) if c["later_speakers"] else ""))
    infl.sort(key=lambda r: (-(r["follow_rate"] or 0) if r["expressions"] >= 4 else 1, r["game"]))
    wr(OUT / "dynamic_influence.csv", infl)

    # ---- 图：第 1 天逐段累积边数 ----
    import matplotlib
    matplotlib.use("Agg")
    from matplotlib import font_manager as _fm
    cjk = [f for f in _fm.fontManager.ttflist if any(k in f.name for k in ("PingFang", "Heiti", "Noto Sans CJK", "Noto Sans SC", "Source Han", "WenQuanYi", "Arial Unicode", "Hiragino Sans GB", "Microsoft YaHei"))]
    if not cjk:
        print("未找到中文字体，跳过出图（其余结果已输出）")
        print("written to", OUT, "risk rows", len(risk), "flips", len(flips)); return
    import matplotlib.pyplot as plt
    from matplotlib import font_manager
    plt.rcParams["font.family"] = cjk[0].name
    for f in ["PingFang SC", "Heiti SC", "STHeiti", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", "Arial Unicode MS"]:
        if any(f == x.name for x in font_manager.fontManager.ttflist):
            plt.rcParams["font.family"] = f; break
    plt.rcParams["axes.unicode_minus"] = False
    fig, axes = plt.subplots(1, 4, figsize=(13, 3.4), sharey=True)
    for ax, g in zip(axes, GAMES):
        T = [t for t in timeline if t["game"] == g and t["day"] == 1]
        xs = [t["step"] for t in T]
        ax.plot(xs, [t["suspect_edges"] for t in T], color="#c0392b", lw=2, label="怀疑")
        ax.plot(xs, [t["support_edges"] for t in T], color="#1e8a5f", lw=2, ls="--", label="支持")
        for t in T:
            if "sheriff_elected" in t["key_events"]:
                ax.axvline(t["step"], color="#888", lw=1, ls=":")
                ax.text(t["step"], ax.get_ylim()[1] * 0.02 + 0.5, " 警长产生", fontsize=8, color="#555")
        ax.set_title(f"{g} 第1天", fontsize=11)
        ax.set_xlabel("玩家发言序号", fontsize=9)
        ax.spines[["top", "right"]].set_visible(False)
        ax.tick_params(labelsize=8)
    axes[0].set_ylabel("当前有效边数", fontsize=9)
    axes[0].legend(frameon=False, fontsize=8)
    fig.tight_layout(); fig.savefig(OUT / "fig_day1_timeline.png", dpi=200); plt.close(fig)

    R = [r for r in risk if r["outcome"] == "suspect"]
    labels = ["0", "1", "2", "3+"]
    rates = [np.mean([r["y"] for r in R if (min(r["n_others_D"], 3) == k)]) for k in range(4)]
    ns = [sum(1 for r in R if min(r["n_others_D"], 3) == k) for k in range(4)]
    fig, ax = plt.subplots(figsize=(4.6, 3.2))
    ax.bar(labels, rates, color="#c0392b", width=0.55)
    for i, (v, n) in enumerate(zip(rates, ns)):
        ax.text(i, v + 0.002, f"{v:.3f}\n(n={n})", ha="center", fontsize=8)
    ax.set_xlabel("发言前已怀疑该目标的其他玩家数", fontsize=9)
    ax.set_ylabel("本段新表达怀疑的概率", fontsize=9)
    ax.spines[["top", "right"]].set_visible(False); ax.tick_params(labelsize=8)
    ax.set_ylim(0, max(rates) * 1.35)
    fig.tight_layout(); fig.savefig(OUT / "fig_bandwagon.png", dpi=200); plt.close(fig)
    print("written to", OUT, "risk rows", len(risk), "flips", len(flips))


if __name__ == "__main__":
    main()
