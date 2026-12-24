import {test} from 'node:test'
import assert from 'node:assert/strict'
import {claimSeat,resumeSeat,takeSeat} from './session.ts'

test('a missing key starts a new room whatever generation is sent', ()=>{
 assert.equal(claimSeat(undefined,undefined),'new')
 assert.equal(claimSeat(undefined,0),'new')
 assert.equal(claimSeat(undefined,7),'new')
})

test('a frame without a generation is a takeover (new tab or reload)', ()=>{
 assert.equal(claimSeat({generation:0},undefined),'takeover')
 assert.equal(claimSeat({generation:3},null),'takeover')
 assert.equal(claimSeat({generation:3},'3'),'takeover')
})

test('the current generation resumes the seat, and a stale one is displaced', ()=>{
 assert.equal(claimSeat({generation:2},2),'resume')
 assert.equal(claimSeat({generation:2},1),'displaced')
 assert.equal(claimSeat({generation:2},3),'displaced')
})

test('a takeover moves the seat, starts a new generation and drops the old holder queue', ()=>{
 const oldWs={name:'A'} as any,newWs={name:'B'} as any
 const session={generation:0,queue:[{type:'say',text:'A-queued'},{type:'start'}] as unknown[],ws:oldWs}
 const previous=takeSeat(session,newWs)
 assert.equal(previous,oldWs,'the previous socket is returned so the caller can close it')
 assert.equal(session.ws,newWs)
 assert.equal(session.generation,1)
 assert.deepEqual(session.queue,[],'queued commands from the previous holder must not run')
})

test('a resume keeps the generation and the queue, and only replaces the dead socket', ()=>{
 const deadWs={name:'A'} as any,newWs={name:'A2'} as any
 const queue=[{type:'say'}] as unknown[]
 const session={generation:2,queue,ws:deadWs}
 assert.equal(resumeSeat(session,newWs),deadWs)
 assert.equal(session.ws,newWs)
 assert.equal(session.generation,2)
 assert.equal(session.queue,queue)
 assert.equal(session.queue.length,1)
})
