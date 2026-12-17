# One-off build for the day-wise mockup: base Look 2 CSS + extra.css + body.html.
import re
src=open('/Users/kupraki/.local/state/agentspaces/loops/b98a4c70-4850-46f1-ad87-4be497af8fa7/evidence/pf-design/pf-screens-mockups.html',encoding='utf-8').read()
head=src[:src.index('</style>')]
head=re.sub(r'<title>.*?</title>','<title>Day-wise data page: three options to pick from</title>',head,flags=re.S)
out=head+open('src/extra.css',encoding='utf-8').read()+open('src/body.html',encoding='utf-8').read()
open('pf-daywise-mockups.html','w',encoding='utf-8').write(out)
body=open('src/body.html',encoding='utf-8').read()
open('/tmp/pfdw-check.js','w').write(body[body.index('<script>')+8:body.rindex('</script>')])
print('built',len(out))
