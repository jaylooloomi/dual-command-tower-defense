import {Room} from './room.ts'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
// Rule-only simulation: plays many build/release strategies on both maps and checks that the rules stay winnable.
// Usage: npm run balance   (OUTPUT_DIR overrides test-results/)
const out=process.env.OUTPUT_DIR||'test-results'
const towerName={gun:'單體',blast:'範圍',slow:'減速'}
const routeName={auto:'系統自動',lower:'只走下路',alternate:'上下路輪流'}
const mapName={false:'極地中繼站',true:'暮光裂谷'}
mkdirSync(out,{recursive:true})
function play(ridge,types,route,slots=[0,1,2]){
 const room=new Room(),s=room.s
 function send(type,args={}){
  assert(room.command('human',{type,...args,roomId:s.roomId,commandId:crypto.randomUUID(),basedOnSeq:s.seq,expiresAtTick:s.tick+100}).ok)
 }
 send('start',{ridge})
 const waves=[]
 let gate=-1,used=0,prev=20,batch=0,skill=0,boss=false
 function save(wave){waves.push({wave,leaks:prev-s.hp,money:s.money,skills:used});used=0;prev=s.hp}
 while(s.phase==='playing'&&s.tick<15000){
  const wave=s.wave,i=s.towers.length
  if(i<types.length&&s.money>=({gun:60,blast:90,slow:70})[types[i]])send('build',{slot:slots[i],tower:types[i]})
  else if(i===types.length){
   const t=s.towers.find(t=>t.level===1)??s.towers.find(t=>t.level===2)
   if(t&&s.money>=60*t.level)send('upgrade',{slot:t.slot})
  }
  if(s.plan&&gate!==s.deadlineTick&&route!=='auto'){
   gate=s.deadlineTick
   send('say',{text:route==='alternate'&&batch++%2?'走上路':'走下路'})
  }
  room.tick()
  if(s.skillReady>skill){used++;skill=s.skillReady}
  if(s.enemies.some(e=>e.boss))boss=true
  if(wave!==s.wave||s.phase!=='playing')save(wave)
 }
 return {ridge,types,slots,route,phase:s.phase,hp:s.hp,kills:s.kills,boss,waves}
}
const runs=[]
for(const ridge of [false,true])for(const types of [['gun'],['gun','blast','slow'],['blast','gun','slow'],['gun','slow','blast'],['slow','blast','gun'],['gun','blast','gun']])for(const route of ['auto','lower','alternate'])runs.push(play(ridge,types,route))
for(const ridge of [false,true]){
 runs.push(play(ridge,['gun','gun','blast','blast'],'alternate',[0,6,2,4]))
 for(const slots of [[0,1,2,3,6,7],[0,2,6,7,3,1]]){
  runs.push(play(ridge,['slow','blast','gun','blast','gun','slow'],'alternate',slots))
 }
}
writeFileSync(out+'/balance.json',JSON.stringify(runs,null,2))
const won=r=>r.phase==='won'&&r.boss
console.log('模擬 '+runs.length+' 場（規則模式，不改任何數值）\n')
console.table(runs.map(r=>({
 地圖:mapName[r.ridge],
 打法:r.types.map(t=>towerName[t]).join('+'),
 格位:r.slots.join(','),
 放行:routeName[r.route],
 結果:won(r)?'贏':'輸',
 剩核心:r.hp,
 擊殺:r.kills
})))
for(const ridge of [false,true]){
 const wins=runs.filter(r=>r.ridge===ridge&&won(r))
 const combos=new Set(wins.map(r=>r.types.join()))
 console.log(mapName[ridge]+'：贏 '+wins.length+' 場，'+combos.size+' 種塔組合能贏，'+(wins.some(r=>r.route==='alternate')?'上下路輪流能贏':'上下路輪流不能贏'))
 assert(wins.some(r=>r.route==='alternate'),mapName[ridge]+'：沒有任何「上下路輪流」的打法能贏')
 assert(combos.size>=2,mapName[ridge]+'：只有一種塔組合能贏')
}
