#!/usr/bin/env python3
# ponytail: one-shot generator for the DETAILED arena routing/scoring flowchart.
# Re-run to regenerate. Same helper style as scripts/gen-arena-excalidraw.py.
import json

els = []
S = 4000

NAVY = "#1a0c6d"; VIOLET = "#5b4bd6"; RED = "#b0322f"; GREEN = "#2f7d32"; TEAL = "#0b7285"

def shape(kind, id, x, y, w, h, dashed=False, color=NAVY):
    els.append({
        "id": id, "type": kind, "x": x, "y": y, "width": w, "height": h,
        "angle": 0, "strokeColor": color, "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 2,
        "strokeStyle": "dashed" if dashed else "solid",
        "roughness": 0, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": {"type": 3} if kind == "rectangle" else None,
        "seed": S + len(els), "version": 1, "versionNonce": S + len(els),
        "isDeleted": False, "boundElements": [], "updated": 1700000000000,
        "link": None, "locked": False,
    })

def box(id, x, y, w, h, dashed=False, color=NAVY): shape("rectangle", id, x, y, w, h, dashed, color)
def diamond(id, x, y, w, h, color=NAVY): shape("diamond", id, x, y, w, h, False, color)

def text(id, x, y, w, s, size=13, color=NAVY):
    lines = s.count("\n") + 1
    els.append({
        "id": id, "type": "text", "x": x, "y": y, "width": w, "height": 18 * lines,
        "angle": 0, "strokeColor": color, "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 1, "strokeStyle": "solid",
        "roughness": 0, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": None, "seed": S + len(els), "version": 1,
        "versionNonce": S + len(els), "isDeleted": False, "boundElements": [],
        "updated": 1700000000000, "link": None, "locked": False,
        "text": s, "fontSize": size, "fontFamily": 1, "textAlign": "left",
        "verticalAlign": "top", "baseline": 11, "containerId": None,
        "originalText": s, "lineHeight": 1.25,
    })

def arrow(id, x, y, pts, label=None, color=NAVY, dashed=False):
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    els.append({
        "id": id, "type": "arrow", "x": x, "y": y,
        "width": max(xs) - min(xs) or 1, "height": max(ys) - min(ys) or 1,
        "angle": 0, "strokeColor": color, "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 2,
        "strokeStyle": "dashed" if dashed else "solid",
        "roughness": 0, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": {"type": 2}, "seed": S + len(els), "version": 1,
        "versionNonce": S + len(els), "isDeleted": False, "boundElements": [],
        "updated": 1700000000000, "link": None, "locked": False,
        "points": pts, "lastCommittedPoint": None,
        "startBinding": None, "endBinding": None,
        "startArrowhead": None, "endArrowhead": "arrow",
    })
    if label:
        lx = x + pts[-1][0]; ly = y + pts[-1][1]
        text(id + "-lbl", min(x, lx) + 6, min(y, ly) - 18, 240, label, size=11, color=VIOLET)

# ── Title ──
text("title", 40, 20, 1200, "AutoRouter Arena — routing scored end to end (decide → simulate → score → receipt)", size=20)

# ── EigenCompute TEE enclave — everything grader-side runs in here on `arena submit`.
#    Drawn first so it sits behind the boxes it encloses. Inputs + leaderboard are OUTSIDE. ──
box("tee", 18, 250, 1078, 1165, dashed=True, color=TEAL)
text("t-tee", 40, 258, 900,
     "🔒 EigenCompute — Intel TDX enclave (TEE)   ·   hidden-set scoring + signing runs IN HERE   ·   local run.mjs runs OUTSIDE",
     size=15, color=TEAL)

# ── Inputs row ──
box("in-prompt", 40, 70, 300, 150)
text("t-in-prompt", 54, 80, 280, "PromptView  (one per prompt)", size=13)
text("t-in-prompt2", 54, 108, 290,
     "id, text\nsignals { token_estimate, detected_lang,\n  has_code, complexity_band }\noutcomes[model] = { quality, confidence }\n  ← PRECOMPUTED offline (why no live calls)", size=11, color=VIOLET)

box("in-catalog", 370, 70, 280, 150)
text("t-in-catalog", 384, 80, 260, "catalog.json  (ModelCard[])", size=13)
text("t-in-catalog2", 384, 108, 270,
     "per model: tier, open_source,\n  price_per_call, context\nscoring { λ (cost), β (openness),\n  confidence_threshold }", size=11, color=VIOLET)

box("in-mode", 680, 70, 320, 150)
text("t-in-mode", 694, 80, 300, "run mode  (same scoring code)", size=13)
text("t-in-mode2", 694, 108, 310,
     "local : run.mjs over dev set — offline\nhidden: grader in TEE on `arena submit`\nboth use score.mjs / grader/score.ts\n→ identical, deterministic scoring", size=11, color=VIOLET)

# ── Per-prompt loop frame (nested inside the TEE) ──
box("loop", 40, 284, 1046, 876, dashed=True)
text("t-loop", 760, 290, 320, "for each prompt in the eval set  ⟳", color=VIOLET)

# decide (player)
box("decide", 430, 300, 340, 130, color=GREEN)
text("t-decide", 444, 310, 320, "decide(prompt, models)   ← YOUR CODE", size=13, color=GREEN)
text("t-decide2", 444, 338, 330,
     "policy.template.ts — PURE\nno net / fs / clock / rand\nreturns Decision { looper, candidates[] }", size=11)

# validity diamond
diamond("valid", 470, 470, 260, 120)
text("t-valid", 500, 500, 210, "candidates valid?\n(in catalog AND\nhave outcomes)", size=12)

# INVALID branch
box("invalid", 790, 475, 290, 90, color=RED)
text("t-invalid", 804, 486, 270, "INVALID\nrow { quality 0, cost 0, oss false }\ninvalid++ → skip to accumulate", size=11, color=RED)

# switch
diamond("switch", 490, 630, 220, 90)
text("t-switch", 520, 655, 170, "switch\n(dec.looper)", size=12)

# four looper branches — sized to fit inside the loop frame, right lane kept clear
box("lp-single", 55, 760, 210, 150)
text("t-single", 69, 770, 190, "single", size=13)
text("t-single2", 69, 796, 200, "chosen = cand[0]\ncalled = [ cand[0] ]\n\n1 model,\ncheapest path", size=11, color=VIOLET)

box("lp-conf", 290, 760, 235, 150)
text("t-conf", 304, 770, 215, "confidence (escalate)", size=13)
text("t-conf2", 304, 796, 225,
     "for id in cand:\n  called.push(id)\n  if conf(id) ≥ threshold:\n    chosen = id ; break\nelse chosen = last called", size=11, color=VIOLET)

box("lp-rate", 545, 760, 210, 150)
text("t-rate", 559, 770, 190, "ratings (fan out)", size=13)
text("t-rate2", 559, 796, 200, "called = all cand\nchosen = argmax\n  quality\n\nbest of N, pay all", size=11, color=VIOLET)

box("lp-remom", 775, 760, 225, 150)
text("t-remom", 789, 770, 205, "remom (mixture)", size=13)
text("t-remom2", 789, 796, 215,
     "called = cand +\n  aggregator(cand[0])\nquality = min(1,\n  maxQ + 0.03)\nchosen = cand[0]", size=11, color=VIOLET)

# converge → compute
box("compute", 380, 960, 480, 110)
text("t-compute", 394, 970, 460, "resolve outcome for chosen route", size=13)
text("t-compute2", 394, 998, 470,
     "quality = qualityOverride ?? outcomes[chosen].quality\ncost    = Σ price_per_call over EVERY called model\noss     = catalog[chosen].open_source", size=11)

# accumulate
box("accum", 380, 1090, 480, 60)
text("t-accum", 394, 1098, 460,
     "sumQ += quality   sumC += cost   oss += isOss   push row", size=11)

# ── After loop: means + SCORE ──
box("means", 40, 1230, 380, 150, color=RED)
text("t-means", 54, 1240, 360, "after all prompts", size=13, color=RED)
text("t-means2", 54, 1268, 370,
     "mean_quality = sumQ / n\nmean_cost    = sumC / n\noss_rate     = oss / n", size=11)
text("t-means3", 54, 1338, 370, "SCORE = meanQ − λ·meanC + β·ossRate", size=13, color=RED)

# receipt → sign → leaderboard
box("receipt", 450, 1230, 300, 150)
text("t-receipt", 464, 1240, 280, "build receipt", size=13)
text("t-receipt2", 464, 1268, 290,
     "{ score, results_root, policy_hash,\n  eval_set_hash, catalog_hash,\n  grader_address }", size=11, color=VIOLET)

box("sign", 780, 1230, 300, 150)
text("t-sign", 794, 1240, 280, "sign receipt", size=13)
text("t-sign2", 794, 1268, 290,
     "canonicalize → keccak256\ngrader signs (KMS key, in TEE)\nrecoverable via verifyMessage", size=11, color=VIOLET)

box("board", 1110, 1230, 300, 150)
text("t-board", 1124, 1240, 280, "LEADERBOARD", size=13)
text("t-board2", 1124, 1268, 290,
     "append rank · participant ·\n  score · policy_hash\nGET /leaderboard", size=11, color=VIOLET)

# ── Arrows (crisp L-shaped routing; nothing crosses a box) ──
# inputs → decide
arrow("a-p", 190, 220, [[0,0],[0,55],[300,55]], "prompt (+outcomes)")
arrow("a-c", 510, 220, [[0,0],[90,80]], "models")
arrow("a-m", 840, 220, [[0,0],[0,55],[-260,55]], "mode")
# spine
arrow("a-decide-valid", 600, 430, [[0,0],[0,40]])
arrow("a-valid-switch", 600, 590, [[0,0],[0,40]], "yes")
# valid → INVALID (right)
arrow("a-valid-invalid", 730, 530, [[0,0],[60,0]], "no", color=RED)
# switch → each looper
arrow("a-sw-single", 500, 715, [[0,0],[-340,45]], "single")
arrow("a-sw-conf", 545, 720, [[0,0],[-138,40]], "confidence")
arrow("a-sw-rate", 680, 720, [[0,0],[-30,40]], "ratings")
arrow("a-sw-remom", 705, 715, [[0,0],[182,45]], "remom")
# loopers → compute
arrow("a-single-c", 160, 910, [[0,0],[300,50]])
arrow("a-conf-c", 407, 910, [[0,0],[133,50]])
arrow("a-rate-c", 650, 910, [[0,0],[50,50]])
arrow("a-remom-c", 887, 910, [[0,0],[-107,50]])
# compute → accumulate
arrow("a-compute-accum", 620, 1070, [[0,0],[0,20]], "quality, cost, oss")
# INVALID → accumulate, routed down the clear right lane (right of remom)
arrow("a-invalid-accum", 1035, 565, [[0,0],[0,555],[-175,555]], "scored 0", color=RED)
# accumulate → means (after all prompts)
arrow("a-exit", 620, 1150, [[0,0],[0,80],[-390,0]], "after all prompts", color=RED)
# receipt chain
arrow("a-means-receipt", 420, 1305, [[0,0],[30,0]])
arrow("a-receipt-sign", 750, 1305, [[0,0],[30,0]], "signed")
arrow("a-sign-board", 1080, 1305, [[0,0],[30,0]], "append")

doc = {"type": "excalidraw", "version": 2, "source": "arena-routing", "elements": els, "files": {}}
open("docs/arena-routing.excalidraw.json", "w").write(json.dumps(doc, indent=1))
print("wrote docs/arena-routing.excalidraw.json —", len(els), "elements")
