#!/usr/bin/env python3
"""Generates simple PNG icons for the Chrome extension. No dependencies needed."""
import struct, zlib, os

def make_png(size, r, g, b):
    def chunk(name, data):
        c = zlib.crc32(name + data) & 0xffffffff
        return struct.pack('>I', len(data)) + name + data + struct.pack('>I', c)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    raw = b''
    for y in range(size):
        raw += b'\x00'  # filter type
        for x in range(size):
            # Draw a rounded Apple-style circle with gradient feel
            cx, cy = size / 2, size / 2
            dx, dy = x - cx + 0.5, y - cy + 0.5
            dist = (dx*dx + dy*dy) ** 0.5
            radius = size * 0.45
            if dist <= radius:
                alpha_factor = max(0, min(1, (radius - dist) / max(1, radius * 0.1)))
                # Slight highlight at top
                highlight = int(30 * max(0, 1 - dy / radius))
                pr = min(255, int(r + highlight * alpha_factor))
                pg = min(255, int(g + highlight * alpha_factor * 0.8))
                pb = min(255, int(b + highlight * alpha_factor * 0.8))
                raw += bytes([pr, pg, pb])
            else:
                raw += bytes([26, 26, 46])  # background color

    compressed = zlib.compress(raw)
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', ihdr)
           + chunk(b'IDAT', compressed)
           + chunk(b'IEND', b''))
    return png

os.makedirs('icons', exist_ok=True)

# Apple red / accent color matching the extension theme
R, G, B = 233, 69, 96

for size in [16, 48, 128]:
    data = make_png(size, R, G, B)
    path = f'icons/icon{size}.png'
    with open(path, 'wb') as f:
        f.write(data)
    print(f'Created {path} ({size}x{size})')

print('Done! Icons created in icons/')
