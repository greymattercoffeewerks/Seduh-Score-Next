icons=open('icons.svg.html').read()
def gem(i,t,size=64):
    return f'<div class="badge t-{t}" style="--s:{size}px"><div class="gem" style="width:{size}px;height:{size*1.12}px"><svg style="width:{size*.44}px;height:{size*.44}px"><use href="#i-{i}"/></svg></div></div>'
head='''<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="../../src/ui/tokens/index.css"><link rel="stylesheet" href="shared.css"><style>
body{width:360px;height:640px;overflow:hidden;position:relative}
.bg{position:absolute;inset:0;background-image:linear-gradient(var(--clr-petrol-800) 1px,transparent 1px),linear-gradient(90deg,var(--clr-petrol-800) 1px,transparent 1px);background-size:24px 24px;opacity:.5}
.in{position:relative;padding:28px 24px;height:100%;box-sizing:border-box;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase}
.top b{font-family:var(--font-display);font-size:13px;letter-spacing:.14em}
.name{font-family:var(--font-display);font-size:30px;line-height:1.05;margin:4px 0 2px}
.sm{font-family:var(--font-mono);font-size:10px;color:var(--color-text-secondary);letter-spacing:.08em;text-transform:uppercase}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:end}
.foot .url{font-family:var(--font-mono);font-size:12px;color:var(--color-accent)}
.qr{width:56px;height:56px;background:#fff;display:grid;place-items:center;color:#000;font:700 9px var(--font-mono)}
</style></head><body data-surface="stage">'''+icons+'<div class="bg"></div><div class="in">'
top='<div class="top"><b>SEDUH ID</b><span>#0001</span></div>'
foot='<div class="foot"><div><div class="url">seduhscore.com/id/mfosa</div><div class="sm">Recorded by Seduh Score</div></div><div class="qr">QR</div></div></div></body></html>'
# A: latest unlock
a=head+top+'''<div style="margin-top:56px;text-align:center"><div class="sm" style="color:var(--clr-gold-500)">Achievement unlocked</div>
<div style="display:grid;place-items:center;margin:26px 0 18px"><div style="width:150px;height:168px;background:var(--clr-gold-500);clip-path:polygon(50% 0,100% 22%,100% 78%,50% 100%,0 78%,0 22%);display:grid;place-items:center;filter:drop-shadow(0 0 24px #cfa53b66)"><svg style="width:70px;height:70px;stroke:var(--clr-gold-900);fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round"><use href="#i-star"/></svg></div></div>
<div style="font-family:var(--font-display);font-size:40px;color:var(--clr-gold-500)">Champion</div>
<div style="margin:10px 12px;font-size:15px;color:var(--color-text-secondary)">Won bsrc Throwdown Vol. 3</div>
<div class="mono sm" style="border:1px solid var(--clr-gold-500);display:inline-block;padding:5px 10px;color:var(--clr-gold-500)">Only 6% of competitors</div></div>
<div style="margin-top:36px;text-align:center"><div class="name" style="font-size:24px">Firdaus M.</div><div class="sm">7 badges · 3 competed · 2 podiums</div></div>'''+foot
# B: showcase
rows=[('star','gold','Champion','TOP 6%'),('hat','gold','Hat-trick','TOP 3%'),('one','teal','Founder #0001','GRANTED BY SEDUH')]
r=''.join(f'<div style="display:flex;gap:14px;align-items:center;padding:12px 0;border-top:1px solid var(--clr-petrol-700)">{gem(i,t,52)}<div><div style="font-family:var(--font-display);font-size:19px">{n}</div><div class="sm">{s}</div></div></div>' for i,t,n,s in rows)
b=head+top+f'''<div class="name" style="margin-top:34px">Firdaus M.</div><div class="sm">Brunei · Seduh ID since 2026</div>
<div class="sm" style="margin:30px 0 4px;color:var(--color-accent)">Rarest badges</div>{r}
<div style="display:flex;gap:8px;margin-top:14px">{gem('podium','silver',36)}{gem('pour','bronze',36)}{gem('chair','bronze',36)}<div class="sm" style="align-self:center">+ 4 more · 7 of 11</div></div>'''+foot
# C: latest result + badge strip (keeps the old Latest result style, adds badges)
open('story-latest.html','w').write(a);open('story-showcase.html','w').write(b)
