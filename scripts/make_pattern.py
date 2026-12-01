"""Header decoration: a staggered grid of small Archimedean spirals, drawn as plain vector
paths (crisp in any PDF viewer). Spirals cover the whole header at one low opacity so they never compete with the text.
Prints an inline <svg> element to paste inside <header>."""
import math, sys
W, H = 794, 214                    # header box in CSS px (A4 width)
GAP = float(sys.argv[2]) if len(sys.argv) > 2 else 46.0   # spacing between spirals
RMAX = GAP * 0.24                  # spiral outer radius
TURNS = 2.6
color = sys.argv[1] if len(sys.argv) > 1 else "#9DB8D8"
OPACITY = float(sys.argv[3]) if len(sys.argv) > 3 else 0.3

def smooth(e0, e1, v):
    t = max(0.0, min(1.0, (v - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)

def spiral(cx, cy):
    tmax = TURNS * 2 * math.pi
    a = RMAX / tmax
    pts = []
    for i in range(121):
        t = 0.6 + (tmax - 0.6) * i / 120
        pts.append(f"{cx + a*t*math.cos(-t):.1f},{cy + a*t*math.sin(-t):.1f}")
    return "M" + " L".join(pts)

paths = []
row = 0
y = GAP / 2
while y < H + GAP:
    x = GAP / 2 + (GAP / 2 if row % 2 else 0)
    while x < W + GAP:  # full width
        paths.append(f"<use href='#sp' x='{x:.1f}' y='{y:.1f}'/>")
        x += GAP
    y += GAP * 0.75
    row += 1

print(f'<svg class="pattern" viewBox="0 0 {W} {H}" preserveAspectRatio="xMaxYMin slice" aria-hidden="true">'
      f'<g fill="none" stroke="{color}" stroke-width="1.5" stroke-opacity="{OPACITY}" stroke-linecap="round">'
      f"<defs><path id='sp' d='{spiral(0, 0)}'/></defs>" + "".join(paths) + "</g></svg>")
