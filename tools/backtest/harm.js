// Fair check of forming harmonic zones (2026-12-08): zone middle vs a decoy at the same distance, same side. usage: node tools/backtest/harm.js candles.csv [H] [E] [log]
// Result: BTC 15m 2025-26 +3.5 (n=254), 1h -3.8 (n=56), 4h 2018-26 -3.9 (n=51) points vs decoys: no edge -> off by default.
'use strict';
var fs=require('fs'),vm=require('vm');
var cs=fs.readFileSync(process.argv[2],'utf8').trim().split('\n').slice(1).map(function(l){var x=l.split(',').map(Number);return{time:x[0],open:x[1],high:x[2],low:x[3],close:x[4]};});
var ctx={window:{CF:{}},Math:Math};vm.createContext(ctx);vm.runInContext(fs.readFileSync(require('path').join(__dirname,'..','..','app','src','main','assets','patterns.js'),'utf8'),ctx);var PT=ctx.window.CF.patterns;
var H=+process.argv[3]||72,E=+process.argv[4]||6,LG=process.argv[5]==='log',seed=7;
function rnd(){seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;}
var RM=+(process.env.RM||1);
function touch(t,y,sup,R0){var R=R0*RM;for(var j=t+1;j<=Math.min(cs.length-1,t+H);j++){var c=cs[j];if(!(sup?c.low<=y+0.1*R:c.high>=y-0.1*R))continue;for(var m=j;m<=Math.min(cs.length-1,j+H);m++){var d=cs[m],brk=sup?d.close<y-R:d.close>y+R,win=m===j?(sup?d.close>=y+R:d.close<=y-R):(sup?d.high>=y+R:d.low<=y-R);if(brk)return 0;if(win)return 1;}return null;}return null;}
var S={},seen={};function add(k,r){if(r===null)return;S[k]=S[k]||[0,0];S[k][0]+=r;S[k][1]++;}
function both(name,y,sup,t,R){add(name,touch(t,y,sup,R));var px=cs[t].close,d=Math.abs(y-px),yy=px+(sup?-1:1)*Math.max(0.5*R,d*(0.6+rnd()*0.8));add(name+' ~',touch(t,yy,sup,R));}
for(var t=600;t<cs.length-H;t+=E){var P=PT.find(cs,t,500,LG),A=P.atr,px=cs[t].close,h=P.harmonic[0],live=P.zz.live;
 if(!h)continue;if(live&&(h.bull?live.p<h.lo-A:live.p>h.hi+A))continue;if(!(h.bull?px>h.lo-A:px<h.hi+A))continue;
 var key=h.k+h.C.i;if(seen[key])continue;seen[key]=1;  // one sample per pattern (its first sighting)
 var y=(h.lo+h.hi)/2,sup=h.bull;if(sup?y>=px-0.5*A:y<=px+0.5*A)continue;
 both('harm all',y,sup,t,A);both('harm '+h.k,y,sup,t,A);
 var span=t-h.X.i;both('harm span'+(span>120?'>120':span>60?'60-120':'<60'),y,sup,t,A);}
Object.keys(S).filter(function(k){return k.slice(-2)!==' ~';}).sort().forEach(function(k){var a=S[k],d=S[k+' ~']||[0,1];console.log((k+'                    ').slice(0,20),(100*a[0]/a[1]).toFixed(1),'n',a[1],' decoy',(100*d[0]/d[1]).toFixed(1),' edge',(100*a[0]/a[1]-100*d[0]/d[1]).toFixed(1));});
