import pymupdf
d=pymupdf.open('/tmp/tm/bog.pdf');x=d[0].xref
for k in('CropBox','TrimBox','BleedBox','ArtBox'): d.xref_set_key(x,k,'null')
d.xref_set_key(x,'MediaBox','[-700 -900 1900 1900]');d.save('/tmp/tm/wide.pdf')
d=pymupdf.open('/tmp/tm/wide.pdf');p=d[0];print(p.rect)
t=p.get_text('dict',clip=pymupdf.INFINITE_RECT())
W=[(s['text'],s['bbox'],s['size']) for b in t['blocks'] if 'lines' in b for l in b['lines'] for s in l['spans']]
print(len(W))
dr=p.get_drawings();rs=[y['rect'] for y in dr if y['rect'].width<900]
B=pymupdf.Rect(min(r.x0 for r in rs),min(r.y0 for r in rs),max(r.x1 for r in rs),max(r.y1 for r in rs));print(B)
o=pymupdf.open();q=o.new_page(width=B.width,height=B.height);sh=q.new_shape()
m=lambda a:pymupdf.Point(a.x-B.x0,a.y-B.y0)
for y in dr:
    if y['rect'].width>1000: continue
    ok=False
    for i in y['items']:
        if i[0]=='l':sh.draw_line(m(i[1]),m(i[2]));ok=True
        elif i[0]=='c':sh.draw_bezier(*[m(a) for a in i[1:5]]);ok=True
        elif i[0]=='re':sh.draw_rect(pymupdf.Rect(m(i[1].tl),m(i[1].br)));ok=True
        elif i[0]=='qu':sh.draw_quad(pymupdf.Quad(*[m(a) for a in (i[1].ul,i[1].ur,i[1].ll,i[1].lr)]));ok=True
    if ok: sh.finish(fill=y.get('fill'),color=y.get('color'),width=y.get('width') or 0,even_odd=bool(y.get('even_odd')),closePath=bool(y.get('fill')))
sh.commit()
for s,b,z in W: q.insert_text((b[0]-B.x0,b[3]-B.y0-z*.2),s,fontsize=z)
q.get_pixmap(dpi=130).save('/tmp/tm/re.png');print(q.rect)
