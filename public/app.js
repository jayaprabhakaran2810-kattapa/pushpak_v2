(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;')}
function pad(n){return String(n).padStart(2,'0')}
function fmtT(sec){sec=Math.max(0,Math.round(sec));return pad(Math.floor(sec/60))+':'+pad(sec%60)}
function istParts(ms){var p=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:true}).formatToParts(new Date(ms));var g=function(k){var x=p.find(function(q){return q.type===k});return x?x.value:''};return {date:g('day')+' '+g('month')+' '+g('year'),short:g('day')+' '+g('month'),time:g('hour')+':'+g('minute')+' '+g('dayPeriod').toUpperCase()}}
function istFull(ms){var p=istParts(ms);return p.date+' · '+p.time+' IST'}
function nn(v,d){return v==null||isNaN(v)?null:Math.round(v*Math.pow(10,d||1))/Math.pow(10,d||1)}
function sleep(ms){return new Promise(function(r){setTimeout(r,ms)})}
function dot(c){return '<i class="sd '+c+'" aria-hidden="true"></i>'}

/* ---------- storage ---------- */
var DB={db:null,
 open:function(){return new Promise(function(res,rej){if(typeof indexedDB==='undefined')return rej(new Error('IndexedDB is not available'));var r=indexedDB.open('pushpak',1);r.onupgradeneeded=function(){var d=r.result;['sessions','ledger','draft'].forEach(function(n){if(!d.objectStoreNames.contains(n))d.createObjectStore(n,{keyPath:'id'})})};r.onsuccess=function(){DB.db=r.result;res()};r.onerror=function(){rej(r.error)}})},
 tx:function(store,mode,fn){return new Promise(function(res,rej){var t=DB.db.transaction(store,mode),s=t.objectStore(store),out=fn(s);t.oncomplete=function(){res(out&&out.result)};t.onerror=function(){rej(t.error)};t.onabort=function(){rej(t.error||new Error('aborted'))}})},
 put:function(st,v){return DB.tx(st,'readwrite',function(s){return s.put(v)})},
 all:function(st){return DB.tx(st,'readonly',function(s){return s.getAll()})},
 del:function(st,k){return DB.tx(st,'readwrite',function(s){return s.delete(k)})}
};

/* ---------- state ---------- */
var S={page:'dash',status:'off',engine:false,ecuSeen:false,adapter:'',protocol:'',conn:'',baud:'',device:'',vin:'',
 profile:{kind:'car',name:'My car',redline:6500},cur:{},hist:{rpm:[],spd:[]},rec:null,ledger:[],sessions:[],dtcs:[],saveOk:true,lastSave:0,openId:null,ledFilter:'all',logLines:[],toast:'',period:'all',fuelPrice:'',vehOpen:true,snShow:false,snOpen:{},lg:'All',sup:{},supRange:{},na:{},naMask:{},nd:{},rd:{pids:false,vin:false,dtc:false}};
try{var pf=JSON.parse(localStorage.getItem('pushpak_profile')||'null');if(pf)S.profile=Object.assign(S.profile,pf)}catch(e){}

/* ---------- transport ---------- */
var tr=null,buf='',waiter=null,enc=new TextEncoder(),dec=new TextDecoder();
var SERVICES=[0xfff0,0xffe0,0x18f0,0xfee0,'0000fff0-0000-1000-8000-00805f9b34fb','0000ffe0-0000-1000-8000-00805f9b34fb','000018f0-0000-1000-8000-00805f9b34fb','e7810a71-73ae-499d-8c15-faa9aef0c3f2','bef8d6c9-9c21-4c9e-b632-bd58c1009f9f','49535343-fe7d-4ae5-8fa9-9fafd205e455'];
var timeouts=0;
function rawlog(k,t){S.logLines.push((k==='tx'?'> ':k==='rx'?'< ':'· ')+String(t).replace(/\r/g,'\\r').replace(/\n/g,'\\n'));if(S.logLines.length>60)S.logLines.shift()}
function onData(txt){rawlog('rx',txt);buf+=txt;if(buf.indexOf('>')>=0&&waiter){var w=waiter;waiter=null;var o=buf;buf='';w(o)}}
var chain=Promise.resolve();
function send(cmd,timeout){var p=chain.then(function(){return rawSend(cmd,timeout)});chain=p.catch(function(){});return p}
function rawSend(cmd,timeout){return new Promise(function(res){buf='';var done=false;var tm=setTimeout(function(){if(done)return;done=true;waiter=null;res({text:buf,timeout:true})},timeout||3000);waiter=function(o){if(done)return;done=true;clearTimeout(tm);res({text:o,timeout:false})};rawlog('tx',cmd);try{Promise.resolve(tr.write(cmd+'\r')).catch(function(e){rawlog('sys','write failed: '+e.message)})}catch(e){}})}
function serialTransport(port){var reader=port.readable.getReader(),writer=port.writable.getWriter(),stop=false;
 (async function(){try{while(!stop){var r=await reader.read();if(r.done)break;if(r.value)onData(dec.decode(r.value))}}catch(e){}if(!stop)linkLost('The serial connection closed')})();
 return {write:function(s){return writer.write(enc.encode(s))},close:async function(){stop=true;try{await reader.cancel()}catch(e){}try{reader.releaseLock()}catch(e){}try{writer.releaseLock()}catch(e){}try{await port.close()}catch(e){}}}}
async function connectSerial(){var port=await navigator.serial.requestPort(),bauds=[38400,9600,115200,57600,19200];
 for(var i=0;i<bauds.length;i++){try{await port.open({baudRate:bauds[i]})}catch(e){continue}
  tr=serialTransport(port);var r=await send('ATZ',3500);
  if(/ELM|STN|OBD|OK/i.test(r.text)){S.conn='serial';S.baud=bauds[i];S.adapter=((clean(r.text).match(/(ELM\d+[^ ]*\s*v?[\d.]*|STN\d+[^ ]*)/i)||[''])[0])||'Adapter';return true}
  var t=tr;tr=null;await t.close()}
 return false}
async function connectBle(){var dev=await navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:SERVICES});S.device=dev.name||'Adapter';
 var server=await dev.gatt.connect(),services=await server.getPrimaryServices(),wch=null,nch=null;
 for(var i=0;i<services.length;i++){var chars=await services[i].getCharacteristics();for(var j=0;j<chars.length;j++){var c=chars[j];if(!nch&&(c.properties.notify||c.properties.indicate))nch=c;if(!wch&&(c.properties.write||c.properties.writeWithoutResponse))wch=c}}
 if(!nch||!wch)return false;
 await nch.startNotifications();nch.addEventListener('characteristicvaluechanged',function(e){onData(dec.decode(e.target.value))});
 dev.addEventListener('gattserverdisconnected',function(){linkLost('The Bluetooth link dropped')});
 tr={write:async function(s){var d=enc.encode(s);for(var o=0;o<d.length;o+=20){var part=d.slice(o,o+20);if(wch.properties.writeWithoutResponse)await wch.writeValueWithoutResponse(part);else await wch.writeValue(part)}},close:function(){try{dev.gatt.disconnect()}catch(e){}}};
 S.conn='ble';var r=await send('ATZ',4000);
 if(/ELM|STN|OBD|OK/i.test(r.text)){S.adapter=((clean(r.text).match(/(ELM\d+[^ ]*\s*v?[\d.]*|STN\d+[^ ]*)/i)||[''])[0])||'Adapter';return true}
 return false}


/* ---------- demo drive (no adapter needed) ---------- */
function demoTransport(){
 var T0=Date.now(),K=[[0,0],[12,0],[30,45],[60,48],[70,0],[80,0],[100,60],[140,62],[150,85],[210,90],[225,35],[250,38],[270,0],[300,0]];
 function spdAt(t){for(var i=1;i<K.length;i++){if(t<=K[i][0]){var a=K[i-1],b=K[i],f=(t-a[0])/(b[0]-a[0]);return a[1]+(b[1]-a[1])*f}}return 0}
 function cl(v,a,b){return Math.min(b,Math.max(a,v))}
 function hx(n,l){return Math.round(Math.max(0,n)).toString(16).toUpperCase().padStart(l||2,'0')}
 function model(){var tt=(Date.now()-T0)/1000,t=tt%300,s=spdAt(t),spd=Math.max(0,s+(s>5?1.5*Math.sin(tt*1.7):0)),acc=(spdAt(t+1)-spdAt(t-1))/2,g=spd<15?1:spd<30?2:spd<50?3:spd<75?4:5,k=[0,120,70,48,37,30][g];
  var rpm=Math.max(800+20*Math.sin(tt*2.1),spd*k+30*Math.sin(tt*3.3));if(t>188&&t<191.5)rpm=6050+60*Math.sin(tt*9);
  var load=cl(16+spd*0.28+acc*7,10,92),thr=cl(10+spd*0.2+acc*9,0,100),maf=Math.max(2.2,rpm/1000*load*0.2);
  return {spd:spd,rpm:rpm,load:load,thr:thr,maf:maf,clt:60+30*(1-Math.exp(-tt/90)),volt:(t>150&&t<156.5)?11.9:14.0+0.1*Math.sin(tt),iat:34,fuel:Math.max(5,64-tt*0.005)}}
 function reply(cmd){var m=model(),r={ATZ:'\r\rELM327 v1.5',ATE0:'OK',ATL0:'OK',ATH0:'OK',ATSP0:'OK',ATRV:m.volt.toFixed(1)+'V',ATDP:'AUTO, ISO 15765-4 (CAN 11/500)','0100':'41 00 BE 3F A8 13','010C':'41 0C '+hx((m.rpm*4)>>8)+' '+hx((m.rpm*4)&255),'010D':'41 0D '+hx(m.spd),'0105':'41 05 '+hx(m.clt+40),'0104':'41 04 '+hx(m.load*255/100),'0111':'41 11 '+hx(m.thr*255/100),'0110':'41 10 '+hx((m.maf*100)>>8)+' '+hx((m.maf*100)&255),'010F':'41 0F '+hx(m.iat+40),'0142':'41 42 '+hx((m.volt*1000)>>8)+' '+hx((m.volt*1000)&255),'012F':'41 2F '+hx(m.fuel*255/100),'03':'43 00 00 00 00 00 00','0902':'014\r0: 49 02 01 4D 41 33\r1: 44 45 4D 4F 30 31 50\r2: 35 30 30 30 30 30 31'};return r[cmd]||'NO DATA'}
 return {write:function(s){var cmd=String(s).replace('\r','');setTimeout(function(){onData(reply(cmd)+'\r\r>')},12)},close:async function(){}}}
async function connectDemo(){tr=demoTransport();S.conn='demo';S.adapter='Demo adapter (simulated)';S.demo=true;return true}

/* ---------- ELM327 ---------- */
function clean(t){return String(t).replace(/>/g,'').replace(/[\r\n]+/g,' ').trim()}
function hexBytes(text){var out=[];String(text).split(/[\r\n]+/).forEach(function(line){line=line.replace(/^\s*[0-9A-F]:/i,'').replace(/>/g,'').trim();if(!line||/^[0-9A-F]{3}$/.test(line))return;if(/^([0-9A-F]{2}\s*)+$/i.test(line))line.replace(/\s+/g,'').match(/.{2}/g).forEach(function(b){out.push(b.toUpperCase())})});return out}
function dataFor(text,mode,pid,n){var b=hexBytes(text),head=[(parseInt(mode,16)+0x40).toString(16).toUpperCase().padStart(2,'0')].concat(pid?[pid]:[]);for(var i=0;i<=b.length-head.length;i++){var ok=true;for(var k=0;k<head.length;k++)if(b[i+k]!==head[k]){ok=false;break}if(ok){var d=b.slice(i+head.length,i+head.length+(n||99)).map(function(h){return parseInt(h,16)});if(!n||d.length>=n)return d}}return null}
var PIDS={rpm:['010C',2,function(d){return (d[0]*256+d[1])/4}],spd:['010D',1,function(d){return d[0]}],clt:['0105',1,function(d){return d[0]-40}],load:['0104',1,function(d){return d[0]*100/255}],thr:['0111',1,function(d){return d[0]*100/255}],maf:['0110',2,function(d){return (d[0]*256+d[1])/100}],iat:['010F',1,function(d){return d[0]-40}],volt:['0142',2,function(d){return (d[0]*256+d[1])/1000}],fuel:['012F',1,function(d){return d[0]*100/255}]};
async function readPid(key){var p=PIDS[key],r=await send(p[0],2500);
 if(r.timeout){timeouts++;if(timeouts>=4)linkLost('The adapter stopped answering');return false}
 timeouts=0;var d=dataFor(r.text,'01',p[0].slice(2),p[1]);
 if(!d){if(key!=='rpm'&&key!=='spd'&&/NO DATA|\?/i.test(r.text)){S.nd[key]=(S.nd[key]||0)+1;if(S.nd[key]>=3&&S.status==='on'&&S.engine)S.na[key]=true}return false}
 S.nd[key]=0;S.na[key]=false;S.cur[key]=p[2](d);return true}
async function readSupport(){S.sup={};S.supRange={};S.naMask={};S.supported=0;var base=0;
 for(var i=0;i<3;i++){var b=pad2(base),r=await send('01'+b,12000),d=dataFor(r.text,'01',b,4);if(!d)break;S.supRange[b]=true;
  for(var bi=0;bi<4;bi++)for(var q=0;q<8;q++)if(d[bi]&(0x80>>q)){S.sup['01'+pad2(base+bi*8+q+1)]=true;S.supported++}
  if(!(d[3]&1))break;base+=32}
 KEYS.forEach(function(k){var code=PIDS[k][0],p=parseInt(code.slice(2),16),rb=pad2(Math.floor((p-1)/32)*32);if(S.supRange[rb]&&!S.sup[code]){if(k==='volt')S.voltPid=false;else{S.naMask[k]=true;S.na[k]=true}}})}
async function readVolt(){var r=await send('ATRV',2500);if(r.timeout){timeouts++;if(timeouts>=4)linkLost('The adapter stopped answering');return}timeouts=0;var m=clean(r.text).match(/([0-9]+\.?[0-9]*)\s*V/i);if(m)S.cur.volt=parseFloat(m[1])}
var DTCTXT={P0300:'Random or multiple cylinder misfire',P0301:'Cylinder 1 misfire',P0302:'Cylinder 2 misfire',P0303:'Cylinder 3 misfire',P0304:'Cylinder 4 misfire',P0420:'Catalyst efficiency below threshold (bank 1)',P0430:'Catalyst efficiency below threshold (bank 2)',P0171:'Fuel mixture too lean (bank 1)',P0172:'Fuel mixture too rich (bank 1)',P0128:'Coolant thermostat below regulating temperature',P0442:'Small leak in the fuel vapour system',P0455:'Large leak in the fuel vapour system',P0113:'Intake air temperature sensor high',P0335:'Crankshaft position sensor fault',P0507:'Idle speed higher than expected'};
function decodeDtcs(text){var b=hexBytes(text),i=b.indexOf('43');if(i<0)return [];var d=b.slice(i+1);if(/CAN/i.test(S.protocol)||/^6/.test(S.protoNum||''))d=d.slice(1);var out=[];for(var k=0;k+1<d.length;k+=2){var a=parseInt(d[k],16),c=parseInt(d[k+1],16);if(!a&&!c)continue;out.push('PCBU'[a>>6]+((a>>4)&3)+(a&15).toString(16).toUpperCase()+pad2(c))}return out}
function pad2(n){return n.toString(16).toUpperCase().padStart(2,'0')}
async function readDtcs(){try{await readDtcs0()}finally{S.rd.dtc=false;render()}}
async function readDtcs0(){var r=await send('03',8000);var codes=decodeDtcs(r.text).filter(function(c,i,a){return a.indexOf(c)===i});S.dtcs=codes;var seen=S.rec?(S.rec.dtcSeen||(S.rec.dtcSeen={})):{};codes.forEach(function(c){if(!seen[c]){seen[c]=true;addEvent('error',c,DTCTXT[c]||'Fault code stored in the car','Stored code')}});render()}

/* ---------- events and ledger ---------- */
var latch={};
function addEvent(sev,code,msg,val){var r=S.rec,now=Date.now();var e={t:r?Math.round((now-r.start)/1000):0,sev:sev,code:code,msg:msg,val:val||''};if(r)r.events.push(e);
 if(S.demo){saveDraft();render();return}
 var L={id:'e'+now+'-'+Math.random().toString(36).slice(2,6),at:now,sev:sev,code:code,msg:msg,val:val||'',veh:S.profile.name,log:r?istParts(r.start).short+' · '+istParts(r.start).time:'',ack:false};
 S.ledger.push(L);DB.put('ledger',L).catch(function(){S.saveOk=false;renderBar()});saveDraft();renderBar();render()}
function cond(key,on,sev,code,msg,val){if(on&&!latch[key]){latch[key]=true;addEvent(sev,code,msg,val)}else if(!on)latch[key]=false}
function checkEvents(c){var eng=S.engine;
 cond('lv',eng&&c.volt!=null&&c.volt<12.2,'warning','LOW-V','Low system voltage with the engine running',c.volt!=null?c.volt.toFixed(1)+' V':'');
 cond('lvoff',!eng&&c.volt!=null&&c.volt<11.8,'warning','LOW-V','Battery voltage is low',c.volt!=null?c.volt.toFixed(1)+' V':'');
 cond('rev',eng&&c.rpm>S.profile.redline*0.9,'warning','OVER-REV','Engine speed near redline',Math.round(c.rpm||0)+' rpm');
 cond('hot',eng&&c.clt>=105&&c.clt<115,'warning','OVERHEAT','Coolant is running hot',Math.round(c.clt)+' °C');
 cond('hot2',eng&&c.clt>=115,'error','OVERHEAT','Coolant is dangerously hot. Stop and let the engine cool.',Math.round(c.clt)+' °C')}

/* ---------- recording ---------- */
function startSession(){var now=Date.now();S.rec={id:'s'+now,start:now,samples:[],events:[],dist:0,fuel:0,maxSpd:0,maxRpm:0,veh:S.demo?'Demo drive':S.profile.name,kind:S.profile.kind,demo:!!S.demo};latch={};
 S.recT=setInterval(sample,1000);S.saveT=setInterval(saveDraft,5000);saveDraft()}
function sample(){var r=S.rec,c=S.cur;if(!r)return;var t=Math.round((Date.now()-r.start)/1000);
 var row=[t,nn(c.rpm,0),nn(c.spd,0),nn(c.clt,0),nn(c.load,1),nn(c.thr,1),nn(c.maf,2),nn(c.iat,0),nn(c.volt,2),nn(c.fuel,1)];r.samples.push(row);
 var spd=c.spd||0;r.dist+=spd/3600;if(c.maf)r.fuel+=c.maf/14.7/740;r.maxSpd=Math.max(r.maxSpd,spd);r.maxRpm=Math.max(r.maxRpm,c.rpm||0);
 KEYS.forEach(function(k){if(S.na[k])return;var a=S.hist[k],v=c[k];a.push(v!=null&&!isNaN(v)?v:(a.length?a[a.length-1]:0));if(a.length>60)a.shift()});
 checkEvents(c);uiTick();updateChips()}
function saveDraft(){var r=S.rec;if(!r||!DB.db)return;DB.put('draft',{id:'draft',rec:r}).then(function(){S.lastSave=Date.now();if(!S.saveOk){S.saveOk=true;renderBar()}updateChips()}).catch(function(){S.saveOk=false;renderBar()})}
function summarise(r){var n=r.samples.length,dur=n?r.samples[n-1][0]:0,sum=0;r.samples.forEach(function(s){sum+=s[2]||0});return {id:r.id,start:r.start,end:r.start+dur*1000,dur:dur,veh:r.veh,kind:r.kind,samples:r.samples,events:r.events,dist:r.dist,fuel:r.fuel,maxSpd:r.maxSpd,maxRpm:r.maxRpm,avgSpd:n?sum/n:0,econ:r.dist>0.05&&r.fuel>0?r.fuel/r.dist*100:null,errN:r.events.filter(function(e){return e.sev==='error'}).length,warnN:r.events.filter(function(e){return e.sev==='warning'}).length,recovered:!!r.recovered,demo:!!r.demo}}
async function finishSession(){var r=S.rec;clearInterval(S.recT);clearInterval(S.saveT);S.rec=null;if(!r||r.samples.length<2){try{await DB.del('draft','draft')}catch(e){}return}
 var s=summarise(r);try{await DB.put('sessions',s);await DB.del('draft','draft');S.sessions.unshift(s);S.toast='Log saved: '+istFull(s.start)}catch(e){S.saveOk=false}render();renderBar()}
async function recover(){var d=await DB.all('draft');if(d.length&&d[0].rec&&d[0].rec.samples&&d[0].rec.samples.length>5){var r=d[0].rec;r.recovered=true;var s=summarise(r);s.events=s.events.concat([{t:s.dur,sev:'warning',code:'INTERRUPTED',msg:'The page closed or crashed during this drive. The log was recovered up to the last autosave.',val:'Recovered'}]);s.warnN++;
  var L={id:'e'+Date.now()+'-rec',at:Date.now(),sev:'warning',code:'INTERRUPTED',msg:'The page closed or crashed during a drive. The log was recovered up to the last autosave.',val:istFull(s.start),veh:s.veh,log:istParts(s.start).short+' · '+istParts(s.start).time,ack:false};
  await DB.put('sessions',s);await DB.put('ledger',L);S.sessions.unshift(s);S.ledger.push(L);S.toast='Recovered an unsaved log from '+istFull(s.start)}
 try{await DB.del('draft','draft')}catch(e){}}

/* ---------- connection lifecycle ---------- */
var polling=false;
async function connect(kind){if(S.status!=='off')return;S.status='connecting';S.msg='';S.demo=false;render();updateChips();
 try{var ok=kind==='serial'?await connectSerial():kind==='ble'?await connectBle():await connectDemo();
  if(!ok){S.status='off';S.msg='Connected, but the adapter did not answer. Try the other connection type, and check that it uses the ELM327 command set (most do, including OBDLink and other STN-based adapters).';if(tr){try{await tr.close()}catch(e){}tr=null}render();updateChips();return}
  await send('ATE0',2000);await send('ATL0',2000);await send('ATH0',2000);await send('ATSP0',2000);
  await readVolt();S.vin='';S.na={};S.naMask={};S.nd={};S.voltPid=null;S.voltFail=0;await readSupport();S.ecuSeen=!!S.supRange['00'];var dp=await send('ATDP',2500);S.protocol=clean(dp.text);
  S.status='on';S.engine=S.ecuSeen;timeouts=0;S.dtcsRead=S.ecuSeen;S.rd={pids:true,vin:S.ecuSeen,dtc:S.ecuSeen};startSession();S.page='dash';render();renderBar();updateChips();
  if(S.ecuSeen){readDtcs();readVin()}poll()
 }catch(e){S.status='off';S.msg=e.message||String(e);render();updateChips()}}
async function poll(){if(polling)return;polling=true;var misses=0,loop=0,mi=0;
 while(S.status==='on'){try{
  var mid=['clt','load','thr','maf','iat','volt','fuel'].filter(function(k){return !S.naMask[k]});
  var ok=await readPid('rpm');if(S.status!=='on')break;
  if(ok){S.engine=true;misses=0;
   if(!S.dtcsRead){S.dtcsRead=true;S.rd.dtc=true;S.rd.vin=!S.vin;readDtcs();if(!S.vin)readVin();if(!S.supRange['00'])readSupport()}
   await readPid('spd');
   for(var k=0;k<2&&mid.length;k++){var key=mid[mi%mid.length];mi++;
    if(key==='volt'&&S.voltPid===false)await readVolt();
    else{var okv=await readPid(key);if(key==='volt'&&!okv){S.voltFail=(S.voltFail||0)+1;if(S.voltFail>=3)S.voltPid=false}}}
  }else{misses++;if(misses>=3){if(S.engine&&S.cur.volt>13.2&&!S.ecuLost){S.ecuLost=true;addEvent('error','NO DATA','The engine computer stopped answering while the engine looked to be running','Timeout')}
    S.engine=false;['rpm','spd','load','thr','maf','clt','iat','fuel'].forEach(function(k){S.cur[k]=null});await readVolt();await sleep(1500)}}
  if(S.engine)S.ecuLost=false;loop++;if(loop>=5&&S.rd.pids)S.rd.pids=false;uiTick()
 }catch(e){break}}
 polling=false}
async function disconnect(){if(S.status==='off')return;S.status='off';S.engine=false;if(tr){var t=tr;tr=null;try{await t.close()}catch(e){}}await finishSession();S.demo=false;S.cur={};S.hist=emptyHist();render();renderBar();updateChips()}
async function linkLost(reason){if(S.status!=='on'||S.lost)return;S.lost=true;S.status='off';S.engine=false;
 try{addEvent('error','LINK-LOST',reason||'The adapter link dropped','Link lost')}catch(e){}
 if(tr){var t=tr;tr=null;try{t.close()}catch(e){}}
 await finishSession();S.demo=false;S.cur={};S.hist=emptyHist();S.lost=false;render();renderBar();updateChips()}

/* ---------- ui helpers ---------- */
var NAV=[['dash','Dashboard','Dash','M3.5 18a9 9 0 1 1 17 0M12 18l4-6'],['live','Live data','Live','M3 12h4l3-8 4 16 3-8h4'],['charts','Charts','Charts','M4 4v16h16M8 15l4-4 3 3 5-6'],['prob','Problems','Problems','M12 3l10 17H2zM12 10v4M12 16.5v1'],['logs','Logs','Logs','M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6'],['refl','Reflections','Reflect','M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z'],['conn','Connect','Connect','M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3']];
var TITLES={dash:'Dashboard',live:'Live data',charts:'Charts',prob:'Problems',logs:'Logs',refl:'Reflections',conn:'Connect'};
function unrev(){return S.ledger.filter(function(l){return !l.ack})}
function renderNav(){var u=unrev().length;var mk=function(cls,short){return NAV.map(function(n){var on=S.page===n[0];var bd=n[0]==='prob'&&u?'<span class="bdg">'+dot('r')+u+'</span>':'';return '<button class="'+cls+(on?' on':'')+'" data-act="go" data-arg="'+n[0]+'" '+(on?'aria-current="page"':'')+'><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+n[3]+'"></path></svg>'+(short?n[1]+bd:'<span class="nvt"><span>'+n[1]+'</span>'+(n[0]==='prob'&&u?'<span class="bdg2">'+dot('r')+u+' unreviewed</span>':'')+'</span>')+'</button>'}).join('')};
 $('nvs').innerHTML=mk('nv',false);$('bottom').innerHTML=mk('bn',true);
 try{var bt=$('bottom');if(bt&&bt.querySelector){var on=bt.querySelector('.on');if(on&&on.scrollIntoView&&bt.offsetParent!==null)on.scrollIntoView({inline:'center',block:'nearest'})}}catch(e){}}
function renderBar(){var u=unrev(),errs=u.filter(function(l){return l.sev==='error'}).length,h='';
 if(!S.saveOk)h='<div class="abar err" role="alert"><span class="sdw">'+dot('r')+'<b>Not saving</b></span><span class="abtx">Storage is blocked or full, so logs and problems may not be saved on this device. Free some space or allow site data.</span></div>';
 else if(u.length){var l=u.slice().sort(function(a,b){return b.at-a.at})[0];h='<div class="abar'+(errs?' err':'')+'" role="alert"><span class="sdw">'+dot(errs?'r':'a')+'<b>'+(errs?'Problems need attention':'Warnings to review')+'</b></span><span class="abtx">'+u.length+' unreviewed: '+errs+' error'+(errs===1?'':'s')+', '+(u.length-errs)+' warning'+(u.length-errs===1?'':'s')+'. Latest: '+esc(l.code+' · '+l.msg)+' ('+istParts(l.at).short+', '+istParts(l.at).time+')</span><button class="ib" data-act="go" data-arg="prob">Review problems</button></div>'}
 $('bar').innerHTML=h;renderNav()}
function updateChips(){var st=S.status==='on'?(S.engine?['g','Live']:['a','Powered · engine off']):S.status==='connecting'?['a','Connecting']:['r','Offline'];
 var h='<span class="chip">'+dot(st[0])+st[1]+'</span>';
 if(S.rec){h+='<span class="chip">'+dot('r')+'REC '+fmtT((Date.now()-S.rec.start)/1000)+'</span>';var ago=S.lastSave?Math.round((Date.now()-S.lastSave)/1000):null;h+='<span class="chip">'+dot(S.saveOk?'g':'r')+(S.saveOk?(ago==null?'Saving…':'Autosaved '+ago+' s ago'):'Not saved')+'</span>'}
 $('chips').innerHTML=h;$('foot').innerHTML=(S.status==='on'?esc(S.adapter)+'<br>'+esc(S.profile.name):'No adapter linked')+'<br><a href="privacy.html" target="_blank" rel="noopener">Privacy</a>'}
function go(p){S.page=p;S.openId=null;S.dk=null;render()}

/* ---------- gauges ---------- */
function geo(n,every,label){var path='',labels=[];for(var i=0;i<=n;i++){var a=(135+270*i/n)*Math.PI/180,major=i%every===0,r1=major?70:72,r2=78;path+='M'+(100+r1*Math.cos(a)).toFixed(1)+' '+(100+r1*Math.sin(a)).toFixed(1)+'L'+(100+r2*Math.cos(a)).toFixed(1)+' '+(100+r2*Math.sin(a)).toFixed(1);if(major)labels.push('<span class="gl" style="left:'+((100+90*Math.cos(a))/2).toFixed(1)+'%;top:'+((100+90*Math.sin(a))/1.75).toFixed(1)+'%">'+label(i)+'</span>')}return {path:path,labels:labels.join('')}}
function gauge(id,title,pid,unit,g){return '<section class="card dark"><div class="ch">'+title+'<span class="r">PID '+pid+'</span></div><div class="cb"><div class="gw"><svg viewBox="0 0 200 175" aria-hidden="true"><circle cx="100" cy="100" r="62" fill="none" stroke="#43423f" stroke-width="8" stroke-dasharray="292.2 400" transform="rotate(135 100 100)"></circle><circle id="'+id+'Arc" cx="100" cy="100" r="62" fill="none" stroke="#f1f0ec" stroke-width="8" stroke-dasharray="0 400" transform="rotate(135 100 100)"></circle><path d="'+g.path+'" stroke="#f1f0ec" stroke-width="1.5" fill="none"></path><line id="'+id+'Nd" x1="100" y1="100" x2="56" y2="144" stroke="#f1f0ec" stroke-width="3"></line><circle cx="100" cy="100" r="6" fill="#f1f0ec"></circle></svg>'+g.labels+'<div class="gv" id="'+id+'Val">--</div><div class="gu">'+unit+'</div></div></div></section>'}
function needle(p){p=Math.min(1,Math.max(0,p));var a=(135+270*p)*Math.PI/180;return [(100+56*Math.cos(a)).toFixed(1),(100+56*Math.sin(a)).toFixed(1)]}
function setGauge(id,val,max){var p=val==null?0:val/max,n=needle(p);var arc=$(id+'Arc'),nd=$(id+'Nd');if(arc)arc.setAttribute('stroke-dasharray',(292.2*Math.min(1,Math.max(0,p))).toFixed(1)+' 400');if(nd){nd.setAttribute('x2',n[0]);nd.setAttribute('y2',n[1])}var v=$(id+'Val');if(v)v.textContent=val==null?'--':String(Math.round(val))}
function spark(arr,min,max,dashed){if(!arr||arr.length<2)return '';var N=Math.max(arr.length,2);return '<polyline points="'+arr.map(function(v,i){return (i/(N-1)*300).toFixed(1)+','+(100-Math.min(1,Math.max(0,(v-min)/(max-min)))*100).toFixed(1)}).join(' ')+'" fill="none" stroke="'+(dashed?'#7a7974':'#242423')+'" stroke-width="'+(dashed?2:2.5)+'"'+(dashed?' stroke-dasharray="5 4"':'')+' vector-effect="non-scaling-stroke"></polyline>'}
function chartSvg(inner){return '<svg class="cg" viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1="25" x2="300" y2="25"></line><line x1="0" y1="50" x2="300" y2="50"></line><line x1="0" y1="75" x2="300" y2="75"></line>'+inner+'</svg>'}

/* ---------- pages ---------- */
var GS=geo(12,2,function(i){return String(i*20)});
function probHTML(){var rows=S.ledger.slice().filter(function(l){return S.ledFilter==='open'?!l.ack:true}).sort(function(a,b){return a.ack===b.ack?b.at-a.at:a.ack?1:-1});var u=unrev().length;
 return '<section class="card"><div class="ch">Problem ledger<span class="r">'+S.ledger.length+' recorded · '+u+' unreviewed</span></div><div class="cb row" style="justify-content:space-between"><span class="row"><button class="ib'+(S.ledFilter==='open'?'':' on')+'" data-act="filter" data-arg="all">All</button><button class="ib'+(S.ledFilter==='open'?' on':'')+'" data-act="filter" data-arg="open">Unreviewed</button></span><button class="ib" data-act="ackall"'+(u?'':' disabled')+'>Mark all reviewed</button></div><div class="tw"><table class="t"><thead><tr><th>When (IST)</th><th>Severity</th><th>Code</th><th>Description</th><th>Value</th><th>Vehicle and log</th><th>Status</th></tr></thead><tbody>'+
 rows.map(function(l){return '<tr><td class="m'+(l.ack?'':' hl')+'">'+esc(istParts(l.at).short+' · '+istParts(l.at).time)+'</td><td><span class="sdw">'+dot(l.sev==='error'?'r':'a')+l.sev+'</span></td><td class="m">'+esc(l.code)+'</td><td>'+esc(l.msg)+'</td><td class="m">'+esc(l.val)+'</td><td class="sm">'+esc(l.veh+(l.log?' · '+l.log:''))+'</td><td>'+(l.ack?'<span class="sdw">'+dot('g')+'Reviewed</span>':'<button class="ib on" data-act="ack" data-arg="'+l.id+'">Mark reviewed</button>')+'</td></tr>'}).join('')+'</tbody></table></div>'+(rows.length?'':'<div class="cb muted" style="border-top:1px solid #cfcdc8">No problems recorded. Every error and warning is kept here, even after you delete the log it came from.</div>')+'</section>'}
function logsHTML(){if(S.openId){var s=S.sessions.filter(function(x){return x.id===S.openId})[0];if(s)return logDetail(s)}
 return '<section class="card"><div class="ch">Saved logs<span class="r">'+S.sessions.length+' on this device</span></div><div class="tw"><table class="t"><thead><tr><th>Log started (IST)</th><th>Duration</th><th>Distance</th><th>Max speed</th><th>Mileage</th><th>Problems</th><th>Actions</th></tr></thead><tbody>'+
 S.sessions.map(function(s){return '<tr><td>'+esc(istFull(s.start))+(s.recovered?' <span class="sdw sm">'+dot('a')+'Recovered</span>':'')+(s.demo?' <span class="sdw sm">'+dot('n')+'Demo</span>':'')+'<div class="sm">'+esc(s.veh)+'</div></td><td class="m">'+fmtT(s.dur)+'</td><td class="m">'+s.dist.toFixed(1)+' km</td><td class="m">'+Math.round(s.maxSpd)+' km/h</td><td class="m">'+(s.econ?(100/s.econ).toFixed(1)+' km/L':'--')+'</td><td><span class="sdw">'+dot(s.errN?'r':s.warnN?'a':'g')+(s.errN?s.errN+' error'+(s.errN>1?'s':''):s.warnN?s.warnN+' warning'+(s.warnN>1?'s':''):'Clean')+'</span></td><td><span class="row"><button class="ib on" data-act="open" data-arg="'+s.id+'">Open</button><button class="ib" data-act="del" data-arg="'+s.id+'">Delete</button></span></td></tr>'}).join('')+'</tbody></table></div>'+(S.sessions.length?'':'<div class="cb muted" style="border-top:1px solid #cfcdc8">No logs yet. Link your adapter and a log starts by itself.</div>')+'</section>'}
function logDetail(s){var col=function(i){return s.samples.map(function(r){return r[i]==null?0:r[i]})};
 var ch=function(t,i,min,max,u){var a=col(i);return '<section class="card"><div class="ch">'+t+'<span class="r">'+u+'</span></div><div class="cb">'+chartSvg(spark(a,min,max,false))+'<div class="cap">axis '+min+' … '+max+'</div></div></section>'};
 return '<div class="row" style="justify-content:space-between"><button class="btn ghost" data-act="back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>Back to logs</button><span class="row"><button class="ib" data-act="csv" data-arg="'+s.id+'">Export CSV</button><button class="ib" data-act="del" data-arg="'+s.id+'">Delete</button></span></div>'+
 '<div class="grid gs"><div class="tile"><span class="lbl">Started</span><span class="v sm2">'+esc(istParts(s.start).short+' '+istParts(s.start).time)+'</span></div><div class="tile"><span class="lbl">Duration</span><span class="v">'+fmtT(s.dur)+'</span></div><div class="tile"><span class="lbl">Distance</span><span class="v">'+s.dist.toFixed(1)+'<small>km</small></span></div><div class="tile"><span class="lbl">Avg speed</span><span class="v">'+Math.round(s.avgSpd)+'<small>km/h</small></span></div><div class="tile"><span class="lbl">Max speed</span><span class="v">'+Math.round(s.maxSpd)+'<small>km/h</small></span></div><div class="tile"><span class="lbl">Max rpm</span><span class="v">'+Math.round(s.maxRpm)+'</span></div><div class="tile"><span class="lbl">Mileage</span><span class="v">'+(s.econ?(100/s.econ).toFixed(1):'--')+'<small>km/L</small></span></div></div>'+
 '<div class="grid g2">'+ch('Speed',2,0,200,'km/h')+ch('Engine speed',1,0,S.profile.kind==='bike'?12000:8000,'rpm')+ch('Coolant temperature',3,0,130,'°C')+ch('Battery voltage',8,10,16,'V')+'</div>'+
 '<section class="card"><div class="ch">Problems in this log<span class="r">'+s.events.length+'</span></div><div class="tw"><table class="t"><thead><tr><th>Time</th><th>Severity</th><th>Code</th><th>Description</th><th>Value</th></tr></thead><tbody>'+s.events.map(function(e){return '<tr><td class="m">'+fmtT(e.t)+'</td><td><span class="sdw">'+dot(e.sev==='error'?'r':'a')+e.sev+'</span></td><td class="m">'+esc(e.code)+'</td><td>'+esc(e.msg)+'</td><td class="m">'+esc(e.val)+'</td></tr>'}).join('')+'</tbody></table></div>'+(s.events.length?'':'<div class="cb muted" style="border-top:1px solid #cfcdc8">Clean drive. No errors or warnings.</div>')+'</section>'}
function connHTML(){var on=S.status==='on',p=S.profile;
 var noApi=!('serial' in navigator)&&!('bluetooth' in navigator);
 return (noApi?'<div class="note2">This browser cannot connect to adapters. Use Chrome or Edge on a laptop, or Chrome on Android with a Bluetooth Low Energy adapter. On an iPhone, a browser such as Bluefy adds Bluetooth Low Energy support. You can still try the demo drive below.</div>':'')+'<section class="card"><div class="ch">Adapter<span class="r">any OBD2 adapter</span></div><div class="cb" style="gap:14px"><div class="opts"><div class="opt"><b>Bluetooth serial or USB</b><p class="note">Use this if you paired the adapter in your computer\'s Bluetooth settings (PIN usually 1234 or 0000), or it plugs into USB.</p><button class="btn" data-act="connect" data-arg="serial"'+(S.status!=='off'||!('serial' in navigator)?' disabled':'')+'>Connect serial</button></div><div class="opt"><b>Bluetooth Low Energy</b><p class="note">Use this if the adapter does not appear in your Bluetooth settings.</p><button class="btn" data-act="connect" data-arg="ble"'+(S.status!=='off'||!('bluetooth' in navigator)?' disabled':'')+'>Connect Low Energy</button></div><div class="opt"><b>Demo drive</b><p class="note">A simulated car on a five-minute loop. No adapter needed. Good for trying Pushpak first. Demo logs are marked and never add problems to your ledger.</p><button class="btn ghost" data-act="connect" data-arg="demo"'+(S.status!=='off'?' disabled':'')+'>Start demo</button></div></div>'+
 '<div class="row"><button class="btn ghost" data-act="disconnect"'+(S.status==='off'?' disabled':'')+'>Disconnect</button><span class="cap">'+(on?dot('g')+'Connected · '+esc(S.adapter)+(S.conn==='serial'?' · '+S.baud+' baud':S.conn==='demo'?' · simulated':' · '+esc(S.device)):S.status==='connecting'?dot('a')+'Connecting…':dot('n')+'Not connected')+'</span></div>'+(S.msg?'<div class="note2">'+esc(S.msg)+'</div>':'')+
 (on?'<div class="kv"><span>Protocol</span><span>'+esc(S.protocol||'--')+'</span></div>':'')+'</div></section>'+
 '<section class="card"><div class="ch">Adapter types<span class="r">what Pushpak can talk to</span></div><div class="cb"><div class="cap">Adapter not connecting? <a href="adapter-test.html" target="_blank" rel="noopener">Run the adapter test</a> and send the report.</div>'+[['ELM327 and clones','The most common adapter. Bluetooth, Wi-Fi or USB.','Supported','g'],['STN-based adapters, such as OBDLink','Same commands as ELM327, with extra speed and features.','Supported','g'],['Plain CAN adapters (SLCAN style)','These carry raw CAN messages, so Pushpak must speak OBD itself.','Planned','a'],['K-line cables for older cars and many bikes','Needed for vehicles from before CAN, and for most motorcycles.','Planned','a'],['Adapters locked to their own app','They use private protocols tied to the maker\'s app, so they usually cannot be used by another app.','Not supported','n']].map(function(r){return '<div class="kv" style="align-items:flex-start"><span><b>'+r[0]+'</b><div class="cap" style="text-align:left;margin-top:2px">'+r[1]+'</div></span><span><span class="sdw">'+dot(r[3])+r[2]+'</span></span></div>'}).join('')+'</div></section>'+
 '<section class="card"><div class="ch">Your vehicle<span class="r">saved on this device</span></div><div class="cb" style="gap:14px"><div class="grid g3"><div><label class="lbl" for="pKind">Type</label><div style="height:6px"></div><select id="pKind" class="sel" data-field="kind"><option value="car"'+(p.kind==='car'?' selected':'')+'>Car</option><option value="bike"'+(p.kind==='bike'?' selected':'')+'>Bike</option></select></div><div><label class="lbl" for="pName">Make and model</label><div style="height:6px"></div><input id="pName" class="sel" type="text" data-field="name" value="'+esc(p.name)+'"></div><div><label class="lbl" for="pRed">Redline, rpm</label><div style="height:6px"></div><input id="pRed" class="sel" type="number" min="3000" max="16000" step="100" data-field="redline" value="'+p.redline+'"></div></div><p class="note">Mileage is estimated from the air-flow reading and assumes a petrol engine. It can differ from a tank-to-tank check by a few percent.</p></div></section>'+
 '<section class="card"><div class="ch">Raw adapter log<span class="r">last '+S.logLines.length+' lines</span></div><div class="con" id="rawlog">'+esc(S.logLines.join('\n'))+'</div></section>'}
function render(){renderNav();var t=$('title');if(t)t.textContent=S.dk&&INFO[S.dk]?INFO[S.dk].n:TITLES[S.page];var v=$('view');
 v.innerHTML=(S.toast?'<div class="note2">'+esc(S.toast)+'<button class="ib" data-act="toastx">Dismiss</button></div>':'')+pageHTML();
 uiTick();updateChips()}

/* ---------- actions ---------- */
function csv(s){var rows=['time_s,rpm,speed_kmh,coolant_c,load_pct,throttle_pct,maf_gs,intake_c,battery_v,fuel_pct'].concat(s.samples.map(function(r){return r.map(function(v){return v==null?'':v}).join(',')}));var b=new Blob([rows.join('\n')],{type:'text/csv'}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='pushpak-'+new Date(s.start).toISOString().slice(0,16).replace(/[:T]/g,'-')+'.csv';document.body.appendChild(a);a.click();document.body.removeChild(a)}
function confirmDelete(s){$('dlg').innerHTML='<div class="ov"><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dt"><div class="dh"><div class="lbl">Please confirm</div><div class="dt" id="dt">Delete this log?</div></div><div class="db"><p>"'+esc(istFull(s.start))+'" will be removed from this device, including its charts and readings. Problems found in it stay in the problem ledger.</p><p class="cap" style="margin-top:10px">There is no cloud backup yet, so it cannot be recovered. Export it first if you want a copy.</p></div><div class="df"><button class="btn ghost" data-act="cancel">Cancel</button><button class="btn" data-act="reallydel" data-arg="'+s.id+'">'+dot('r')+'Delete log</button></div></div></div>'}
async function act(name,arg){
 if(name==='go')go(arg);
 else if(name==='connect')connect(arg);
 else if(name==='disconnect')disconnect();
 else if(name==='filter'){S.ledFilter=arg;render()}
 else if(name==='ack'||name==='ackall'){S.ledger.forEach(function(l){if(!l.ack&&(name==='ackall'||l.id===arg)){l.ack=true;l.ackAt=Date.now();DB.put('ledger',l).catch(function(){S.saveOk=false})}});render();renderBar()}
 else if(name==='open'){S.openId=arg;render()}
 else if(name==='back'){S.openId=null;render()}
 else if(name==='csv'){var s=S.sessions.filter(function(x){return x.id===arg})[0];if(s)csv(s)}
 else if(name==='del'){var d=S.sessions.filter(function(x){return x.id===arg})[0];if(d)confirmDelete(d)}
 else if(name==='cancel'){$('dlg').innerHTML=''}
 else if(name==='reallydel'){try{await DB.del('sessions',arg)}catch(e){S.saveOk=false}S.sessions=S.sessions.filter(function(x){return x.id!==arg});if(S.openId===arg)S.openId=null;$('dlg').innerHTML='';render();renderBar()}
 else if(name==='toastx'){S.toast='';render()}
 else if(name==='detail'){S.dk=arg;S.dscope=null;S.dsc=0;render()}
 else if(name==='dkback'){S.dk=null;render()}
 else if(name==='dscope'){S.dscope=arg;render()}
 else if(name==='lgroup'){S.lg=arg;render()}
 else if(name==='vehtoggle'){S.vehOpen=S.vehOpen===false;render()}
 else if(name==='sntoggle'){S.snShow=!S.snShow;render()}
 else if(name==='snrow'){S.snOpen=S.snOpen||{};if(S.snOpen[arg])delete S.snOpen[arg];else S.snOpen[arg]=true;render()}
 else if(name==='period'){S.period=arg;render()}
 else if(name==='rfwork')setRf(arg,'focus');
 else if(name==='rffixed')setRf(arg,'fixed');
 else if(name==='rfhide')setRf(arg,'dismissed')}
function field(k,v){if(k==='fuelPrice'){S.fuelPrice=v;try{localStorage.setItem('pushpak_fuelprice_v1',v)}catch(e){}return}if(k==='redline')v=Math.max(3000,parseInt(v,10)||6500);S.profile[k]=v;try{localStorage.setItem('pushpak_profile',JSON.stringify(S.profile))}catch(e){}}
document.addEventListener('click',function(e){var t=e.target.closest?e.target.closest('[data-act]'):null;if(t&&!t.disabled)act(t.getAttribute('data-act'),t.getAttribute('data-arg'))});
document.addEventListener('change',function(e){var t=e.target;if(t&&t.getAttribute&&t.getAttribute('data-field')){field(t.getAttribute('data-field'),t.value);if(S.page==='conn'||S.page==='refl')render()}});
setInterval(function(){updateChips();if(S.page==='conn'&&$('rawlog')){var r=$('rawlog');r.textContent=S.logLines.join('\n');r.scrollTop=r.scrollHeight}},1000);
window.addEventListener('pagehide',function(){saveDraft()});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden')saveDraft()});

/* ============ overview, live data, charts, detail, reflections, vehicle, sensors ============ */
var KEYS=['rpm','spd','clt','load','thr','maf','iat','volt','fuel'];
var KIDX={rpm:1,spd:2,clt:3,load:4,thr:5,maf:6,iat:7,volt:8,fuel:9};
function emptyHist(){var h={};KEYS.forEach(function(k){h[k]=[]});return h}
function clamp(v,a,b){return Math.min(b,Math.max(a,v))}
var INFO={
 rpm:{n:'Engine speed',pid:'010C',u:'rpm',d:0,g:'Engine',min:0,max:8000,codes:['OVER-REV','P0300','NO DATA'],about:'How many times a minute the engine spins (rpm means revolutions per minute). Higher revs use more fuel and wear the engine faster.',r:'Idle is about 700 to 1,000 rpm. Relaxed cruising is about 1,500 to 2,500 rpm.'},
 spd:{n:'Vehicle speed',pid:'010D',u:'km/h',d:0,g:'Engine',min:0,max:200,codes:[],about:'How fast the vehicle is moving, as reported by the engine computer (the ECU). Fuel use climbs quickly as speed rises.',r:'Fuel economy is usually best around 60 to 90 km/h.'},
 clt:{n:'Coolant temperature',pid:'0105',u:'°C',d:0,g:'Temps',min:0,max:130,codes:['OVERHEAT'],about:'How hot the liquid that cools the engine is. A warm engine burns fuel more cleanly and wears less.',r:'Normal is about 80 to 100 °C once warm. Above 105 °C is too hot.'},
 load:{n:'Engine load',pid:'0104',u:'%',d:1,g:'Engine',min:0,max:100,codes:['P0300'],about:'How hard the engine is working right now, as a share of the most it can do. Higher load means more fuel burned.',r:'Idle about 15 to 30 %. Steady cruising about 25 to 50 %.'},
 thr:{n:'Throttle position',pid:'0111',u:'%',d:1,g:'Engine',min:0,max:100,codes:[],about:'How far the valve that lets air into the engine is open. 0 % is closed (foot off the pedal) and 100 % is wide open.',r:'Small, steady openings use the least fuel.'},
 maf:{n:'Air flow (MAF)',pid:'0110',u:'g/s',d:1,g:'Fuel',min:0,max:60,codes:['FT-LEAN'],about:'How much air, in grams per second, is entering the engine. The computer measures it to decide how much fuel to add.',r:'Idle about 2 to 5 g/s. It rises with revs and load.'},
 iat:{n:'Intake air temperature',pid:'010F',u:'°C',d:0,g:'Temps',min:0,max:80,codes:[],about:'How warm the air entering the engine is. Hot air is thinner, which slightly lowers power and efficiency.',r:'Close to the outside temperature, a little higher in traffic.'},
 volt:{n:'Battery voltage',pid:'0142',u:'V',d:2,g:'Electrical',min:10,max:16,codes:['LOW-V'],about:'Battery voltage as seen by the engine computer. With the engine off it shows battery health. With the engine running it shows whether the alternator is charging properly.',r:'Engine off about 12.4 to 12.8 V. Running about 13.5 to 14.8 V.'},
 fuel:{n:'Fuel tank level',pid:'012F',u:'%',d:0,g:'Fuel',min:0,max:100,codes:[],about:'Fuel tank level, as a percentage of a full tank.',r:'Avoid running below about 15 %. Very low fuel can stress the fuel pump.'}
};
function rlMax(){return S.profile.kind==='bike'?12000:8000}
function vstat(k,v,eng){if(v==null||isNaN(v))return 'x';switch(k){
 case 'rpm':return v>S.profile.redline*0.9?'r':v>S.profile.redline*0.6?'a':'g';
 case 'spd':return v>120?'r':v>100?'a':'g';
 case 'clt':return v>=105?'r':(v>=98||v<70)?'a':'g';
 case 'iat':return v>60?'a':'g';
 case 'volt':return (v<12||v>15)?'r':v<(eng?13.2:12.2)?'a':'g';
 case 'fuel':return v<10?'r':v<20?'a':'g';
 case 'load':return v>90?'r':v>80?'a':'g';
 case 'thr':return v>90?'a':'g';
 default:return 'g'}}
var DNAME={r:'alert',a:'watch',g:'ok',n:'',x:''};
function fv(k,v){return v==null||isNaN(v)?'--':Number(v).toFixed(INFO[k].d)}
function isTxt(t){return t==='Not available'||t==='Reading…'}
function shown(k){if(S.status!=='on')return '--';if(S.na[k])return 'Not available';var v=liveVal(k);if(v==null)return S.rd&&S.rd.pids?'Reading…':'--';return fv(k,v)}
function sdot(k){if(S.status==='on'&&S.na[k])return 'n';return vstat(k,liveVal(k),S.engine)}
function liveVal(k){var c=S.cur;if(S.status!=='on')return null;if(k==='volt')return c.volt!=null?c.volt:null;return S.engine?(c[k]!=null?c[k]:null):null}
function econNow(){var c=S.cur;if(!S.engine||!c.maf||!(c.spd>5))return null;return c.maf/14.7/0.74*3.6/c.spd*100}

/* ---------- vehicle identity ---------- */
var WMI={MA3:'Maruti Suzuki',MA1:'Mahindra',MAT:'Tata Motors',MAL:'Hyundai Motor India',MD2:'Bajaj Auto',ME4:'Honda Motorcycle & Scooter India',MBL:'Hero MotoCorp'};
function vinDecode(v){if(!v||v.length!==17)return {make:'Not reported',year:'Not reported'};var yc='ABCDEFGHJKLMNPRSTVWXY123456789',i=yc.indexOf(v[9]);return {make:WMI[v.slice(0,3)]||'Unknown maker ('+v.slice(0,3)+')',year:i<0?'Not reported':String(/[A-Z]/.test(v[6])?2010+i:1980+i)}}
async function readVin(){try{await readVin0()}finally{S.rd.vin=false;render()}}
async function readVin0(){var r=await send('0902',9000),b=hexBytes(r.text),i=-1;for(var k=0;k<b.length-2;k++)if(b[k]==='49'&&b[k+1]==='02'){i=k;break}if(i<0)return;var ch=b.slice(i+3).map(function(h){return parseInt(h,16)}).filter(function(c){return c>=48&&c<=90}).slice(-17).map(function(c){return String.fromCharCode(c)}).join('');if(ch.length===17){S.vin=ch;render()}}

/* ---------- overview (at a glance) ---------- */
function glanceHTML(){var g=function(id,l,act,arg){return '<button class="tile tb" data-act="'+act+'" data-arg="'+arg+'"><span class="lbl"><i class="sd x" id="'+id+'D" aria-hidden="true"></i>'+l+'</span><span class="v"><span id="'+id+'">--</span><small id="'+id+'U"></small></span></button>'};
 return '<section aria-label="At a glance"><div class="grid gt">'+g('gPr','Problems','go','prob')+g('gMil','Check engine light','go','prob')+g('gClt','Coolant','detail','clt')+g('gVolt','Battery','detail','volt')+g('gFuel','Fuel level','detail','fuel')+g('gMi','Mileage','go','refl')+'</div></section>'}
function setT(id,v,u,dotc){var e=$(id);if(e){e.textContent=v;e.className=isTxt(v)?'na':''}var q=$(id+'U');if(q)q.textContent=isTxt(v)?'':(u||'');var d=$(id+'D');if(d)d.className='sd '+(dotc||'x')}
function glanceUpdate(){var u=unrev(),errs=u.filter(function(l){return l.sev==='error'}).length,on=S.status==='on';
 setT('gPr',String(u.length),u.length?'to review':'none open',errs?'r':u.length?'a':'g');
 setT('gMil',on?(S.dtcs.length?'ON':'OFF'):'--','',on?(S.dtcs.length?'r':'g'):'x');
 setT('gClt',shown('clt'),'°C',sdot('clt'));setT('gVolt',shown('volt'),'V',sdot('volt'));setT('gFuel',shown('fuel'),'%',sdot('fuel'));
 var r=S.rec,noM=S.status==='on'&&S.na.maf;setT('gMi',noM?'Not available':(r&&r.fuel>0&&r.dist>0.05?(r.dist/r.fuel).toFixed(1):'--'),'km/L',noM?'n':'x')}

/* ---------- dashboard ---------- */
function tile(key){var i=INFO[key];return '<button class="tile tb" data-act="detail" data-arg="'+key+'" aria-label="Open details for '+i.n+'"><span class="lbl"><i class="sd x" id="v_'+key+'D" aria-hidden="true"></i>'+i.n+'</span><span class="v"><span id="v_'+key+'">--</span><small id="v_'+key+'U">'+i.u+'</small></span></button>'}
function dashHTML(){var RG=geo(16,2,function(i){return String(i/2*(S.profile.kind==='bike'?1.5:1)).replace(/\.0$/,'')});
 return '<div id="notice"></div>'+glanceHTML()+'<div class="grid g3">'+gauge('spd','Speed','010D','km/h',GS)+gauge('rpm','Engine speed','010C','rpm',RG)+'<section class="card"><div class="ch">Trip<span class="r">since connect</span></div><div class="cb"><div class="kv"><span>Distance</span><span id="tDist">--</span></div><div class="kv"><span>Time</span><span id="tTime">--</span></div><div class="kv"><span>Average speed</span><span id="tAvg">--</span></div><div class="kv"><span>Mileage (estimate)</span><span id="tKmpl">--</span></div><div class="kv"><span>Economy now</span><span id="tNow">--</span></div></div></section></div>'+
 '<div class="grid gt">'+['clt','load','thr','volt','iat','maf','fuel'].map(tile).join('')+'</div>'+
 '<section class="card"><div class="ch">Live trace · last 60 s<span class="r">solid speed · dashed rpm</span></div><div class="cb"><div id="trace"></div></div></section>'+
 '<section class="card"><div class="ch">Stored fault codes<span class="r">Mode 03</span></div><div class="cb" id="dtcBox"></div></section>'+vehHTML()+sensHTML()}
function dashUpdate(){if(S.page!=='dash'||!$('spdVal'))return;var c=S.cur,on=S.status==='on',eng=S.engine,rl=rlMax();
 glanceUpdate();setGauge('spd',eng?c.spd:null,240);setGauge('rpm',eng?c.rpm:null,rl);
 ['clt','load','thr','volt','iat','maf','fuel'].forEach(function(k){var t=shown(k),e=$('v_'+k),d=$('v_'+k+'D'),q=$('v_'+k+'U');if(e){e.textContent=t;e.className=isTxt(t)?'na':''}if(q)q.textContent=isTxt(t)?'':INFO[k].u;if(d)d.className='sd '+sdot(k)});
 if(S.status==='on'){if(S.na.spd&&$('spdVal'))$('spdVal').textContent='N/A';if(S.na.rpm&&$('rpmVal'))$('rpmVal').textContent='N/A'}
 var r=S.rec,tx=function(id,t){var e=$(id);if(e)e.textContent=t};
 if(r){var dur=(Date.now()-r.start)/1000;tx('tDist',r.dist.toFixed(2)+' km');tx('tTime',fmtT(dur));tx('tAvg',dur>5?(r.dist/dur*3600).toFixed(0)+' km/h':'--');tx('tKmpl',S.na.maf?'Not available':(r.fuel>0&&r.dist>0.05?(r.dist/r.fuel).toFixed(1)+' km/L':'--'));var en=econNow();tx('tNow',S.na.maf?'Not available':(en?en.toFixed(1)+' L/100 km':'--'))}
 else{['tDist','tTime','tAvg','tKmpl','tNow'].forEach(function(i){tx(i,'--')})}
 var tr_=$('trace');if(tr_)tr_.innerHTML=chartSvg(spark(S.hist.rpm,0,rl,true)+spark(S.hist.spd,0,200,false));
 var rdAny=S.status==='on'&&(S.rd.pids||S.rd.vin||S.rd.dtc);
 var nt=$('notice');if(nt)nt.innerHTML=rdAny?'<div class="note2">Reading your vehicle: supported readings, VIN and fault codes. Each value appears as the car answers. Anything the car does not report will say Not available.</div>':S.status==='off'?'<div class="note2">No adapter linked. Open Connect to link your adapter. Every value reads -- until you do.<button class="ib" data-act="go" data-arg="conn">Connect</button></div>':(on&&!eng?'<div class="note2">Powered and logging. The engine is off, so vehicle values read -- until the engine computer wakes. Battery voltage is still recorded.</div>':'');
 var db=$('dtcBox');if(db)db.innerHTML=!on?'<span class="muted">Connect to read codes.</span>':S.dtcs.length?S.dtcs.map(function(c){return '<div class="kv"><span>'+dot('r')+esc(c)+' · '+esc(DTCTXT[c]||'Stored in the car')+'</span><span>Stored</span></div>'}).join(''):'<span class="muted">'+(S.ecuSeen||eng?'No fault codes stored.':'Start the engine to read codes.')+'</span>';
 snUpdate()}

/* ---------- vehicle details ---------- */
function vehRows(){var on=S.status==='on',p=S.profile,d=vinDecode(S.vin),bike=p.kind==='bike',NA='Not available',RD='Reading…';
 var vinTxt=!on?'--':S.vin?S.vin:(S.rd.vin?RD:NA);
 var dtc=!on?'--':S.rd.dtc?RD:(S.ecuSeen||S.engine?(S.dtcs.length?S.dtcs.length+' stored':'None stored'):NA);
 return [['Vehicle',on?p.name+' · '+(bike?'Bike':'Car'):'--'],['VIN',vinTxt],['Maker (from VIN)',!on?'--':S.vin?d.make:(S.rd.vin?RD:NA)],['Model year',!on?'--':S.vin?d.year:(S.rd.vin?RD:NA)],['Protocol',!on?'--':S.protocol||NA],['Adapter',on?S.adapter+(S.conn==='serial'?' · '+S.baud+' baud':''):'--'],['Fault codes',dtc],['Supported readings',!on?'--':S.supported?S.supported+' of 96 (01 to 60)':(S.rd.pids?RD:NA)]]}
function vehHTML(){var open=S.vehOpen!==false;return '<section class="card" aria-label="Vehicle"><div class="ch">Vehicle<span class="r">'+(S.status==='on'&&(S.rd.vin||S.rd.dtc||S.rd.pids)?'<span class="cap" style="margin-right:10px">Reading…</span>':'')+'<button class="ib" aria-expanded="'+open+'" data-act="vehtoggle">'+(open?'Hide details':'Show details')+'</button></span></div><div class="cb">'+(open?vehRows().map(function(r){return '<div class="kv"><span>'+r[0]+'</span><span>'+esc(r[1])+'</span></div>'}).join('')+'<div class="cap">Only what the car reports is filled in. Anything it does not report says Not available, and nothing is guessed. Make and model are not sent by the vehicle, so the name is the one you gave in Connect.'+(S.status==='on'&&!S.ecuSeen&&!S.engine?' Start the engine, and the car will answer these.':'')+'</div>':'<div class="kv" style="border:0;padding:0"><span>'+(S.status==='on'?esc(S.profile.name):'Connect to see the vehicle details.')+'</span><span></span></div>')+'</div></section>'}

/* ---------- sensors ---------- */
var SENSORS=[
 ['crank','Crankshaft position sensor','Tells the engine computer how fast the engine is spinning and exactly where each piston is. It uses this to time the spark and fuel and to spot misfires.','rpm','PID 010C',['OVER-REV','P0300'],'obd'],
 ['vss','Vehicle speed sensor','Measures how fast the vehicle is moving. The computer uses it for idle and gear control.','spd','PID 010D',[],'obd'],
 ['ect','Coolant temperature sensor','Reads how hot the engine coolant is, so the computer can adjust fuel while the engine warms up and protect it from overheating.','clt','PID 0105',['OVERHEAT'],'obd'],
 ['iat','Intake air temperature sensor','Measures how warm the air going into the engine is. Cold air is denser, so the computer adds more fuel.','iat','PID 010F',[],'obd'],
 ['maf','Air flow (MAF) sensor','Measures how much air enters the engine so the computer can add the right amount of fuel.','maf','PID 0110',['FT-LEAN'],'obd'],
 ['tps','Throttle position sensor','Reports how far the throttle valve, which lets air into the engine, is open.','thr','PID 0111',[],'obd'],
 ['lvl','Fuel level sender','A float in the tank that tells the computer, and your fuel gauge, how much fuel is left.','fuel','PID 012F',[],'obd'],
 ['volt','Battery and charging voltage monitor','The engine computer measures battery voltage. With the engine off it shows battery health, and with the engine running it shows whether the alternator is charging properly.','volt','PID 0142',['LOW-V'],'obd'],
 ['link','Engine computer link','Not a sensor. The connection between the adapter and the engine computer. A fault here means it stopped answering for a moment.','','Adapter to engine computer',['NO DATA','LINK-LOST'],'link'],
 ['o2','Oxygen (O2) sensor','Sits in the exhaust and checks whether the fuel mixture is rich or lean, so the computer can correct it and keep emissions low.','','Not read yet by this version',['P0420','P0130','P0131'],'na'],
 ['knock','Knock sensor','Listens for engine knock, a harmful pinging caused by fuel igniting too early.','','Not part of standard OBD2',[],'na'],
 ['cam','Camshaft position sensor','Tells the computer which stroke each cylinder is on, so fuel and spark are timed exactly.','','Not part of standard OBD2',[],'na'],
 ['wheel','Wheel speed (ABS) sensors','One at each wheel. They detect a wheel that is about to lock under braking.','','Not part of standard OBD2',[],'na']];
function allEvents(){var out=[];S.sessions.forEach(function(s){(s.events||[]).forEach(function(e){if(!s.demo)out.push({e:e,where:istParts(s.start).short})})});(S.rec&&!S.demo?S.rec.events:[]).forEach(function(e){out.push({e:e,where:'this drive'})});return out}
function sensFaults(sn){var by={};allEvents().forEach(function(o){if(sn[5].indexOf(o.e.code)>=0){var c=by[o.e.code]||(by[o.e.code]={code:o.e.code,msg:o.e.msg,sev:o.e.sev,n:0,last:''});c.n++;c.last=o.where}});return Object.keys(by).map(function(k){return by[k]})}
function sensReading(sn){if(sn[6]==='na')return ['Not available','n'];if(sn[6]==='link')return [S.status==='on'?(S.engine?'Answering':'Engine off'):'--',S.status==='on'?(S.engine?'g':'a'):'x'];if(S.status==='on'&&S.na[sn[3]])return ['Not available','n'];var v=liveVal(sn[3]);return [v==null?(S.status==='on'&&S.rd.pids?'Reading…':'--'):fv(sn[3],v)+' '+INFO[sn[3]].u,vstat(sn[3],v,S.engine)]}
function sensHTML(){var on=S.snShow;S.snOpen=S.snOpen||{};var withF=SENSORS.filter(function(s){return sensFaults(s).length}).length;
 var head='<section class="card" aria-label="Sensor details"><div class="ch">Sensor details<span class="r">'+SENSORS.length+' sensors · '+withF+' with faults observed</span></div><div class="cb" style="flex-direction:row;flex-wrap:wrap;justify-content:space-between;align-items:center"><span class="muted" style="max-width:640px">Every sensor Pushpak can see or knows about: what it does, its reading, and any faults seen so far in your saved logs and this drive.</span><button class="ib" aria-expanded="'+!!on+'" data-act="sntoggle">'+(on?'Hide sensors':'Show all sensors')+'</button></div>';
 if(!on)return head+'</section>';
 return head+SENSORS.map(function(sn){var f=sensFaults(sn),rd=sensReading(sn),open=!!S.snOpen[sn[0]],dt=f.some(function(x){return x.sev==='error'})?'r':f.length?'a':(sn[6]==='na'?'n':'g'),rank={r:3,a:2,g:1,n:0,x:-1},row=rank[dt]>=rank[rd[1]]?dt:rd[1];
  var d=open?'<div class="snd"><div><div class="lbl">What it does</div><div>'+esc(sn[2])+'</div></div><div><div class="lbl">How Pushpak reads it</div><div class="mono sm">'+esc(sn[4])+'</div></div><div><div class="lbl">Faults observed so far</div>'+(f.length?f.map(function(x){return '<div class="kv"><span>'+dot(x.sev==='error'?'r':'a')+esc(x.code+' · '+x.msg)+'</span><span>'+x.n+' time'+(x.n>1?'s':'')+' · last: '+esc(x.last)+'</span></div>'}).join(''):'<div class="muted">'+(sn[6]==='na'?'Faults on this sensor are not visible through standard OBD2.':'None observed in your saved logs or this drive.')+'</div>')+'</div>'+(sn[3]?'<div><button class="ib" data-act="detail" data-arg="'+sn[3]+'">Open timeline</button></div>':'')+'</div>':'';
  return '<div class="snrow"><button class="snh" aria-expanded="'+open+'" data-act="snrow" data-arg="'+sn[0]+'"><span class="n">'+dot(row)+'<b>'+esc(sn[1])+'</b></span><span class="rd" id="sn_'+sn[0]+'">'+esc(rd[0])+'</span><span class="fl">'+(sn[6]==='na'?'Cannot be observed':f.length?f.reduce(function(a,x){return a+x.n},0)+' fault'+(f.length>1||f[0].n>1?'s':'')+' observed':'None observed')+'</span><svg class="chv'+(open?' o':'')+'" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></button>'+d+'</div>'}).join('')+'</section>'}
function snUpdate(){if(!S.snShow)return;SENSORS.forEach(function(sn){var e=$('sn_'+sn[0]);if(e)e.textContent=sensReading(sn)[0]})}

/* ---------- live data table ---------- */
var GROUPS=['All','Engine','Temps','Fuel','Electrical'];
function liveHTML(){var g=S.lg||'All';return '<div class="row">'+GROUPS.map(function(x){return '<button class="ib'+(g===x?' on':'')+'" data-act="lgroup" data-arg="'+x+'">'+x+'</button>'}).join('')+'</div><section class="card"><div class="ch">Parameters<span class="r">refreshed every second</span></div><div class="tw"><table class="t"><thead><tr><th>PID</th><th>Parameter</th><th>Value</th><th>Unit</th></tr></thead><tbody>'+
 KEYS.filter(function(k){return g==='All'||INFO[k].g===g}).map(function(k){var i=INFO[k];return '<tr><td class="m">'+i.pid+'</td><td><button class="lk" data-act="detail" data-arg="'+k+'">'+i.n+'</button><div class="sm" style="max-width:520px">'+esc(i.about.split('. ')[0].replace(/\.$/,'')+'.')+'</div></td><td class="m"><i class="sd x" id="l_'+k+'D" aria-hidden="true"></i><span id="l_'+k+'">--</span></td><td class="m" id="l_'+k+'U">'+i.u+'</td></tr>'}).join('')+
 (g==='All'||g==='Fuel'?'<tr><td class="m">CALC</td><td>Instant fuel economy<div class="sm">Fuel burned per 100 km right now, worked out from air flow and speed. It assumes a petrol engine.</div></td><td class="m"><span id="l_ie">--</span></td><td class="m">L/100 km</td></tr>':'')+'</tbody></table></div></section>'}
function liveUpdate(){if(S.page!=='live')return;KEYS.forEach(function(k){var t=shown(k),e=$('l_'+k),d=$('l_'+k+'D'),q=$('l_'+k+'U');if(e){e.textContent=t;e.className=isTxt(t)?'na':''}if(q)q.textContent=isTxt(t)?'':INFO[k].u;if(d)d.className='sd '+sdot(k)});var ie=$('l_ie');if(ie){var n=econNow();ie.textContent=S.status==='on'&&S.na.maf?'Not available':(n?n.toFixed(1):'--')}}

/* ---------- charts ---------- */
function chartsHTML(){return '<div class="grid g2">'+KEYS.map(function(k){var i=INFO[k];return '<section class="card click" data-act="detail" data-arg="'+k+'"><div class="ch">'+i.n+'<span class="r"><span id="c_'+k+'N">--</span><span id="c_'+k+'U"> '+i.u+'</span> &nbsp;<button class="ib" data-act="detail" data-arg="'+k+'">Details</button></span></div><div class="cb"><div id="c_'+k+'">'+chartSvg('')+'</div><div class="cap" id="c_'+k+'S">axis '+i.min+' … '+(k==='rpm'?rlMax():i.max)+' '+i.u+'</div></div></section>'}).join('')+'</div>'}
function statsOf(a){var v=a.filter(function(x){return x!=null&&!isNaN(x)});if(!v.length)return null;var s=0,mn=v[0],mx=v[0];v.forEach(function(x){s+=x;mn=Math.min(mn,x);mx=Math.max(mx,x)});return {min:mn,max:mx,avg:s/v.length,n:v.length}}
function chartsUpdate(){if(S.page!=='charts')return;KEYS.forEach(function(k){var i=INFO[k],a=S.hist[k],mx=k==='rpm'?rlMax():i.max,e=$('c_'+k),n=$('c_'+k+'N'),s=$('c_'+k+'S'),u=$('c_'+k+'U'),st=statsOf(a);if(S.status==='on'&&S.na[k]){if(e)e.innerHTML=chartSvg('');if(n){n.textContent='Not available';n.className='na'}if(u)u.textContent='';if(s)s.textContent='This vehicle does not report this reading.';return}if(n)n.className='';if(u)u.textContent=' '+i.u;
 if(e)e.innerHTML=chartSvg(spark(a,i.min,mx,false));if(n)n.textContent=shown(k);if(s)s.textContent='axis '+i.min+' … '+mx+' '+i.u+(st?' · min '+st.min.toFixed(i.d)+' · avg '+st.avg.toFixed(i.d)+' · max '+st.max.toFixed(i.d):'')})}

/* ---------- value detail page ---------- */
function detailSeries(key){var scope=S.dscope||(S.rec?'live':(S.sessions[0]?S.sessions[0].id:'live'));if(scope==='live')return {scope:'live',arr:S.hist[key]||[],events:S.rec?S.rec.events:[],name:'This drive',win:'last 60 s, live'};
 var s=S.sessions.filter(function(x){return x.id===scope})[0];if(!s)return {scope:'live',arr:[],events:[],name:'This drive',win:''};return {scope:scope,arr:s.samples.map(function(r){return r[KIDX[key]]}),events:s.events||[],name:istParts(s.start).short+' · '+istParts(s.start).time,win:fmtT(s.dur)+' long',dur:s.dur}}
function tipsFor(key,a){var st=statsOf(a),T=[];if(!st)return [{pri:'Info',dot:'n',title:'No data to analyse',tip:'Connect and start the engine, or pick a saved log.'}];
 if(key==='rpm'){var hi=S.profile.kind==='bike'?6000:3000,share=a.filter(function(v){return v>hi}).length/a.length;if(st.max>S.profile.redline*0.9)T.push({pri:'Alert',dot:'r',title:'Reached near redline',tip:'Peak '+Math.round(st.max)+' rpm. Shift up earlier and avoid holding the engine at its limit.'});if(share>0.08)T.push({pri:'Watch',dot:'a',title:'Revs often high',tip:Math.round(share*100)+'% of the time above '+hi+' rpm. Upshift sooner and use a higher gear at steady speed to save fuel.'})}
 if(key==='spd'&&a.filter(function(v){return v>100}).length/a.length>0.05)T.push({pri:'Watch',dot:'a',title:'Time above 100 km/h',tip:'Fuel use climbs quickly with speed. A steadier, slightly lower speed helps mileage.'});
 if(key==='clt'){if(st.max>105)T.push({pri:'Alert',dot:'r',title:'Engine ran hot',tip:'Peak '+Math.round(st.max)+' °C. If this repeats, check the coolant level, the fan and the thermostat.'});if(a.filter(function(v){return v<70}).length/a.length>0.3)T.push({pri:'Watch',dot:'a',title:'Slow to warm up',tip:'Much of this time is below 70 °C. Very short trips waste fuel and add wear.'})}
 if(key==='volt'){if(st.min<12.2&&S.engine)T.push({pri:'Alert',dot:'r',title:'Voltage dropped',tip:'Low point '+st.min.toFixed(1)+' V. Check the battery terminals, battery health and alternator.'});else if(st.avg<13&&S.engine)T.push({pri:'Watch',dot:'a',title:'Charging looks weak',tip:'Average '+st.avg.toFixed(1)+' V with the engine running. A healthy alternator gives about 13.5 to 14.8 V.'})}
 if((key==='load'||key==='thr')&&a.filter(function(v){return v>80}).length/a.length>0.1)T.push({pri:'Watch',dot:'a',title:'Often near full power',tip:'Lighter pedal use usually saves fuel.'});
 if(key==='fuel'&&st.min<15)T.push({pri:'Watch',dot:'a',title:'Low fuel',tip:'The tank went below 15 %. Running very low can stress the fuel pump.'});
 if(!T.length)T.push({pri:'Good',dot:'g',title:'Nothing unusual',tip:'No problems found for this value in the selected time.'});return T}
function detailHTML(){var k=S.dk,i=INFO[k],ds=detailSeries(k),st=statsOf(ds.arr),mx=k==='rpm'?rlMax():i.max,now=ds.scope==='live'?liveVal(k):(ds.arr.length?ds.arr[Math.min(S.dsc||0,ds.arr.length-1)]:null),naNow=ds.scope==='live'&&S.status==='on'&&S.na[k];
 var scopes=[];if(S.rec)scopes.push(['live','This drive']);S.sessions.slice(0,6).forEach(function(s){scopes.push([s.id,istParts(s.start).short+' · '+istParts(s.start).time])});
 var ev=ds.events.filter(function(e){return i.codes.indexOf(e.code)>=0});
 return '<div class="row" style="justify-content:space-between"><button class="btn ghost" data-act="dkback"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"></path></svg>Back</button><span class="mono sm">PID '+i.pid+'</span></div>'+
 '<section class="card dark"><div class="ch">'+i.n+'<span class="r">'+esc(ds.win)+'</span></div><div class="cb"><div class="mono" style="font-size:48px;font-weight:500;letter-spacing:-.03em;line-height:1"><i class="sd '+vstat(k,now,S.engine)+'" style="width:12px;height:12px;margin-right:12px" aria-hidden="true"></i><span id="dkNow">'+(naNow?'Not available':fv(k,now))+'</span><span style="font-size:16px;color:#b3b2ad">'+(naNow?'':' '+i.u)+'</span></div><div style="color:#b3b2ad">'+esc(i.about)+'</div><div class="mono sm" style="color:#b3b2ad">Typical: '+esc(i.r)+'</div></div></section>'+
 (naNow?'<div class="note2">This vehicle does not report this reading, so the live view has nothing to show. Saved logs from any drive where it was reported still open below.</div>':'')+'<div class="row">'+scopes.map(function(c){return '<button class="ib'+((S.dscope||(S.rec?'live':(S.sessions[0]?S.sessions[0].id:'live')))===c[0]?' on':'')+'" data-act="dscope" data-arg="'+c[0]+'">'+esc(c[1])+'</button>'}).join('')+'</div>'+
 '<div class="grid gs"><div class="tile"><span class="lbl">Lowest</span><span class="v">'+(st?st.min.toFixed(i.d):'--')+'<small>'+i.u+'</small></span></div><div class="tile"><span class="lbl">Average</span><span class="v">'+(st?st.avg.toFixed(i.d):'--')+'<small>'+i.u+'</small></span></div><div class="tile"><span class="lbl">Highest</span><span class="v">'+(st?st.max.toFixed(i.d):'--')+'<small>'+i.u+'</small></span></div><div class="tile"><span class="lbl">Samples</span><span class="v">'+(st?st.n:0)+'</span></div></div>'+
 '<section class="card"><div class="ch">Timeline<span class="r">axis '+i.min+' … '+mx+' '+i.u+'</span></div><div class="cb"><div id="dkChart">'+chartSvg(spark(ds.arr,i.min,mx,false))+'</div></div></section>'+
 '<div class="grid g2"><section class="card"><div class="ch">Problems linked to this value<span class="r">'+ev.length+'</span></div><div class="cb">'+(ev.length?ev.map(function(e){return '<div class="kv"><span>'+dot(e.sev==='error'?'r':'a')+esc(e.code+' · '+e.msg)+'</span><span>'+fmtT(e.t)+'</span></div>'}).join(''):'<span class="muted">No errors or warnings linked to this value here.</span>')+'</div></section>'+
 '<section class="card"><div class="ch">Reflections<span class="r">for this value</span></div><div class="cb">'+tipsFor(k,ds.arr).map(function(t){return '<div class="tile"><span class="row" style="justify-content:space-between"><b class="tt">'+t.title+'</b><span class="pri">'+dot(t.dot)+t.pri+'</span></span><span>'+esc(t.tip)+'</span></div>'}).join('')+'</div></section></div>'}
function detailUpdate(){if(!S.dk)return;var ds=detailSeries(S.dk);if(ds.scope!=='live')return;var i=INFO[S.dk],mx=S.dk==='rpm'?rlMax():i.max,e=$('dkChart'),n=$('dkNow');if(e)e.innerHTML=chartSvg(spark(ds.arr,i.min,mx,false));if(n)n.textContent=(S.status==='on'&&S.na[S.dk])?'Not available':fv(S.dk,liveVal(S.dk))}
function uiTick(){if(S.dk){detailUpdate();return}if(S.page==='dash')dashUpdate();else if(S.page==='live')liveUpdate();else if(S.page==='charts')chartsUpdate()}
function pageHTML(){if(S.dk)return detailHTML();return S.page==='dash'?dashHTML():S.page==='live'?liveHTML():S.page==='charts'?chartsHTML():S.page==='prob'?probHTML():S.page==='logs'?logsHTML():S.page==='refl'?reflHTML():connHTML()}

/* ---------- reflections: score, recurring habits and problems, mileage ---------- */
var RF_TXT={
 'd-smooth':{t:'Smoother acceleration and braking',w:3,why:'Hard acceleration and late braking waste fuel and wear brakes and tyres.',fix:'Press the accelerator gently, look further ahead, lift off early and let the vehicle roll to a stop.'},
 'd-revs':{t:'Keep revs lower',w:2,why:'High revs burn more fuel and wear the engine faster.',fix:'Upshift a little earlier and use a higher gear at steady speed.'},
 'd-overrev':{t:'Avoid pushing near redline',w:3,why:'Holding the engine near its limit stresses it.',fix:'Shift up before the limiter and avoid flooring it in low gears.'},
 'd-idle':{t:'Less idling',w:2,why:'Idling burns fuel while covering no distance.',fix:'Switch off at stops longer than about a minute.'},
 'd-speed':{t:'Ease off at high speed',w:2,why:'Fuel use climbs steeply above about 90 km/h.',fix:'Hold a steadier cruising speed, ideally 80 to 90 km/h on highways.'},
 'd-cold':{t:'Be gentle while the engine is cold',w:1,why:'Revving a cold engine adds wear and wastes fuel.',fix:'Keep revs low until the coolant warms up.'}};
var ADVICE={'LOW-V':'Check the battery terminals, battery health and alternator output. Low voltage can upset sensors and the engine computer.','FT-LEAN':'A lean fuel trim often means an air leak, a dirty air-flow sensor or weak fuel supply. Check the air filter and intake hoses.','P0300':'A misfire can damage the catalytic converter. Have the spark plugs and coils checked soon.','P0420':'Catalytic converter efficiency is low. Get the exhaust and oxygen sensors checked.','NO DATA':'The engine computer stopped answering. Reseat the adapter and check the OBD port for dirt.','LINK-LOST':'The adapter link dropped. Check the adapter is firmly seated and the phone or laptop stayed in range.','OVERHEAT':'Stop and let the engine cool. Check the coolant level, the fan and the thermostat.','INTERRUPTED':'The page closed during a drive. Keep it open while driving, and install it to your home screen.'};
function metricsOf(s){var m={harshAcc:0,harshBrk:0,idle:0,hiRpm:0,over:0,cold:0,off:0,n:s.samples.length},hi=s.kind==='bike'?6000:3000,so=s.kind==='bike'?4500:2500,pa=false,pb=false;
 for(var i=0;i<s.samples.length;i++){var r=s.samples[i],rpm=r[1],spd=r[2]||0,clt=r[3];if(rpm==null||rpm<=400){m.off++;continue}var a=i?spd-(s.samples[i-1][2]||0):0,A=a>5,B=a<-6;if(A&&!pa)m.harshAcc++;if(B&&!pb)m.harshBrk++;pa=A;pb=B;if(spd<2)m.idle++;if(rpm>hi)m.hiRpm++;if(spd>100)m.over++;if(clt!=null&&clt<60&&rpm>so)m.cold++}return m}
function scoreOf(m,dist){var act=Math.max(1,m.n-m.off),mv=Math.max(1,act-m.idle),p10=(m.harshAcc+m.harshBrk)/Math.max(dist,1)*10,sm=clamp(100-p10*6,0,100),rp=clamp(100-m.hiRpm/mv*150,0,100),sd=clamp(100-m.over/act*120,0,100),id=clamp(100-m.idle/act*120,0,100),ec=clamp(100-m.cold/act*400,0,100);return {sm:sm,rp:rp,sd:sd,id:id,ec:ec,all:sm*0.3+rp*0.25+sd*0.15+id*0.15+ec*0.15,p10:p10,act:act}}
function driverHits(s,m,sc){var codes={};(s.events||[]).forEach(function(e){codes[e.code]=1});return {'d-smooth':sc.p10>4,'d-revs':m.hiRpm/Math.max(1,sc.act-m.idle)>0.08,'d-overrev':!!codes['OVER-REV'],'d-idle':m.idle/sc.act>0.1,'d-speed':m.over/sc.act>0.05,'d-cold':m.cold/sc.act>0.01}}
function rfPeriod(){var d=S.period||'all';if(d==='all')return 0;return Date.now()-(d==='7'?7:30)*86400000}
function loadRf(){if(S.rf)return S.rf;try{S.rf=JSON.parse(localStorage.getItem('pushpak_reflect_v1')||'{}')}catch(e){S.rf={}}return S.rf}
function setRf(id,st){var rf=loadRf();if(rf[id]&&rf[id].s===st)delete rf[id];else rf[id]={s:st,at:Date.now()};try{localStorage.setItem('pushpak_reflect_v1',JSON.stringify(rf))}catch(e){}render()}
function rfAnalyse(){var rf=loadRf(),since=rfPeriod(),logs=S.sessions.filter(function(s){return !s.demo&&s.samples&&s.samples.length>5&&s.start>=since}).sort(function(a,b){return a.start-b.start}),M=logs.length;
 var ms=logs.map(function(s){var m=metricsOf(s),sc=scoreOf(m,s.dist);return {s:s,m:m,sc:sc,dh:driverHits(s,m,sc)}});
 var items={};Object.keys(RF_TXT).forEach(function(id){items[id]={id:id,side:'Driver',title:RF_TXT[id].t,why:RF_TXT[id].why,fix:RF_TXT[id].fix,w:RF_TXT[id].w,hits:ms.map(function(x){return !!x.dh[id]})}});
 logs.forEach(function(s,ix){(s.events||[]).forEach(function(e){if(e.code==='OVER-REV'||e.code==='INTERRUPTED')return;var id='v-'+e.code;if(!items[id])items[id]={id:id,side:'Vehicle',title:e.code+' · '+e.msg,why:'Reported by the vehicle or the adapter.',fix:ADVICE[e.code]||'Have this checked by a workshop.',w:e.sev==='error'?4:2,hits:logs.map(function(){return false})};items[id].hits[ix]=true})});
 var out=Object.keys(items).map(function(id){var it=items[id],h=it.hits,n=h.filter(Boolean).length,fb=rf[id],last=M?h[M-1]:false,half=Math.floor(M/2),fr=function(a){return a.length?a.filter(Boolean).length/a.length:0},trend='Steady';if(M>=4){var d=fr(h.slice(half))-fr(h.slice(0,half));trend=d>0.15?'Worsening':d<-0.15?'Improving':'Steady'}
  var sN=0,sM=0;if(fb)logs.forEach(function(s,ix){if(s.start>fb.at){sM++;if(h[ix])sN++}});
  var status;if(fb&&fb.s==='dismissed')status='Hidden';else if(fb&&fb.s==='fixed')status=sN>0?'Came back':'Fixed';else if(fb&&fb.s==='focus')status=sM>=3&&sN===0?'Looks fixed':'Working on it';else if(n===0)status='Clear';else if(M>=4&&n>=2&&h.slice(-3).filter(Boolean).length===0)status='Looks fixed';else if(n===1&&last&&M>1)status='New';else if(n>=2)status='Recurring';else status='Seen once';
  var open=['Recurring','New','Seen once','Came back','Working on it'].indexOf(status)>=0&&(n>0||status==='Working on it');
  var score=it.w*(M?n/M:0)*(trend==='Worsening'?1.5:1)+(last?it.w*0.4:0)+(status==='Came back'?it.w:0)+(status==='Working on it'?50:0);
  var dt=(status==='Came back'||trend==='Worsening')?'r':(status==='Recurring'||status==='New'||status==='Working on it')?(it.side==='Vehicle'?'r':'a'):status==='Seen once'?'n':'g';
  return Object.assign({},it,{n:n,M:M,trend:trend,status:status,open:open,score:score,dot:dt,fb:fb,sinceN:sN,sinceM:sM,strip:h.slice(-10)})});
 return {logs:logs,ms:ms,items:out,M:M}}
function rfCard(f){var cnt=!f.M?'':f.n===0?'Not seen in '+f.M+' log'+(f.M>1?'s':''):(f.n===1?'Seen in 1 of '+f.M+' logs':'Repeated in '+f.n+' of '+f.M+' logs')+' ('+Math.round(f.n/f.M*100)+'%)';
 var since=f.fb&&f.fb.s==='focus'?(f.sinceM?'Since you started: '+f.sinceN+' of '+f.sinceM+' new logs. ':'Waiting for your next drives. '):f.fb&&f.fb.s==='fixed'?(f.sinceM?'Since marked fixed: back in '+f.sinceN+' of '+f.sinceM+' new logs. ':'Marked fixed. Watching your next drives. '):'';
 return '<div class="tile"><span class="row" style="justify-content:space-between"><span class="pri">'+(f.side==='Driver'?'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 10.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6ZM3.1 12h7.1M13.8 12h7.1M12 13.8V21"></path></svg>':'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15l2-6h14l2 6M3 15v4h3v-2h12v2h3v-4M3 15h18M7 15h.5M16.5 15h.5"></path></svg>')+dot(f.dot)+f.side+'</span><span class="mono sm">'+f.status+'</span></span><b class="tt">'+esc(f.title)+'</b><span class="mono" style="font-size:13px;font-weight:500">'+cnt+'</span><span class="row" style="gap:5px" aria-label="Last logs, oldest to newest">'+f.strip.map(function(h){return '<i class="sd '+(h?(f.side==='Vehicle'?'r':'a'):'g')+'" style="margin:0" aria-hidden="true"></i>'}).join('')+'<span class="cap" style="margin-left:4px">oldest to newest</span></span><span>'+esc(f.why)+'</span><span><b>Fix:</b> '+esc(f.fix)+'</span>'+(since||f.M>=4?'<span class="mono sm">'+since+(f.M>=4?'Trend: '+f.trend.toLowerCase():'')+'</span>':'')+
 '<span class="row"><button class="ib'+(f.fb&&f.fb.s==='focus'?' on':'')+'" data-act="rfwork" data-arg="'+f.id+'">Working on it</button><button class="ib'+(f.fb&&f.fb.s==='fixed'?' on':'')+'" data-act="rffixed" data-arg="'+f.id+'">Fixed</button><button class="ib" data-act="rfhide" data-arg="'+f.id+'">Not relevant</button></span></div>'}
function reflHTML(){var A=rfAnalyse(),M=A.M,demoN=S.sessions.filter(function(s){return s.demo}).length;
 var per=[['all','All time'],['30','Last 30 days'],['7','Last 7 days']].map(function(p){return '<button class="ib'+((S.period||'all')===p[0]?' on':'')+'" data-act="period" data-arg="'+p[0]+'">'+p[1]+'</button>'}).join('');
 if(M<1)return '<div class="row">'+per+'</div><div class="note2">Reflections learn from your own drives. Record a drive with your adapter, and patterns, a driving score and mileage will appear here.'+(demoN?' Demo drives are left out on purpose.':'')+'</div>';
 var open=A.items.filter(function(x){return x.open}).sort(function(a,b){return b.score-a.score}),focus=open.slice(0,3);
 ['Vehicle','Driver'].forEach(function(sd){if(focus.length===3&&!focus.some(function(x){return x.side===sd})){var alt=open.filter(function(x){return x.side===sd})[0];if(alt){var drop=focus.slice().reverse().filter(function(x){return x.side!==sd&&focus.filter(function(q){return q.side===x.side}).length>1})[0];if(drop)focus=focus.filter(function(x){return x!==drop}).concat([alt])}}});
 var inF={};focus.forEach(function(f){inF[f.id]=1});
 var more=function(sd){return open.filter(function(x){return x.side===sd&&!inF[x.id]})};
 var good=A.items.filter(function(x){return ['Clear','Looks fixed','Fixed'].indexOf(x.status)>=0}),hid=A.items.filter(function(x){return x.status==='Hidden'}),cnt=function(l){return A.items.filter(function(x){return l.indexOf(x.status)>=0}).length};
 var avg=function(f){return A.ms.reduce(function(a,x){return a+x.sc[f]},0)/A.ms.length},all=Math.round(avg('all'));
 var dist=A.logs.reduce(function(a,s){return a+s.dist},0),fuel=A.logs.reduce(function(a,s){return a+(s.econ?s.econ*s.dist/100:0)},0),dm=A.logs.filter(function(s){return s.econ}).reduce(function(a,s){return a+s.dist},0),econ=dm>0&&fuel>0?fuel/dm*100:null;
 var fp=parseFloat(S.fuelPrice);
 var rows=function(arr){return arr.length?arr.map(function(f){return '<div class="kv" style="align-items:center"><span>'+dot(f.dot)+'<b>'+esc(f.title)+'</b><div class="mono sm" style="text-align:left">'+f.n+' of '+f.M+' logs · '+f.status+'</div></span><span><button class="ib" data-act="rfwork" data-arg="'+f.id+'">Work on</button></span></div>'}).join(''):'<span class="muted">Nothing more to flag.</span>'};
 var sub=function(l,v){return '<div class="tile"><span class="lbl">'+dot(v>=80?'g':v>=60?'a':'r')+l+'</span><span class="v">'+Math.round(v)+'</span><div class="bar"><i style="width:'+Math.round(v)+'%"></i></div></div>'};
 var mx=Math.max.apply(null,A.logs.map(function(s){return s.econ?100/s.econ:0}).concat([1]));
 return '<div class="row">'+per+'</div>'+
 '<section class="card"><div class="ch">Focus for your next drives<span class="r">'+M+' log'+(M>1?'s':'')+' analysed · '+open.length+' open · '+cnt(['Fixed','Looks fixed'])+' fixed</span></div><div class="cb"><span class="muted">'+(M<2?'Patterns need at least two logs. Each drive adds to the picture.':'These are the issues that repeat most or matter most. Pick one or two, work on them, and mark them. Pushpak checks every new log and tells you when one is fixed or comes back.')+'</span><div class="grid g3">'+(focus.length?focus.map(rfCard).join(''):'<div class="note2">Nothing is repeating in these logs. Keep logging to keep checking.</div>')+'</div></div></section>'+
 '<div class="grid gt"><div class="tile"><span class="lbl">Working on</span><span class="v">'+cnt(['Working on it'])+'</span></div><div class="tile"><span class="lbl">Recurring</span><span class="v">'+cnt(['Recurring','Came back'])+'</span></div><div class="tile"><span class="lbl">New</span><span class="v">'+cnt(['New','Seen once'])+'</span></div><div class="tile"><span class="lbl">Fixed</span><span class="v">'+cnt(['Fixed','Looks fixed'])+'</span></div></div>'+
 '<div class="grid g2"><section class="card"><div class="ch">For the driver<span class="r">habits to improve</span></div><div class="cb">'+rows(more('Driver'))+'</div></section><section class="card"><div class="ch">For the vehicle<span class="r">things to check</span></div><div class="cb">'+rows(more('Vehicle'))+'</div></section></div>'+
 '<div class="grid g2"><section class="card"><div class="ch">Doing well<span class="r">not seen, or fixed</span></div><div class="cb">'+(good.length?good.map(function(f){return '<div class="kv"><span>'+dot('g')+esc(f.title)+'</span><span>'+f.status+'</span></div>'}).join(''):'<span class="muted">Nothing cleared yet.</span>')+'</div></section><section class="card"><div class="ch">Hidden<span class="r">marked not relevant</span></div><div class="cb">'+(hid.length?hid.map(function(f){return '<div class="kv" style="align-items:center"><span>'+esc(f.title)+'</span><span><button class="ib" data-act="rfhide" data-arg="'+f.id+'">Restore</button></span></div>'}).join(''):'<span class="muted">Nothing hidden.</span>')+'</div></section></div>'+
 '<div class="grid g3"><section class="card dark"><div class="ch">Driving score<span class="r">'+M+' log'+(M>1?'s':'')+' · '+dist.toFixed(1)+' km</span></div><div class="cb"><div class="mono" style="font-size:64px;font-weight:500;letter-spacing:-.04em;line-height:1">'+all+'<span style="font-size:20px;color:#b3b2ad"> / 100</span></div><div>'+dot(all>=80?'g':all>=60?'a':'r')+(all>=80?'Smooth and efficient. Keep it up.':all>=60?'Good, with some room to improve.':'Several habits are costing fuel. See the focus list.')+'</div></div></section><section class="card" style="grid-column:span 2;min-width:0"><div class="ch">Breakdown<span class="r">higher is better</span></div><div class="cb"><div class="grid gs">'+sub('Smoothness',avg('sm'))+sub('Revs',avg('rp'))+sub('Speed',avg('sd'))+sub('Idling',avg('id'))+sub('Engine care',avg('ec'))+'</div></div></section></div>'+
 '<section class="card"><div class="ch">Mileage<span class="r">from air flow and distance, petrol estimate</span></div><div class="cb"><div class="grid gs"><div class="tile"><span class="lbl">Mileage</span><span class="v">'+(econ?(100/econ).toFixed(1):'--')+'<small>km/L</small></span></div><div class="tile"><span class="lbl">Economy</span><span class="v">'+(econ?econ.toFixed(1):'--')+'<small>L/100 km</small></span></div><div class="tile"><span class="lbl">Fuel used</span><span class="v">'+(fuel?fuel.toFixed(1):'--')+'<small>L</small></span></div><div class="tile"><span class="lbl">Running cost</span><span class="v">'+(fuel&&fp>0?'₹'+(fuel*fp).toFixed(0):'--')+'</span></div><div class="tile"><span class="lbl">Cost per km</span><span class="v">'+(fuel&&fp>0&&dm>0?'₹'+(fuel*fp/dm).toFixed(1):'--')+'</span></div></div><div><label class="lbl" for="fp">Fuel price, ₹ per litre (optional)</label><div style="height:6px"></div><input id="fp" class="sel" type="number" inputmode="decimal" min="0" step="0.01" style="max-width:220px" data-field="fuelPrice" value="'+esc(S.fuelPrice||'')+'"></div>'+
 '<div class="lbl">Mileage by log, km/L</div><div class="hist">'+A.logs.map(function(s){var k=s.econ?100/s.econ:0;return '<div><b class="mono" style="font-size:11px">'+(k?k.toFixed(1):'--')+'</b><i style="height:'+Math.round(k/mx*100)+'%"></i>'+istParts(s.start).short+'</div>'}).join('')+'</div></div></section>'}

/* ---------- start ---------- */
S.hist=emptyHist();
try{S.fuelPrice=localStorage.getItem('pushpak_fuelprice_v1')||''}catch(e){}
(async function(){
 try{await DB.open();var l=await DB.all('ledger');S.ledger=l;S.sessions=(await DB.all('sessions')).sort(function(a,b){return b.start-a.start});await recover()}catch(e){S.saveOk=false}
 S.ledger.sort(function(a,b){return a.at-b.at});render();renderBar()})();
if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){navigator.serviceWorker.register('./sw.js').catch(function(){})}
window.__pk={S:S,act:act,render:render,sample:sample,connect:connect,addEvent:addEvent,decodeDtcs:decodeDtcs,dataFor:dataFor};
})();

