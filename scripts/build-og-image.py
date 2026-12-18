# Draws og-image.png (1200x630), the link preview for social sharing: the masthead's
# type on warm paper, a journal page and a 合格 stamp. Uses the system's IPA Gothic
# (Japanese) and DejaVu/FreeSerif (Latin + Vietnamese): python3 scripts/build-og-image.py
import os
from PIL import Image, ImageDraw, ImageFont
W, H = 1200, 630
PAPER = (246, 243, 236); CARD = (252, 251, 247); INK = (20, 18, 16); MUTED = (108, 102, 91)
RED = (197, 38, 32); HAIR = (227, 220, 203)
JP = '/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf'
SERIF_B = '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf'
SERIF_I = '/usr/share/fonts/truetype/freefont/FreeSerifItalic.ttf'
SANS_B = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
im = Image.new('RGB', (W, H), PAPER)
d = ImageDraw.Draw(im)
M = 72
# masthead micro bar
f_micro = ImageFont.truetype(SANS_B, 20)
d.text((M, 58), 'N2 STUDY JOURNAL  ·  JLPT N2', font=f_micro, fill=MUTED)
f_micro_jp = ImageFont.truetype(JP, 22)
txt = '日本語総まとめ'
tw = d.textlength(txt, font=f_micro_jp)
d.text((W - M - tw, 56), txt, font=f_micro_jp, fill=MUTED)
d.line((M, 98, W - M, 98), fill=HAIR, width=2)
# title
f_jp = ImageFont.truetype(JP, 92)
d.text((M - 2, 146), '日本語総まとめ', font=f_jp, fill=INK, stroke_width=3, stroke_fill=INK)
f_n2 = ImageFont.truetype(SERIF_B, 150)
d.text((M - 6, 250), 'N2', font=f_n2, fill=RED)
# thick ink rule
d.rectangle((M, 452, W - M, 456), fill=INK)
f_tag = ImageFont.truetype(SERIF_B, 40)
d.text((M, 482), 'Lộ trình tự học JLPT N2 mỗi ngày', font=f_tag, fill=INK)
f_sub = ImageFont.truetype(SERIF_I, 30)
d.text((M, 540), 'ngữ pháp · từ vựng · hán tự · đọc · nghe — ôn lỗi sai, thi thử, gia sư AI', font=f_sub, fill=MUTED)
# journal page on the right
px, py, pw, ph = 768, 132, 360, 286
d.rectangle((px + 10, py + 10, px + pw + 10, py + ph + 10), fill=HAIR)
d.rectangle((px, py, px + pw, py + ph), fill=CARD, outline=INK, width=4)
d.rectangle((px, py, px + pw, py + 14), fill=RED)
f_line = ImageFont.truetype(SANS_B, 17)
rows = [('今日', 'HÔM NAY'), ('復習', 'ÔN 3 PHÚT'), ('模試', 'THI THỬ')]
f_row_jp = ImageFont.truetype(JP, 30)
for i, (jp, vi) in enumerate(rows):
    y = py + 44 + i * 70
    d.text((px + 28, y), jp, font=f_row_jp, fill=INK, stroke_width=1, stroke_fill=INK)
    d.text((px + 108, y + 8), vi, font=f_line, fill=MUTED)
    d.line((px + 28, y + 52, px + pw - 120, y + 52), fill=HAIR, width=2)
    # tick boxes
    bx = px + pw - 92
    d.rectangle((bx, y + 2, bx + 32, y + 34), outline=INK, width=3)
    if i < 2:
        d.line((bx + 7, y + 19, bx + 14, y + 27), fill=RED, width=5)
        d.line((bx + 14, y + 27, bx + 27, y + 9), fill=RED, width=5)
# seal stamp 合格
sx, sy, ss = 1000, 362, 100
seal = Image.new('RGBA', (ss, ss), (0, 0, 0, 0))
sd = ImageDraw.Draw(seal)
sd.rounded_rectangle((4, 4, ss - 4, ss - 4), radius=10, outline=RED + (255,), width=7)
f_seal = ImageFont.truetype(JP, 42)
for j, ch in enumerate('合格'):
    cw = sd.textlength(ch, font=f_seal)
    sd.text(((ss - cw) / 2, 10 + j * 46), ch, font=f_seal, fill=RED + (255,), stroke_width=1, stroke_fill=RED + (255,))
seal = seal.rotate(-8, resample=Image.BICUBIC, expand=True)
im.paste(seal, (sx, sy), seal)
im.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'og-image.png'), optimize=True)
print('ok')
