#!/usr/bin/env python3
# ponytail: one-shot generator for the arena architecture diagram. Re-run to regenerate.
import json

els = []
S = 2000  # seed base

def box(id, x, y, w, h, dashed=False, color="#1a0c6d"):
    els.append({
        "id": id, "type": "rectangle", "x": x, "y": y, "width": w, "height": h,
        "angle": 0, "strokeColor": color, "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 2,
        "strokeStyle": "dashed" if dashed else "solid",
        "roughness": 1, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": {"type": 3}, "seed": S + len(els), "version": 1,
        "versionNonce": S + len(els), "isDeleted": False, "boundElements": [],
        "updated": 1700000000000, "link": None, "locked": False,
    })

def text(id, x, y, w, s, size=14, color="#1a0c6d"):
    lines = s.count("\n") + 1
    els.append({
        "id": id, "type": "text", "x": x, "y": y, "width": w, "height": 20 * lines,
        "angle": 0, "strokeColor": color, "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 1, "strokeStyle": "solid",
        "roughness": 1, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": None, "seed": S + len(els), "version": 1,
        "versionNonce": S + len(els), "isDeleted": False, "boundElements": [],
        "updated": 1700000000000, "link": None, "locked": False,
        "text": s, "fontSize": size, "fontFamily": 1, "textAlign": "left",
        "verticalAlign": "top", "baseline": 11, "containerId": None,
        "originalText": s, "lineHeight": 1.25,
    })

def arrow(id, x, y, dx, dy, label=None):
    els.append({
        "id": id, "type": "arrow", "x": x, "y": y, "width": abs(dx), "height": abs(dy),
        "angle": 0, "strokeColor": "#1a0c6d", "backgroundColor": "transparent",
        "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid",
        "roughness": 1, "opacity": 100, "groupIds": [], "frameId": None,
        "roundness": {"type": 2}, "seed": S + len(els), "version": 1,
        "versionNonce": S + len(els), "isDeleted": False, "boundElements": [],
        "updated": 1700000000000, "link": None, "locked": False,
        "points": [[0, 0], [dx, dy]], "lastCommittedPoint": None,
        "startBinding": None, "endBinding": None,
        "startArrowhead": None, "endArrowhead": "arrow",
    })
    if label:
        text(id + "-lbl", x + min(0, dx) + 8, y + min(0, dy) - 22, abs(dx) or 160, label, size=12, color="#5b4bd6")

# Player (left)
box("box-player", 40, 200, 240, 150)
text("t-player", 60, 214, 200, "PLAYER\n(you)")
text("t-player2", 60, 258, 210, "write decide() in\npolicy.template.ts\narena submit --participant zeeshan", size=11, color="#5b4bd6")

# EigenCompute TDX enclave (center) — big dashed box
box("box-eigen", 380, 60, 420, 490, dashed=True)
text("t-eigen", 400, 72, 380, "EigenCompute — Intel TDX (enclave)")

# Grader inside enclave
box("box-grader", 410, 120, 360, 400)
text("t-grader", 430, 134, 320, "GRADER  ✍  (POST /submit)")
text("t-grader2", 430, 176, 330,
     "1. transpile(policy)\n"
     "2. runPolicy → decisions (sandboxed,\n"
     "     NO network / NO live inference)\n"
     "3. score: look up precomputed\n"
     "     {quality, cost} for chosen model\n"
     "4. policy_hash = keccak256(policy)\n"
     "5. build receipt {score, results_root,\n"
     "     policy_hash, eval_set_hash,\n"
     "     catalog_hash, grader_address}\n"
     "6. sign receipt (KMS-derived key)",
     size=11)
text("t-graderkey", 430, 492, 330, "grader key 0x…  (recoverable via verifyMessage)", size=11, color="#5b4bd6")

# Hidden eval set (sealed) — parked in the empty lower band of the grader box, clear of text
box("box-eval", 440, 350, 300, 74, dashed=True, color="#b0322f")
text("t-eval", 452, 362, 285, "HIDDEN eval set (sealed):\nprompts + precomputed\nper-model {quality, cost}", size=11, color="#b0322f")

# Leaderboard (right, outside enclave)
box("box-board", 880, 200, 260, 200)
text("t-board", 900, 214, 220, "LEADERBOARD  (GET /leaderboard)")
text("t-board2", 900, 256, 240,
     "rank · participant · score\n· policy_hash\n\n#1  zeeshan   0.82\n    policy 0x0e6e9c…bf04b0", size=11, color="#5b4bd6")

# Arrows
arrow("a-submit", 285, 250, 120, 0, "policy source")
arrow("a-receipt", 775, 300, 100, 30, "signed receipt")
arrow("a-append", 775, 360, 100, 20, "append")

doc = {"type": "excalidraw", "version": 2, "source": "arena", "elements": els, "files": {}}
open("docs/arena-architecture.excalidraw.json", "w").write(json.dumps(doc, indent=1))
print("wrote docs/arena-architecture.excalidraw.json —", len(els), "elements")
