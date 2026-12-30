// Coordinates are in the toy's 5.5-unit view. All time constants are in seconds.
// This runs independently of WebGL and the number of pointermove events.
const Dough = (() => {
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max))
  const unit = x => clamp(x, 0, 1)
  function smooth(x) {
    x = unit(x)
    return x * x * (3 - 2 * x)
  }
  const damp = (x, target, dt, time) => x + (target - x) * (1 - Math.exp(-dt / time))
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  function center(nodes) {
    let x = 0, y = 0
    for (const p of nodes) { x += p.x; y += p.y }
    return { x: x / nodes.length, y: y / nodes.length }
  }
  function nearest({nodes}, x, y) {
    let best, min = Infinity
    for (const p of nodes) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < min) { best = p; min = d }
    }
    return [best, Math.sqrt(min)]
  }
  function confine(p) {
    p.x = clamp(p.x, -1.755, 1.755)
    p.y = clamp(p.y, -1.78, 1.78)
  }
  function create(flavor, project, tiles) {
    const nodes = []
    // Staggered lattice and original recipe coordinates for the marbled filling.
    for (let row = -6; row <= 6; row++) {
      for (let col = -6; col <= 6; col++) {
        const u = .155 * (col + .5 * (row % 2)), v = .14 * row
        const r = Math.hypot(u, v)
        if (r > .818) continue
        const [x, y] = project(flavor, flavor.id === 'berry' ? u * .875 : u, v)
        nodes.push({x, y, u, v, id: nodes.length, depth: Math.sqrt(1 - r * r),
          heat: 0, group: 0, dx: 0, dy: 0, sink: 0, imprint: 0, fold: 0, tint: 0})
      }
    }
    const body = {
      tiles, nodes, bonds: [], parts: [nodes], serial: 0, cut: null, joining: 0,
      tears: 0, joins: 0, brokenCount: 0, travel: 0, travelSinceBond: 0,
      settle: 0, chipCooldown: 0, crackCooldown: 0, load: 0,
    }
    for (const tile of tiles) {
      const [p] = nearest(body, tile.x, tile.y)
      tile.anchor = {p, x: p.x, y: p.y}
      tile.damage = tile.press = tile.tiltX = tile.tiltY = 0
      tile.state = tile.age = tile.wear = 0
    }
    rebuildBonds(body)
    return body
  }

  // Reconnect neighbours as the paste is folded, never across an open cut.
  function rebuildBonds(body) {
    body.bonds.length = 0
    function root(n) {
      while (n.parent !== n) n = n.parent
      return n
    }
    function link(a, b) {
      body.bonds.push({a, b})
      root(a).parent = root(b)
    }
    for (const part of body.parts) {
      for (const p of part) p.parent = p
      for (let i = 0; i < part.length; i++) {
        const a = part[i]
        for (let j = 0; j < i; j++) {
          const b = part[j]
          if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 < .339 ** 2) link(a, b)
        }
      }
      // Bridge isolated islands within this piece only.
      while (part.some(p => root(p) !== root(part[0]))) {
        let min = Infinity, left, right
        for (let i = 0; i < part.length; i++) {
          const a = part[i]
          for (let j = 0; j < i; j++) {
            const b = part[j]
            if (root(a) === root(b)) continue
            const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2
            if (d < min) { min = d; left = a; right = b }
          }
        }
        link(left, right)
      }
      for (const p of part) p.parent = null
    }
    body.travelSinceBond = 0
  }

  function press(body, x, y, force = .5) {
    const hand = {x, y, startX: x, startY: y, tipX: x, tipY: y, dx: 0, dy: 0,
      power: .15, force, age: 0, down: true, speed: 0, grip: null, inward: 0, path: 0}
    acquire(body, hand)
    return hand
  }
  function release(hand) {
    hand.down = false
    hand.grip = null
    hand.origins = null
  }
  function acquire(body, hand) {
    const x = hand.tipX, y = hand.tipY
    const [p, d] = nearest(body, x, y)
    if (d > (body.cut ? .66 : .49)) return
    // Until a local chip yields, the finger can dent the shell but cannot
    // pull the whole filling straight through it.
    if (!body.cut && body.brokenCount < body.tiles.length * .6) {
      const exposed = body.tiles.some(t => t.state &&
        (t.anchor.p.x - x) ** 2 + (t.anchor.p.y - y) ** 2 < .78 ** 2)
      if (!exposed) return
    }
    hand.grip = p
    hand.piece = p.group
    hand.fromX = x
    hand.fromY = y
    hand.origin = center(body.nodes)
    hand.path = hand.inward = 0
    hand.lock = false
    hand.origins = body.nodes.map(n => ({x: n.x, y: n.y,
      tack: unit(1 - ((n.x - x) ** 2 + (n.y - y) ** 2) / .56 ** 2) ** 2}))
  }

  // The wrapper follows the finger. The material underneath catches up more
  // slowly, with a bounded shear rate even when a device delivers one big move.
  function track(hand, dt) {
    hand.age += dt
    const pressure = hand.down ? clamp(.80 + .34 * (hand.force - .5) +
      .20 * (1 - Math.exp(-hand.age * 3.6)), .59, 1) : 0
    hand.power = damp(hand.power, pressure, dt, hand.down ? .095 : .145)
    if (!hand.down) return
    const dx = hand.x - hand.tipX, dy = hand.y - hand.tipY
    const rate = Math.min(1 - Math.exp(-dt / (hand.grip ? .077 : .047)),
      7.8 * dt / Math.max(1e-6, Math.hypot(dx, dy)))
    hand.stepX = dx * rate
    hand.stepY = dy * rate
    hand.tipX += hand.stepX
    hand.tipY += hand.stepY
    hand.dx = clamp(hand.x - hand.startX, -.8, .8) * .43 + dx * .9
    hand.dy = clamp(hand.y - hand.startY, -.8, .8) * .43 + dy * .9
    hand.speed = damp(hand.speed, unit(Math.hypot(dx, dy) * rate / (dt * 4)), dt, .057)
  }

  // Each plate remembers cracks separately. Brief contacts flex the surface
  // without damaging it. Movement strains the remaining crust only while held.
  function loadCrust(body, hands, travel, dt, emit) {
    body.chipCooldown = Math.max(0, body.chipCooldown - dt)
    body.crackCooldown = Math.max(0, body.crackCooldown - dt)
    body.load = 0
    let next, best = -1
    for (const tile of body.tiles) {
      if (tile.state) continue
      const a = tile.anchor
      const ax = a.p.x - a.x, ay = a.p.y - a.y
      tile.x = tile.ox + ax * .84
      tile.y = tile.oy + ay * .84
      let load = 0, work = 0, tiltX = 0, tiltY = 0
      for (const h of hands) {
        const x = h.tipX - tile.x, y = h.tipY - tile.y, d2 = x*x + y*y
        if (d2 > 1.44) continue
        const w = h.power * Math.exp(-2.05*d2) * (1 - smooth((d2 - .84) / .6))
        load += w
        tiltX -= y * w
        tiltY += x * w
        work += w * smooth((h.age - .065) / .115) * (1 + .66 * h.speed)
      }
      tile.press = damp(tile.press, unit(load), dt, load > tile.press ? .06 : .16)
      tile.tiltX = damp(tile.tiltX, tiltX, dt, .095)
      tile.tiltY = damp(tile.tiltY, tiltY, dt, .095)
      const stretch = smooth((Math.hypot(ax, ay) - .13) / .65)
      const before = tile.damage
      const resistance = .91 + .19 * tile.id
      tile.damage = unit(before + (dt * 2.06 * Math.min(1.52, work) +
        travel * (.032 + .197 * stretch)) / resistance)
      if (load > .16) body.load = Math.max(body.load, tile.damage)
      if (before < .32 && tile.damage >= .32 && !body.crackCooldown) {
        body.crackCooldown = .145
        emit('crackle', tile)
      }
      // Space the snaps out even if a finger straddles several edges.
      const priority = load + .17 * stretch
      if (tile.damage >= 1 && (work > .01 || travel > .0001) && priority > best) {
        next = tile
        best = priority
      }
    }
    if (next && !body.chipCooldown) {
      next.state = 1
      next.age = 0
      body.brokenCount++
      body.chipCooldown = .088
      body.settle = Math.max(body.settle, 1.25)
      emit('break', next)
    }
  }

  function pullDirection(body, hand, other) {
    if (body.cut || hand.lock || other?.lock || body.joining > .53) return null
    let x = hand.tipX - hand.fromX, y = hand.tipY - hand.fromY
    const d = Math.hypot(x, y)
    if (other) {
      x = hand.tipX - other.tipX
      y = hand.tipY - other.tipY
      const span = Math.hypot(x, y)
      const start = Math.hypot(hand.fromX - other.fromX, hand.fromY - other.fromY)
      if (span < .01) return null
      return {x: x / span, y: y / span,
        amount: Math.min((span - start) / clamp(2.03 - start * .52, .74, 1.48), span / 2.15)}
    }
    if (d < .04 || d < hand.path * .78) return null
    x /= d
    y /= d
    const ox = hand.fromX - hand.origin.x, oy = hand.fromY - hand.origin.y
    const along = ox * x + oy * y
    const away = Math.hypot(hand.tipX - hand.origin.x, hand.tipY - hand.origin.y)
    if (along < -.36 || away < Math.hypot(ox, oy)) return null
    const reach = clamp(1.46 - Math.max(0, along) * .57, .74, 1.46)
    return {x, y, amount: Math.min(d / reach, away / 1.35)}
  }

  function tear(body, hand, other, axis) {
    const projection = p => {
      const o = hand.origins[p.id]
      return o.x * axis.x + o.y * axis.y
    }
    const sorted = body.nodes.slice().sort((a, b) => projection(b) - projection(a))
    const n = other ? 48 : 42
    body.parts = [sorted.slice(n), sorted.slice(0, n)]
    body.serial = 1
    body.tears++
    for (const p of body.parts[1]) p.group = 1
    hand.piece = 1
    hand.lock = true
    hand.inward = 0
    if (other) { other.piece = 0; other.lock = true; other.inward = 0 }
    body.cut = {x: axis.x, y: axis.y, age: 0, both: !!other, returning: false,
      bond: 0, squeeze: 0, gap: .9, touching: false}
    body.joining = 0
    body.settle = 1.6
    rebuildBonds(body)
  }

  function edges(body) {
    let min = Infinity, a, b
    for (const p of body.parts[0]) {
      for (const q of body.parts[1]) {
        const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2
        if (d < min) { min = d; a = p; b = q }
      }
    }
    return {a, b, gap: Math.sqrt(min)}
  }
  function join(body, grips, seam) {
    const x = (seam.a.x + seam.b.x) * .5, y = (seam.a.y + seam.b.y) * .5
    for (const p of body.nodes) {
      p.fold = Math.min(.31, p.fold + .125 * Math.exp(-1.9 * ((p.x - x) ** 2 + (p.y - y) ** 2)))
      p.group = 0
    }
    for (const h of grips) { h.lock = true; h.piece = 0 }
    body.parts = [body.nodes]
    body.serial = 0
    body.joins++
    body.cut = null
    body.joining = 1
    body.settle = 1.6
    rebuildBonds(body)
  }
  function toward(body, piece) {
    const here = center(body.parts[piece]), there = center(body.parts[1 - piece])
    const d = distance(here, there) || 1
    return {x: (there.x - here.x) / d, y: (there.y - here.y) / d, d}
  }

  // Compressing two edges gradually closes the seam. Contact alone is
  // reversible. Lifting keeps partial work, pulling apart peels it back.
  function pressSeam(body, grips, dt) {
    const cut = body.cut
    cut.age += dt
    cut.touching = false
    if (!grips.length || cut.age < .18) {
      cut.squeeze = 0
      return false
    }
    const seam = edges(body)
    cut.gap = seam.gap
    let load = 0, shear = 0
    for (const h of grips) {
      const d0 = nearest({nodes: body.parts[0]}, h.tipX, h.tipY)[1]
      const d1 = nearest({nodes: body.parts[1]}, h.tipX, h.tipY)[1]
      const onSeam = Math.max(d0, d1) < .65 && (!h.lock || h.inward > .1)
      // Crossing the middle of an angled seam should not drop the grip
      // half-way through a squeeze. Require the fingertip to stay on the toy.
      const crossing = cut.bond > .08 && Math.min(d0, d1) < .43 && Math.max(d0, d1) < .99
      const pushing = h.inward > .095 && ((h.piece ? d1 : d0) < .69 || crossing)
      if (onSeam && h.age > .15) cut.returning = true
      if (!cut.returning || !(onSeam || pushing)) continue
      const held = smooth((h.age - .07) / .15)
      load += h.power * held
      shear += h.speed * held
    }
    cut.squeeze = damp(cut.squeeze, unit(load), dt, .08)
    cut.touching = load > .02 && seam.gap < .79
    if (cut.touching) {
      const depth = smooth((.79 - seam.gap) / .22)
      cut.bond = unit(cut.bond + dt * (.64 * unit(load) + .54 * unit(shear)) * depth)
    } else if (seam.gap > .78) {
      cut.bond = Math.max(0, cut.bond - dt * 1.6)
    }
    if (cut.bond < 1 || seam.gap > .59 || !cut.touching) return false
    join(body, grips, seam)
    return true
  }

  function drag(body, hand, grips, dt, emit) {
    const dx = hand.stepX, dy = hand.stepY, len = Math.hypot(dx, dy)
    if (len < 1e-5) return 0
    hand.path += len
    const other = grips.find(h => h !== hand)
    const pull = pullDirection(body, hand, other)
    const stretch = pull ? smooth((pull.amount - .14) / .82) : 0
    let resistance = 1
    if (body.cut) {
      const axis = toward(body, hand.piece)
      const push = dx * axis.x + dy * axis.y
      hand.inward = Math.max(0, hand.inward + push)
      if (hand.inward > .085) body.cut.returning = true
      if (push > 0) {
        // Feel the opposite half pushing back before the seam gives way.
        resistance -= .72 * smooth((.82 - body.cut.gap) / .30) * (push / len)
      } else {
        body.cut.bond = Math.max(0, body.cut.bond + push * 1.26)
      }
    }
    const yieldFactor = (.76 + .14 * hand.power - .09 * hand.speed) * resistance
    const x = hand.tipX - dx, y = hand.tipY - dy
    for (const p of body.parts[hand.piece]) {
      const u = p.x - x, v = p.y - y, r2 = u * u + v * v
      const local = Math.exp(-1.42 * r2)
      const orig = hand.origins[p.id]
      let weight = body.cut ? .77 + .23 * local : .05 + .95 * local
      if (stretch > 0) {
        const along = (orig.x - hand.origin.x) * pull.x + (orig.y - hand.origin.y) * pull.y
        const side = smooth((along + .3) / .74)
        const half = other ? side * .915 : -.155 + side * 1.044
        weight += (half - weight) * stretch
        const pinch = (pull.x * (p.y - hand.origin.y) - pull.y * (p.x - hand.origin.x)) *
          len * stretch * 1.37 * Math.exp(-3.38 * along * along)
        p.x += pull.y * pinch
        p.y -= pull.x * pinch
      }
      p.x += dx * weight * yieldFactor
      p.y += dy * weight * yieldFactor
      if (orig.tack && !hand.lock) {
        const stick = orig.tack * (1 - stretch * .92) * yieldFactor * (1 - Math.exp(-len * 5.4))
        p.x += clamp(orig.x + hand.tipX - hand.fromX - p.x, -.26, .26) * stick
        p.y += clamp(orig.y + hand.tipY - hand.fromY - p.y, -.26, .26) * stick
      }
      const along = (u * dx + v * dy) / len
      const crest = Math.exp(-((u - .44 * dx / len) ** 2 + (v - .44 * dy / len) ** 2) * 4.75)
      p.fold = clamp(p.fold * (1 - len * local * 1.65) + len * .68 * crest, 0, .3)
      p.imprint = clamp(p.imprint * (1 - len * (.55 + Math.max(0, along)) * local) +
        len * (.27 * Math.exp(-3.45 * r2) - .17 * crest), -.065, .36)
      confine(p)
    }
    if (pull && pull.amount >= 1) {
      tear(body, hand, other, pull)
      emit('tear')
    }
    body.settle = 1.6
    body.travelSinceBond += len
    if (body.travelSinceBond > .41) rebuildBonds(body)
    return len
  }

  // Position-based soft body. Short-range repulsion preserves volume, while
  // short tensile bonds let a pressed ridge creep back into the surrounding dough.
  function relax(body, dt, travel) {
    const {nodes, cut, joining} = body
    const scale = clamp(dt * 115, 0, 1)
    if (cut) {
      const axis = toward(body, 0)
      const open = !cut.returning && cut.age < .39
      const spread = open ? unit((2.32 - axis.d) * .5) * Math.min(1, dt * 13) : 0
      const close = cut.returning ? Math.max(0, cut.gap - .44) * cut.squeeze * dt * 2.35 : 0
      if (spread || close) {
        for (const p of nodes) {
          const sign = p.group ? 1 : -1
          const push = sign * (spread * (cut.both ? 1 : sign > 0 ? .86 : 1.14) - close)
          p.x += push * axis.x
          p.y += push * axis.y
        }
      }
    }
    const worked = cut ? 0 : smooth(body.travel / 1.6)
    const spacing = .231 + .014 * worked
    const crossGap = cut?.returning ? .565 - .14 * cut.bond : .78
    for (const p of nodes) p.dx = p.dy = 0
    for (let i = 0; i < nodes.length; i++) {
      const p = nodes[i]
      for (let j = i + 1; j < nodes.length; j++) {
        const q = nodes[j], x = q.x - p.x, y = q.y - p.y, d2 = x*x + y*y
        const split = p.group !== q.group
        const min = split ? crossGap : spacing
        if (d2 >= min * min) continue
        const force = (1 - min / (Math.sqrt(d2) + 1e-6)) * (split ? .083 : .225)
        p.dx += force * x
        p.dy += force * y
        q.dx -= force * x
        q.dy -= force * y
      }
    }
    for (const {a, b} of body.bonds) {
      const x = b.x - a.x, y = b.y - a.y, d = Math.sqrt(x*x + y*y)
      if (d < .305) continue
      const force = (1 - .305 / d) * (d > .43 ? .295 : .092)
      a.dx += force * x
      a.dy += force * y
      b.dx -= force * x
      b.dy -= force * y
    }
    // Preserve a dense core under repeated circular strokes. Let the
    // pressure ease on release so the dough recovers its volume.
    const moving = smooth(travel / (dt * 1.7))
    const bulk = worked * (.0018 + .0019 * moving)
    for (const part of body.parts) {
      const c = center(part)
      const radius = Math.sqrt(part.length) * (cut ? .119 : .145 - .016 * worked - joining * .016)
      for (const p of part) {
        const x = c.x - p.x, y = c.y - p.y, r = Math.hypot(x, y)
        const pull = r > radius ? (1 - radius / r) * (cut ? .061 : joining ? .061 : .041) : 0
        const cohesion = pull + .0065 * joining + bulk * (1 + .23 * smooth(r / radius))
        p.x += clamp(p.dx + x * cohesion, -.065, .065) * scale
        p.y += clamp(p.dy + y * cohesion, -.065, .065) * scale
        confine(p)
      }
    }
  }

  function deform(body, contacts, dt) {
    for (const p of body.nodes) {
      let pressure = 0, rim = 0
      for (const h of contacts) {
        const d2 = (h.tipX - p.x) ** 2 + (h.tipY - p.y) ** 2
        if (d2 > 1.75) continue
        const depth = h.power * (h.grip ? 1 : .52)
        pressure += Math.exp(-4.15 * d2) * depth
        // The compressed material displaces a soft rim around the fingertip.
        rim += depth * Math.exp(-9.7 * (d2 - .43) ** 2)
      }
      pressure = unit(pressure)
      p.imprint += Math.max(0, pressure * .385 - p.imprint) * Math.min(1, dt * 6.7)
      p.imprint *= Math.exp(-dt * (body.settle > .19 ? .54 : .18))
      p.fold *= Math.exp(-dt * 1.24)
      const target = p.imprint + pressure * .269 - p.fold - .102 * unit(rim)
      p.sink = damp(p.sink, target, dt, target > p.sink ? .073 : .196)
    }
  }

  function knead(body, h, len, dt, emit) {
    // Only real travel through the filling mixes it. A stationary hold can
    // bond two edges, but won't silently finish the mixing meter.
    const effort = Math.min(len, dt * 4.8) * (.57 + .43 * h.power)
    const x = h.tipX, y = h.tipY
    body.travel += effort
    for (const p of body.nodes) {
      const r2 = (p.x - x) ** 2 + (p.y - y) ** 2
      p.heat = unit(p.heat + effort * (.022 + .19 * Math.exp(-2.45 * r2)))
    }
    for (const tile of body.tiles) {
      if (!tile.state || tile.wear === 1) continue
      const r2 = (tile.x - x) ** 2 + (tile.y - y) ** 2
      tile.wear = unit(tile.wear + effort * (.034 + .275 * Math.exp(-2.22 * r2)))
      if (!tile.node && tile.wear > .035) {
        tile.node = nearest(body, tile.x, tile.y)[0]
        tile.nx = tile.x - tile.node.x
        tile.ny = tile.y - tile.node.y
      }
    }
    emit('knead', h, effort / len)
  }

  function step(body, contacts, dt, emit) {
    const hands = [], grips = []
    for (const h of contacts) {
      track(h, dt)
      if (!h.down) continue
      hands.push(h)
      if (!h.grip) acquire(body, h)
      if (h.grip) grips.push(h)
    }
    let travel = 0
    for (const h of grips) {
      const len = drag(body, h, grips, dt, emit)
      if (len) {
        knead(body, h, len, dt, emit)
        travel += len
      }
    }
    loadCrust(body, hands, travel, dt, emit)
    if (body.cut && pressSeam(body, grips, dt)) emit('join')
    if (body.cut?.squeeze) body.settle = Math.max(.45, body.settle)
    body.joining = Math.max(0, body.joining - dt * 1.01)
    if (body.settle > 0) {
      relax(body, dt, travel)
      body.settle = Math.max(0, body.settle - dt)
    }
    deform(body, contacts, dt)
  }

  function advance(body, contacts, elapsed, emit = () => {}) {
    const steps = Math.ceil(elapsed * 120)
    for (let i = 0; i < steps; i++) step(body, contacts, elapsed / steps, emit)
  }
  return {create, center, nearest, press, release, advance}
})()

if (typeof module !== 'undefined') module.exports = Dough
