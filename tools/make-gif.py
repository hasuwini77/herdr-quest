#!/usr/bin/env python3
"""Render docs/demo.gif from the synthetic herd (needs Pillow).

  python3 tools/make-gif.py            # 36 frames, 10 fps, 120x34 cells
"""
import io, os, subprocess, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
frames = []
for i in range(36):
    snap = subprocess.run(
        [os.path.join(ROOT, "bin/herdquest"), "--demo", "--snapshot", "--cols", "120",
         "--rows", "34", "--time", "12:00", "--warm", str(16000 + i * 100)],
        check=True, capture_output=True).stdout
    png = os.path.join(ROOT, "docs", ".frame.png")
    subprocess.run([sys.executable, os.path.join(ROOT, "tools/ansi2png.py"), png, "--cell", "6x12"],
                   input=snap, check=True, capture_output=True)
    frames.append(Image.open(png).convert("RGB").copy())
os.remove(png)
frames[0].save(os.path.join(ROOT, "docs/demo.gif"), save_all=True, append_images=frames[1:],
               duration=100, loop=0, optimize=True)
print("wrote docs/demo.gif", len(frames), "frames")
