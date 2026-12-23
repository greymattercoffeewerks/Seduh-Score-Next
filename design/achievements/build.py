import re
icons=open('icons.svg.html').read()
def b(name,tier,icon,sub,cls=''):
    return f'<div class="badge t-{tier} {cls}"><div class="gem"><svg><use href="#i-{icon}"/></svg></div><b>{name}</b><small>{sub}</small></div>'
unlocked=[('Founder #0001','teal','one','GRANTED','granted'),('Class of 2026','teal','spark','GRANTED','granted'),('First Pour','bronze','pour','COMMON'),('Podium','silver','podium','TOP 18%'),('Champion','gold','star','TOP 6%'),('Hat-trick','gold','hat','TOP 3%'),('Behind the Bar','bronze','chair','TOP 31%')]
locked=[('Perfect Palate','check','0 / 1 PERFECT ROUND'),('Second Life','loop','REVIVED, THEN PODIUM'),('All-Rounder','three','2 / 3 FORMATS'),('Passport Stamped','stamp','COMPETE ABROAD')]
def grid(): 
    g=''.join(b(*u) for u in unlocked)
    g+=''.join(b(n,'silver',i,s,'locked') for n,i,s in locked)
    return g
latest='''<div class="latest"><div class="gem-lg t-gold"><svg><use href="#i-star"/></svg></div><div><span class="mono tiny">Latest unlock · 27 Nov 2026</span><b class="lt">Champion</b><span class="sub">Won bsrc Throwdown Vol. 3 · only 6% of competitors</span></div></div>'''
page=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="../../src/ui/tokens/index.css"><link rel="stylesheet" href="shared.css">
<style>
.wrap{{width:min(100% - 2rem,1160px);margin-inline:auto;padding-block:1.5rem 3rem}}
.kick{{color:var(--color-accent);font-size:11px}}
.ident{{display:flex;gap:16px;align-items:center;margin-top:12px}}
.av{{width:64px;height:64px;border-radius:50%;background:var(--clr-petrol-700);display:grid;place-items:center;font-family:var(--font-display);font-size:22px}}
h1{{margin:0;font-family:var(--font-display);font-size:clamp(1.75rem,8vw,3rem);line-height:1.05}}
.handle{{color:var(--color-text-secondary);font-family:var(--font-mono);font-size:12px;margin:4px 0 0}}
.chips{{display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:14px 0}}
.panel{{border:1px solid var(--color-border-card);border-radius:6px;padding:16px;background:var(--color-surface)}}
.shelf-h{{display:flex;justify-content:space-between;align-items:baseline;margin:0 0 12px}}
.shelf-h h2{{margin:0;font-family:var(--font-mono);font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--color-accent)}}
.shelf-h span{{font-family:var(--font-mono);font-size:11px;color:var(--color-text-secondary)}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:18px 8px}}
.latest{{display:flex;gap:14px;align-items:center;border:1px solid var(--clr-gold-500);background:var(--clr-gold-900);padding:14px;border-radius:6px;margin-bottom:16px}}
.gem-lg{{width:52px;height:58px;flex:none;display:grid;place-items:center;background:var(--tier);clip-path:polygon(50% 0,100% 22%,100% 78%,50% 100%,0 78%,0 22%)}}
.gem-lg svg{{width:26px;height:26px;stroke:var(--clr-gold-900);fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}}
.lt{{display:block;font-family:var(--font-display);font-size:20px;color:var(--clr-gold-500)}}
.tiny{{font-size:10px;color:var(--color-text-secondary)}}.sub{{font-size:13px;color:var(--color-text-secondary)}}
.stats{{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:16px 0}}
.stats div{{text-align:center}}.stats b{{display:block;font-family:var(--font-display);font-size:24px}}.stats span{{font-size:11px;color:var(--color-text-secondary)}}
.row{{display:flex;justify-content:space-between;padding:10px 0;border-top:1px solid var(--color-border-card);font-size:14px}}
.cols{{display:grid;gap:16px}}
@media(min-width:900px){{.cols{{grid-template-columns:1.4fr 1fr}}.grid{{grid-template-columns:repeat(auto-fill,minmax(110px,1fr))}}}}
.note{{font-size:11px;color:var(--color-text-secondary);margin:14px 0 0;line-height:1.5}}
.share{{margin-top:10px}}
</style></head><body data-surface="stage">{icons}
<main class="wrap"><p class="kick mono">Seduh ID</p>
<div class="ident"><div class="av">FM</div><div><h1>Firdaus M.</h1><p class="handle">seduhscore.com/id/mfosa</p></div></div>
<ul class="chips"><li class="tag">Seduh ID #0001</li><li class="tag">BN · Brunei</li><li class="tag" style="--tag-edge:var(--clr-gold-500);--tag-ink:var(--clr-gold-500)">7 badges · 2 granted</li></ul>
<div class="stats panel"><div><b>3</b><span>competed</span></div><div><b>2</b><span>podiums</span></div><div><b>1</b><span>champion</span></div><div><b>7/11</b><span>badges</span></div></div>
<div class="cols"><section class="panel">{latest}
<div class="shelf-h"><h2>Badges</h2><span>7 OF 11 UNLOCKED</span></div>
<div class="grid">{grid()}</div>
<p class="note">Granted badges (flat-edged) are given by Seduh, not earned in a result. Every other badge comes from a published result recorded by Seduh Score; test events never count. Rarity shows once there are 50+ Seduh IDs with a result.</p></section>
<section class="panel"><div class="shelf-h"><h2>Record</h2><span>3 ENTRIES</span></div>
<div class="row"><span>1st · bsrc Throwdown Vol. 3</span><span class="mono tiny">NOV 2026</span></div>
<div class="row"><span>3rd · Cup Taster, Brunei Open</span><span class="mono tiny">OCT 2026</span></div>
<div class="row"><span>Round of 16 · Throwdown Vol. 2</span><span class="mono tiny">SEP 2026</span></div>
<div class="share"><a class="action" style="display:inline-block;margin-top:14px">Share to story</a></div></section></div></main></body></html>'''
open('page.html','w').write(page)
