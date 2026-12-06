// Fair re-check of the auto analysis lines (2026-12-06): every line against a decoy at the SAME distance from the price,
// on the same side, kept away from any real level. The older scripts (autoan.js, patterns.js, smc.js, htf.js) moved the decoy
// 0.7-3 ATR from the line, which could put it closer to the price or on the other side; that, not the lines, made most of the
// gap they reported.
// usage: node tools/backtest/fair.js candles.csv [H=72] [E=12] [all|sr|fib]     MODE=rej|race RM=0.5|1|2 (bounce size in ATR)
// Result (BTC 15m and 1h 2025-01 ~ 2026-12, 4h 2018 ~ 2026; results-2026-12-06-fair.txt): support / resistance (any pivot
// size, window, rank), strength-ranked zones and every Fibonacci anchoring bounced 57-63 %, decoys 57-65 %: no edge.
'use strict';
var fs=require('fs');
var cs=fs.readFileSync(process.argv[2],'utf8').trim().split('\n').slice(1).map(function(l){var x=l.split(',').map(Number);return{time:x[0],open:x[1],high:x[2],low:x[3],close:x[4]};});
var H=+process.argv[3]||72,E=+process.argv[4]||6,seed=7;
function rnd(){seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;}
function atr(from,to,n){var s=0,k=0;for(var i=Math.max(1,from);i<=to;i++,k++){var tr=Math.max(cs[i].high-cs[i].low,Math.abs(cs[i].high-cs[i-1].close),Math.abs(cs[i].low-cs[i-1].close));s=k<n?(s*k+tr)/(k+1):(s*(n-1)+tr)/n;}return s;}
function pivots(k,from,to){var out=[];for(var i=Math.max(from,k);i<=to-k;i++){var hi=true,lo=true;for(var j=1;j<=k&&(hi||lo);j++){if(cs[i-j].high>=cs[i].high||cs[i+j].high>cs[i].high)hi=false;if(cs[i-j].low<=cs[i].low||cs[i+j].low<cs[i].low)lo=false;}if(hi)out.push({i:i,p:cs[i].high,hi:true});if(lo)out.push({i:i,p:cs[i].low,hi:false});}return out;}
function levels(pv,tol,min){var ps=pv.slice().sort(function(a,b){return a.p-b.p;}),cl=[],cur=null;for(var i=0;i<ps.length;i++){if(cur&&ps[i].p-cur.lo<=tol*2){cur.pts.push(ps[i]);cur.hi=ps[i].p;}else{cur={lo:ps[i].p,hi:ps[i].p,pts:[ps[i]]};cl.push(cur);}}
 return cl.filter(function(c){return c.pts.length>=min;}).map(function(c){var s=0;c.pts.forEach(function(p){s+=p.p;});return{price:s/c.pts.length,lo:c.lo,hi:c.hi,n:c.pts.length};});}
// strength-style (LonesomeTheBlue): each pivot seeds a zone of width W, strength = 20*pivots + bars touching; greedy non-overlapping
function zones(pv,W,from,last,min){var cand=pv.map(function(p){var lo=p.p,hi=p.p,n=0;pv.forEach(function(q){var l2=Math.min(lo,q.p),h2=Math.max(hi,q.p);if(h2-l2<=W){lo=l2;hi=h2;n++;}});var t=0;for(var i=from;i<=last;i++){if((cs[i].high<=hi&&cs[i].high>=lo)||(cs[i].low<=hi&&cs[i].low>=lo))t++;}return{lo:lo,hi:hi,price:(lo+hi)/2,n:n,s:n*20+t};});
 cand.sort(function(a,b){return b.s-a.s;});var out=[];cand.forEach(function(c){if(c.n<min)return;if(out.some(function(o){return c.lo<=o.hi&&c.hi>=o.lo;}))return;out.push(c);});return out;}
function zigzag(from,to,dev){var pts=[],dir=0,ext=null;for(var i=from;i<=to;i++){var c=cs[i];if(!ext){ext={hi:c.high,lo:c.low,hiI:i,loI:i};continue;}
 if(dir===0){if(c.high>ext.hi){ext.hi=c.high;ext.hiI=i;}if(c.low<ext.lo){ext.lo=c.low;ext.loI=i;}if(ext.hi-ext.lo>=dev){if(ext.hiI>ext.loI){pts.push({i:ext.loI,p:ext.lo});dir=1;ext={i:ext.hiI,p:ext.hi};}else{pts.push({i:ext.hiI,p:ext.hi});dir=-1;ext={i:ext.loI,p:ext.lo};}}continue;}
 if(dir>0){if(c.high>=ext.p)ext={i:i,p:c.high};else if(ext.p-c.low>=dev){pts.push({i:ext.i,p:ext.p});dir=-1;ext={i:i,p:c.low};}}else{if(c.low<=ext.p)ext={i:i,p:c.low};else if(c.high-ext.p>=dev){pts.push({i:ext.i,p:ext.p});dir=1;ext={i:i,p:c.high};}}}
 return{pts:pts,live:dir?{i:ext.i,p:ext.p}:null};}
var FR=[0.382,0.5,0.618,0.786];
function fibCur(from,last,A){var z=zigzag(from,last,A*2.5),P=z.pts;for(var k=P.length-1;k>=1;k--){var a=P[k-1],b=P[k],size=Math.abs(b.p-a.p),lo=Math.min(a.p,b.p)-A*0.1,hi=Math.max(a.p,b.p)+A*0.1,ins=true;for(var j=b.i+1;j<=last&&ins;j++)if(cs[j].low<lo||cs[j].high>hi)ins=false;if(!ins)return null;if(size<A*4)continue;return{a:a,b:b};}return null;}
function fibCurN(from,last,A,mn){var z=zigzag(from,last,A*2.5),P=z.pts;for(var k=P.length-1;k>=1;k--){var a=P[k-1],b=P[k],size=Math.abs(b.p-a.p),lo=Math.min(a.p,b.p)-A*0.1,hi=Math.max(a.p,b.p)+A*0.1,ins=true;for(var j=b.i+1;j<=last&&ins;j++)if(cs[j].low<lo||cs[j].high>hi)ins=false;if(!ins)return null;if(size<A*mn)continue;return{a:a,b:b};}return null;}
// TradingView-like: zigzag dev*ATR, last finished pivot -> live extreme
function fibTV(from,last,A,dev){var z=zigzag(from,last,A*dev),P=z.pts;if(!P.length||!z.live)return null;return{a:P[P.length-1],b:z.live};}
// range: highest high / lowest low of window; direction by which is later
function fibRange(N,last){var hi=-1,lo=1e18,hiI=0,loI=0;for(var i=Math.max(0,last-N);i<=last;i++){if(cs[i].high>hi){hi=cs[i].high;hiI=i;}if(cs[i].low<lo){lo=cs[i].low;loI=i;}}return hiI>loI?{a:{i:loI,p:lo},b:{i:hiI,p:hi}}:{a:{i:hiI,p:hi},b:{i:loI,p:lo}};}
// big zigzag: latest swing of dev*ATR that price is still inside
function fibBig(from,last,A,dev){var z=zigzag(from,last,A*dev),P=z.pts;for(var k=P.length-1;k>=1;k--){var a=P[k-1],b=P[k],lo=Math.min(a.p,b.p),hi=Math.max(a.p,b.p),ins=true;for(var j=b.i+1;j<=last&&ins;j++)if(cs[j].close<lo||cs[j].close>hi)ins=false;if(ins)return{a:a,b:b};}return null;}
var MODE=process.env.MODE||'race',RM=+(process.env.RM||1);
function touch(t,y,sup,R0){var R=R0*RM;if(MODE==='rej'){for(var j=t+1;j<=Math.min(cs.length-1,t+H);j++){var c=cs[j];if(!(sup?c.low<=y:c.high>=y))continue;return (sup?c.close>y:c.close<y)?1:0;}return null;}for(var j=t+1;j<=Math.min(cs.length-1,t+H);j++){var c=cs[j];if(!(sup?c.low<=y+0.1*R:c.high>=y-0.1*R))continue;for(var m=j;m<=Math.min(cs.length-1,j+H);m++){var d=cs[m],brk=sup?d.close<y-R:d.close>y+R,win=m===j?(sup?d.close>=y+R:d.close<=y-R):(sup?d.high>=y+R:d.low<=y-R);if(brk)return 0;if(win)return 1;}return null;}return null;}
var S={};function add(k,r){if(r===null)return;S[k]=S[k]||[0,0];S[k][0]+=r;S[k][1]++;}
var REAL=[];function both(name,y,sup,t,R){add(name,touch(t,y,sup,R));var px=cs[t].close,d=Math.abs(y-px),yy=null;for(var q=0;q<30;q++){var c=px+(sup?-1:1)*Math.max(0.5*R,d*(0.6+rnd()*0.8));if(REAL.every(function(r){return Math.abs(r-c)>0.6*R;})){yy=c;break;}}if(yy!==null)add(name+' ~',touch(t,yy,sup,R));}
var SR=[['cur k4 L300 m3',4,300,3],['k4 L600 m3',4,600,3],['k8 L300 m2',8,300,2],['k8 L600 m2',8,600,2],['k10 L300 m2',10,300,2],['k8 L1000 m2',8,1000,2]];
var only=process.argv[5]||'all';
for(var t=1100;t<cs.length-H;t+=E){var last=t,A=atr(last-100,last,14),px=cs[t].close,reach=A*15;REAL=levels(pivots(4,last-600,last),A*0.5,2).map(function(l){return l.price;});
 if(only==='all'||only==='sr'){SR.forEach(function(v){var pv=pivots(v[1],last-v[2],last);var L=levels(pv,A*0.5,v[3]);
  var sup=L.filter(function(l){return l.hi<px&&px-l.price<reach;}).sort(function(a,b){return b.price-a.price;});
  var res=L.filter(function(l){return l.lo>px&&l.price-px<reach;}).sort(function(a,b){return a.price-b.price;});
  for(var r=0;r<4;r++){if(sup[r])both(v[0]+' #'+(r+1),sup[r].price,true,t,A);if(res[r])both(v[0]+' #'+(r+1),res[r].price,false,t,A);}});
  // strength zones, ranked by strength, then shown nearest
  [[8,300],[10,300],[8,600]].forEach(function(v){var pv=pivots(v[0],last-v[1],last);var Z=zones(pv,A*1.0,last-v[1],last,2).filter(function(z){return Math.abs(z.price-px)<reach&&(z.hi<px||z.lo>px);});
   Z.slice(0,6).forEach(function(z,r){both('zone k'+v[0]+' L'+v[1]+' str#'+(Math.min(r,3)+1),z.price,z.hi<px,t,A);});});}
 if(only==='all'||only==='fib'){var F={cur:fibCur(last-300,last,A),tv3:fibTV(last-300,last,A,3),big5:fibBig(last-300,last,A,5),c6:fibCurN(last-300,last,A,6),c8:fibCurN(last-600,last,A,8),c4L600:fibCurN(last-600,last,A,4),big8:fibBig(last-600,last,A,8),rng300:fibRange(300,last),rng600:fibRange(600,last),rng1000:fibRange(1000,last)};
  Object.keys(F).forEach(function(k){var f=F[k];if(!f)return;var up=f.b.p>f.a.p,size=Math.abs(f.b.p-f.a.p);if(size<A*3)return;FR.forEach(function(r){var y=f.b.p+(up?-1:1)*r*size;var sup=y<px;if(Math.abs(y-px)<0.5*A||Math.abs(y-px)>reach)return;both('fib '+k,y,sup,t,A);both('fib '+k+' '+r,y,sup,t,A);});});}}
var keys=Object.keys(S).filter(function(k){return k.slice(-2)!==' ~';}).sort();
console.log(process.argv[2],'H',H,'E',E);keys.forEach(function(k){var a=S[k],d=S[k+' ~']||[0,1];console.log((k+'                                ').slice(0,30),(100*a[0]/a[1]).toFixed(1),'n',a[1],' decoy',(100*d[0]/d[1]).toFixed(1),' edge',(100*a[0]/a[1]-100*d[0]/d[1]).toFixed(1));});
