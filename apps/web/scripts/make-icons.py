#!/usr/bin/env python3
"""Draws the Tally app icon (a white check on a blue rounded square) to PNG files, with no dependencies.
Run: python3 apps/web/scripts/make-icons.py   (writes apps/web/public/icon-*.png)"""
import math, struct, zlib, pathlib

BLUE = (27, 100, 190)          # --accent
WHITE = (255, 255, 255)

def png(path, w, h, rgba):
    raw = b''.join(b'\x00' + bytes(rgba[y * w * 4:(y + 1) * w * 4]) for y in range(h))
    def chunk(t, d): c = struct.pack('>I', len(d)) + t + d; return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    pathlib.Path(path).write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))

def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))

def render(size, radius, scale):
    """radius: corner radius as a fraction of size (0.5 would be a circle, 0 a full-bleed square). scale: size of the check."""
    pts = [(0.27, 0.52), (0.43, 0.68), (0.74, 0.32)]
    pts = [(0.5 + (x - 0.5) * scale, 0.5 + (y - 0.5) * scale) for x, y in pts]
    half = 0.0425 * scale
    out = bytearray(size * size * 4)
    ss = 3
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    u, v = (x + (sx + .5) / ss) / size, (y + (sy + .5) / ss) / size
                    # rounded square coverage
                    cx, cy = min(max(u, radius), 1 - radius), min(max(v, radius), 1 - radius)
                    inside = math.hypot(u - cx, v - cy) <= radius if radius > 0 else True
                    if not inside: continue
                    d = min(seg_dist(u, v, *pts[0], *pts[1]), seg_dist(u, v, *pts[1], *pts[2]))
                    c = WHITE if d <= half else BLUE
                    r += c[0]; g += c[1]; b += c[2]; a += 1
            n = ss * ss
            i = (y * size + x) * 4
            if a: out[i:i + 4] = bytes((round(r / a), round(g / a), round(b / a), round(255 * a / n)))
    return out

pub = pathlib.Path(__file__).resolve().parent.parent / 'public'
for name, size, radius, scale in [('icon-192.png', 192, 0.22, 1.0), ('icon-512.png', 512, 0.22, 1.0), ('icon-maskable-512.png', 512, 0.0, 0.72), ('apple-touch-icon.png', 180, 0.0, 0.9)]:
    png(pub / name, size, size, render(size, radius, scale)); print('wrote', name)
