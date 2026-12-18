#!/usr/bin/env python3
"""Traces the P-with-a-tick artwork (a bitmap) into an SVG path, so the logo stays crisp at every size.
   python3 design/brand/trace-mark.py <mark.png> > design/brand/mark-path.txt
Needs: pillow numpy potracer.  Bright pixels become the mark; the dark outline around the tick stays empty."""
import sys, numpy as np
from PIL import Image, ImageFilter
import potrace

im = Image.open(sys.argv[1]).convert('RGB')
W, H = im.size
im = im.resize((W * 3, H * 3), Image.LANCZOS).filter(ImageFilter.GaussianBlur(1.2))   # smooth the stair-steps before tracing
a = np.asarray(im).max(axis=2) > 110                                                    # "is this part of the mark?"
bm = potrace.Bitmap(~a)    # potracer treats False as the shape
plist = bm.trace(turdsize=60, alphamax=1.0, opticurve=True, opttolerance=0.4)
s = 1 / 3                                                                              # back to the original pixel scale
f = lambda p: f'{p.x * s:.1f} {p.y * s:.1f}'
d = []
for c in plist:
    d.append(f'M{f(c.start_point)}')
    for seg in c.segments:
        d.append(f'L{f(seg.c)} L{f(seg.end_point)}' if seg.is_corner else f'C{f(seg.c1)} {f(seg.c2)} {f(seg.end_point)}')
    d.append('Z')
print(f'{W} {H}')
print(' '.join(d))
