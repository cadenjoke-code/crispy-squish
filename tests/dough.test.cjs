// Run with node --test. Use the production recipe geometry, with no GPU or DOM.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {runInNewContext} = require('node:vm')
const Dough = require('../dough.js')
const html = readFileSync(join(__dirname,'..','index.html'),'utf8')
const section = (from,to) => {
  const start = html.indexOf(from,html.indexOf('window.createFeedback='))
  const end = html.indexOf(to,start)
  assert.ok(start > 0 && end > start, 'Expected recipe code between ' + from + ' and ' + to)
  return html.slice(start,end)
}
const {Os,pc,Ng,Th,_e} = runInNewContext(
  section('var Os=','var Fg=') + section('function Th(','var fc=') + ';({Os,pc,Ng,Th,_e})'
)
const shells = Os.map(it => Ng(it.id === 'bun').map(({center},i) => {
  const [x,y,z] = Th(it,...center)
  return {x,y,z,ox:x,oy:y,oz:z,id:_e(i+32)}
}))

function setup(index=0, fps=60) {
  const tiles = Array.from(shells[index], tile => ({...tile}))
  const body = Dough.create(Os[index], pc, tiles)
  const hands = [], events = []
  function press(x=0,y=0,force=.5) {
    const h = Dough.press(body,x,y,force)
    hands.push(h)
    return h
  }
  function run(duration, move) {
    const frames = Math.max(1,Math.round(duration*fps))
    for (let i=1; i<=frames; i++) {
      move?.(i/frames)
      Dough.advance(body,hands,duration/frames,name => {
        if (name !== 'knead') events.push(name)
      })
    }
  }
  function slide(hand,x,y,duration) {
    const a = hand.x, b = hand.y
    run(duration, t => { hand.x = a+(x-a)*t; hand.y = b+(y-b)*t })
  }
  function tear(x=1,y=0) {
    const h = press()
    run(.90)
    slide(h,1.88*x,1.88*y,.58)
    run(.52)
    assert.equal(body.tears,1)
    assert.equal(body.parts.length,2)
    return h
  }
  return {body,hands,press,run,slide,tear,events}
}

test('A tap, quick swipe, or lifting a finger cannot break a fresh crust', () => {
  for (const [i,it] of Os.entries()) {
    const {body,press,run,slide,events} = setup(i)
    const tap = press(0,0,1)
    run(.1)
    assert.ok(body.tiles.some(t => t.press > .12), it.name)
    Dough.release(tap)
    run(.95)
    assert.ok(body.tiles.every(t => t.press < .01))
    const swipe = press(-1,0,1)
    slide(swipe,1.82,0,.19)
    Dough.release(swipe)
    run(.8)
    assert.deepEqual(events, [], it.name)
    assert.equal(body.brokenCount + body.tears + body.travel, 0)
  }
})

test('The same plate remembers cracks, stays intact on release, then yields locally', () => {
  for (const [i,it] of Os.entries()) {
    const {body,press,run,events} = setup(i)
    const h = press()
    run(.46)
    assert.ok(body.load > .3 && body.load < 1, it.name)
    assert.equal(events[0],'crackle')
    const damage = body.tiles.map(t => t.damage)
    Dough.release(h)
    run(1)
    assert.deepEqual(body.tiles.map(t => t.damage),damage)
    assert.equal(body.brokenCount,0)
    press()
    run(.48)
    assert.equal(body.brokenCount,1,it.name)
    run(.9)
    assert.ok(body.brokenCount > 1 && body.brokenCount < body.tiles.length*.34)
    assert.equal(body.travel,0)
    assert.ok(body.tiles.every(t => t.wear === 0))
  }
})

test('Break timing depends on hold duration and pressure, not pointer count or frame rate', () => {
  const timeToBreak = (fps, force) => {
    const {body,press,run} = setup(0,fps)
    press(0,0,force)
    for (let frame=1; frame<=fps*2; frame++) {
      run(1/fps)
      if (body.brokenCount) return frame/fps
    }
    assert.fail('crust did not yield')
  }
  const times = [12,30,60,90,120,144].map(fps => timeToBreak(fps,.5))
  assert.ok(Math.max(...times)-Math.min(...times)<.10)
  assert.ok(times.every(t => t>=.6 && t<.9))
  assert.ok(timeToBreak(120,1)<timeToBreak(120,.15))
})

test('A fast move encounters resistance and a pressed ridge relaxes over time', () => {
  const {body,press,run} = setup()
  const hand = press()
  run(.86)
  hand.x = .82
  run(1/60)
  assert.ok(hand.tipX > .04 && hand.tipX < .25)
  run(.36)
  assert.ok(hand.tipX > .76)
  const p = Dough.nearest(body, hand.tipX, hand.tipY)[0]
  assert.ok(p.sink>.25)
  Dough.release(hand)
  run(.1)
  const early = p.sink
  run(.95)
  assert.ok(early > p.sink && p.sink > 0)
})

test('Contact stays reversible. A partial squeeze cannot finish itself on release', () => {
  const {body,run,tear,slide} = setup()
  const hand = tear()
  slide(hand,.4,0,.46)
  run(.15)
  assert.ok(body.cut.bond > .05 && body.cut.bond < .75)
  Dough.release(hand)
  const partial = body.cut.bond
  run(2)
  assert.equal(body.joins,0)
  assert.equal(body.cut.bond,partial)
  assert.equal(body.parts.length,2)
})

test('A sustained press on the seam works without extra motion, across all six shapes', () => {
  for (let i=0; i<Os.length; i++) {
    const {body,press,run,tear,slide} = setup(i)
    const h = tear(-Math.SQRT1_2,-Math.SQRT1_2)
    slide(h,-.155,-.155,.53)
    run(.2)
    assert.ok(body.cut && body.cut.bond > 0)
    run(1.6)
    assert.equal(body.joins,1,Os[i].name)
    assert.equal(body.parts.length,1)
    assert.ok(body.nodes.every(p => p.group === 0))
    Dough.release(h)
    run(.5)
    const again = press()
    slide(again,1.9,0,.7)
    run(.32)
    assert.equal(body.tears,2)
  }
})

test('Two-finger pulling and pinching change topology once per deliberate action', () => {
  const {body,press,run,events} = setup()
  const left = press(-.57,0), right = press(.57,0)
  run(1.2)
  run(.62, f => {left.x = -.57-f*1.05; right.x = -left.x})
  run(.36)
  assert.equal(body.tears,1)
  run(.52,f => {left.x = -1.62+f*1.34; right.x = -left.x})
  assert.equal(body.joins,0)
  run(1.8)
  assert.equal(body.joins,1)
  assert.deepEqual(events.filter(n => n==='tear' || n==='join'),['tear','join'])
})

test('Circular kneading keeps a dense centre, wears in the chips and preserves all particles', () => {
  const {body,press,run,tear,slide} = setup()
  const h = tear()
  slide(h,.3,0,.5)
  run(1.6)
  Dough.release(h)
  run(.9)
  const n = body.nodes.length
  const knead = press()
  run(.2)
  for (let pass=0;pass<6;pass++) {
    run(1.43,t=>{
      knead.x = 1.14*Math.sin(t*Math.PI*2)
      knead.y = 1.14*Math.cos(t*Math.PI*2)
    })
    if (pass===0) assert.ok(body.tiles.some(t => t.wear<1))
  }
  Dough.release(knead)
  run(1.5)
  assert.equal(body.brokenCount,body.tiles.length)
  assert.ok(body.tiles.every(t=>t.wear===1))
  assert.equal(body.nodes.length,n)
  assert.equal(body.parts.length,1)
  const c = Dough.center(body.nodes)
  // The same surface-density threshold as the renderer, sampled in the core.
  for (let i=-5; i<=5; i++) for (let j=-5; j<=5; j++) {
    const density = body.nodes.reduce((total,p) => {
      const x = (p.x-c.x)*10.8-i, y = (p.y-c.y)*10.8-j
      return total + Math.max(0,1-(x*x+y*y)/36)**3
    },0)
    assert.ok(density > .76)
  }
})
