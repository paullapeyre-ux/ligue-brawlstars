/* Bilan de l'équipe : calcul pur + rendu. G = Equipe.shared(...) filtré sur la période, chaque partie enrichie de ms (heure en ms). */
(function(root){
 const GAP=3*36e5, TZ="Europe/Paris", F=o=>new Intl.DateTimeFormat("fr-FR",{timeZone:TZ,...o});
 const fIso=new Intl.DateTimeFormat("en-CA",{timeZone:TZ}),iso=t=>fIso.format(t),fd=F({day:"numeric"}),fm=F({month:"short"}),fh=F({hour:"2-digit",minute:"2-digit"});
 const val=g=>g.result==="victory"?1:g.result==="draw"?.5:0;
 const tally=L=>({n:L.length,v:L.filter(g=>g.result==="victory").length,d:L.filter(g=>g.result==="defeat").length,e:L.filter(g=>g.result==="draw").length,b:L.filter(g=>g.bot&&g.result==="victory").length});
 const monday=t=>{const d=new Date(iso(t)+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);return d.toISOString().slice(0,10)};
 const UNIT={session:"session",day:"jour",week:"semaine",month:"mois"};
 function sessions(G){const o=[];G.forEach(g=>{const l=o[o.length-1];if(l&&g.ms-l[l.length-1].ms<=GAP)l.push(g);else o.push([g])});return o}
 /* Une colonne par session tant que ça tient, sinon par jour, semaine, puis mois. Une session n'est jamais coupée : elle compte au jour où elle commence. */
 function columns(G,max){
  const S=sessions(G),key={session:(s,i)=>i,day:s=>iso(s[0].ms),week:s=>monday(s[0].ms),month:s=>iso(s[0].ms).slice(0,7)};
  for(const u of["session","day","week","month"]){const m=new Map();S.forEach((s,i)=>{const k=key[u](s,i);m.set(k,[...(m.get(k)||[]),...s])});
   if(m.size<=max||u==="month"){const all=[...m.values()],cut=all.slice(-max);return{unit:u,hidden:all.length-cut.length,cols:cut.map(L=>({games:L,start:L[0].ms,end:L[L.length-1].ms,...tally(L)}))}}}
 }
 /* Forme récente : 20 dernières parties contre toutes les précédentes (20 au moins). Même règle que V3.form : |z| < 1,96 = stable. */
 function trend(G,k=20){const a=G.slice(-k),b=G.slice(0,-k);if(G.length<2*k)return null;const m=L=>L.reduce((s,g)=>s+val(g),0)/L.length,x=m(a),y=m(b),q=m(G),z=q>0&&q<1?(x-y)/Math.sqrt(q*(1-q)*(1/a.length+1/b.length)):0;return{recent:x,before:y,z,verdict:Math.abs(z)<1.96?"stable":z>0?"up":"down"}}
 const pl=(k,w)=>`${k} ${w}${k>1&&!/s$/.test(w)?"s":""}`;
 const label=(c,u)=>u==="week"?["sem.",fd.format(c.start)+" "+fm.format(c.start)]:u==="month"?[fm.format(c.start),""]:[fd.format(c.start),fm.format(c.start)];
 const box2=(x,y,w,h,f,o)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"${o?` stroke="#0a2540" stroke-width="1.5"`:""}/>`;
 function chart(R,W,sel){
  const C=R.cols,k=C.length,sl=Math.min(64,W/k),x0=(W-sl*k)/2,cw=Math.min(34,sl-7),mv=Math.max(1,...C.map(c=>c.v)),md=Math.max(1,...C.map(c=>c.d));
  const h=Math.min(12,220/(mv+md)),band=10,top=22,y0=top+mv*h,y1=y0+band,H=y1+md*h+38;let s="";
  C.forEach((c,i)=>{const x=x0+i*sl+(sl-cw)/2,m=x+cw/2;
   if(i===sel)s+=`<rect x="${x0+i*sl+1}" y="0" width="${sl-2}" height="${H}" fill="#fff4bf"/>`;
   const box=(y,f,o)=>box2(x+(o?.75:0),y+1+(o?.75:0),cw-(o?1.5:0),h-2-(o?1.5:0),f,o);
   if(h<5){ // trop de parties pour une case chacune : blocs pleins, bots en bloc évidé au sommet
    const p=c.v-c.b;if(p)s+=box2(x,y0-p*h,cw,p*h,"#0a2540");if(c.b)s+=box2(x+.75,y0-c.v*h+.75,cw-1.5,Math.max(1,c.b*h-1.5),"#fff",1);if(c.d)s+=box2(x,y1,cw,c.d*h,"#e0001b");
   }else{for(let j=0;j<c.v;j++){const bot=j>=c.v-c.b;s+=box(y0-(j+1)*h,bot?"#fff":"#0a2540",bot)}
   for(let j=0;j<c.d;j++)s+=box(y1+j*h,"#e0001b")}
   if(c.e)s+=`<rect x="${x}" y="${y0+2.5}" width="${cw}" height="5" fill="#a59d8c"/>`;
   s+=`<text class="sc" x="${Math.max(17,Math.min(W-17,m))}" y="${y0-c.v*h-6}" text-anchor="middle">${c.v}–${c.d}</text>`});
  s=`<line x1="0" x2="${W}" y1="${(y0+y1)/2}" y2="${(y0+y1)/2}" stroke="#d9d2c3"/>`+s;
  // dates : une seule étiquette pour les sessions qui se suivent le même jour
  const yb=y1+md*h+14;for(let i=0;i<k;){const a=label(C[i],R.unit);let j=i;while(R.unit==="session"&&j+1<k&&iso(C[j+1].start)===iso(C[i].start))j++;const l=x0+i*sl,r=x0+(j+1)*sl,m=(l+r)/2;
   if(j>i)s+=`<path d="M${l+5} ${yb-9}H${r-5}" stroke="#6a645a" fill="none"/><text x="${m}" y="${yb+4}" text-anchor="middle"><tspan class="dn">${a[0]}</tspan> ${a[1]}</text>`;
   else s+=`<text class="dn" x="${m}" y="${yb+2}" text-anchor="middle">${a[0]}</text><text x="${m}" y="${yb+16}" text-anchor="middle">${a[1]}</text>`;i=j+1}
  C.forEach((c,i)=>{s+=`<rect class="hit" data-i="${i}" tabindex="0" role="button" aria-label="${fd.format(c.start)} ${fm.format(c.start)} : ${pl(c.v,"victoire")}, ${pl(c.d,"défaite")}${c.e?", "+pl(c.e,"nul"):""}" x="${x0+i*sl}" y="0" width="${sl}" height="${H}" fill="transparent"/>`});
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="group" aria-label="Victoires au-dessus de la ligne, défaites en dessous">${s}</svg>`}
 /* Longue session (30 parties ou plus) : début, milieu, fin. */
 function thirds(L){if(L.length<30)return null;const n=L.length;return[0,1,2].map(i=>tally(L.slice(Math.round(i*n/3),Math.round((i+1)*n/3))))}
 const api={thirds,GAP,sessions,columns,trend,tally,chart,UNIT,pl,iso,fh,fd,fm};
 if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.Bilan=api;
})(typeof window!=="undefined"?window:globalThis);
