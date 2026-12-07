"""Tiles assets/previews/<island>.png into assets/previews/_sheet.png (3x3).
Run with Blender's bundled Python + numpy:  blender -b --factory-startup -P scripts/validation/contact_sheet.py"""
import os
import bpy
import numpy as np

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'previews'))
order = ['forest', 'waterfall', 'village', 'desert', 'farmland', 'watermill', 'frozen', 'volcano', 'crystal']
tiles = []
for k in order:
    im = bpy.data.images.load(os.path.join(root, f'{k}.png'))
    w, h = im.size
    px = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)
    tiles.append(px[::2, ::2])  # half size
th, tw = tiles[0].shape[:2]
sheet = np.zeros((th * 3, tw * 3, 4), dtype=np.float32)
for i, t in enumerate(tiles):
    r, c = 2 - i // 3, i % 3  # image rows are bottom-up
    sheet[r * th:(r + 1) * th, c * tw:(c + 1) * tw] = t
out = bpy.data.images.new('sheet', tw * 3, th * 3)
out.pixels = sheet.ravel()
out.filepath_raw = os.path.join(root, '_sheet.png')
out.file_format = 'PNG'
out.save()
print('[fracture] sheet saved')
