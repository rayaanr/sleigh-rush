# contact sheet: python3 tests/sheet.py out.png cols img1 img2 ...
import sys
from PIL import Image, ImageDraw
out, cols, files = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
ims = [Image.open(f).convert('RGB') for f in files]
w = 640; ims = [im.resize((w, int(im.height * w / im.width))) for im in ims]
h = max(im.height for im in ims); rows = (len(ims) + cols - 1) // cols
sheet = Image.new('RGB', (cols * w, rows * h), 'white'); d = ImageDraw.Draw(sheet)
for i, im in enumerate(ims):
    x, y = (i % cols) * w, (i // cols) * h; sheet.paste(im, (x, y)); d.rectangle([x, y, x + 150, y + 16], fill='black'); d.text((x + 4, y + 2), files[i].split('/')[-1], fill='white')
sheet.save(out)
