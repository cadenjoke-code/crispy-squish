// Software renderer for devices without accelerated WebGL 2. Only the baked
// crust and wrapper are static. The same 3D particles, pressure field, object
// matrices and syrup texture drive both renderers.
class CanvasSquish {
  constructor(canvas) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', {alpha:true})
    this.paste = document.createElement('canvas')
    this.paste.width = this.paste.height = 270
    this.pixels = this.paste.getContext('2d', {willReadFrequently:true})
    this.buffer = this.pixels.createImageData(270,270)
    this.field = new Float32Array(54 * 54 * 4)
    this.colors = new Float32Array(54 * 54 * 3)
    this.normal = new Float32Array(54 * 54 * 3)
    this.scratch = document.createElement('canvas')
    this.chip = this.scratch.getContext('2d', {willReadFrequently:true})
    this.sheets = []
  }

  async load() {
    const read = async path => {
      const img = new Image()
      img.src = path
      await img.decode()
      return img
    }
    const paths = ['./art/wrap-back.webp','./art/wrap-front.webp',
      './art/crust-0.webp','./art/crust-1.webp','./art/crust-2.webp',
      './art/crust-3.webp','./art/crust-4.webp','./art/crust-5.webp']
    const [back, front, ...sheets] = await Promise.all(paths.map(read))
    this.back = back
    this.front = front
    this.sheets = sheets
  }

  setSize(w, h) {
    this.canvas.width = w
    this.canvas.height = h
  }

  // Reuse the view transform from the orthographic camera, including bag
  // tilt, rotation, pressure and the individual chip's rotation in depth.
  project(object) {
    const m = object.matrixWorld.elements
    this.ctx.transform(m[0], m[1], m[4], m[5], m[12], m[13])
  }

  // Generate a matte colour and a surface normal at each 3D field sample,
  // then interpolate to a denser grid to keep the silhouette and syrup smooth.
  surface(body, heights, syrup) {
    const {field, colors, normal} = this
    const rgb = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16))
    const [a,b,c] = body.it.fill.map(rgb), filling = rgb(body.filling.color)
    const unit = x => Math.max(0, Math.min(x,1))
    const smooth = x => { x = unit(x); return x*x*(3-2*x) }
    const lerp = (from,to,t) => from + (to-from)*t
    const mix = a.map((k,i) => k*.38 + b[i]*.37 + c[i]*.25)
    for (let y = 1; y < 53; y++) {
      for (let x = 1; x < 53; x++) {
        const i = y*54+x, j = i*3, k = i*4
        if (field[k] < -1.2) continue
        const dx = (heights[i-1] - heights[i+1]) * 5.4
        const dy = (heights[i-54] - heights[i+54]) * 5.4
        const nz = 1 / Math.sqrt(dx*dx + dy*dy + 1)
        const nx = dx*nz, ny = dy*nz
        normal[j] = nx
        normal[j+1] = ny
        normal[j+2] = nz
        const u = field[k+1], v = field[k+2], m = field[k+3]
        const wave = Math.sin(4.6*v + 2.85*Math.sin(2.47*u) + 1.53*u)
        const primary = .14 + .72*smooth((wave+.86)/1.77)
        const secondary = .57*smooth((wave-.55)/.45)
        const tint = syrup[(Math.floor(y*168/54)*168+Math.floor(x*168/54))*4+1]/255
        const light = smooth((-.46*nx+.64*ny+.68*nz+.61)/1.55)
        const spec = unit(-.25*nx+.34*ny+.90*nz)
        const shine = 17*Math.pow(spec,13) + 16*Math.pow(spec,68)
        for (let n=0; n<3; n++) {
          let tone = lerp(lerp(a[n], b[n], primary), c[n], secondary)
          tone = lerp(tone, mix[n], m*.87)
          tone = lerp(tone, filling[n], .104*m+.32*tint*(1-m*.77))
          const shade = n===0 ? .69+.327*light : n===1 ? .51+.477*light : .47+.508*light
          colors[j+n] = tone*shade + shine + 18*(1-nz)**2 + 16*Math.max(0,-ny)
        }
      }
    }
    const out = this.buffer.data
    out.fill(0)
    const at = (index, fx, fy) => ((1-fx)*syrup[index]+fx*syrup[index+4])*(1-fy) +
      ((1-fx)*syrup[index+672]+fx*syrup[index+676])*fy
    for (let y=0; y<265; y++) {
      const row = Math.floor(y/5), fy = y/5-row
      for (let x=0; x<265; x++) {
        const col = Math.floor(x/5), fx = x/5-col
        const a = (row*54+col)*4
        const w0 = (1-fx)*(1-fy), w1 = fx*(1-fy), w2 = (1-fx)*fy, w3 = fx*fy
        const density = field[a]*w0 + field[a+4]*w1 + field[a+216]*w2 + field[a+220]*w3
        if (density < -.041) continue
        const dst = (y*270+x)*4, j=(row*54+col)*3
        for (let channel=0; channel<3; channel++) {
          const i = j+channel
          out[dst+channel] = colors[i]*w0 + colors[i+3]*w1 + colors[i+162]*w2 + colors[i+165]*w3
        }
        out[dst+3] = 255 * unit(.5+density*12)
        if (!body.filling.opened || body.filling.mixed >= 1) continue
        const ux = x*168/270-.5, uy = y*168/270-.5
        const sx = Math.floor(ux), sy = Math.floor(uy), s=(sy*168+sx)*4
        const rx = ux-sx, ry = uy-sy, liquid = at(s,rx,ry)/255
        if (liquid < .01) continue
        const nx = .49*normal[j] + .0095*(at(s-4,rx,ry)-at(s+4,rx,ry))
        const ny = .49*normal[j+1] + .0095*(at(s-672,rx,ry)-at(s+672,rx,ry))
        const nz = .55*normal[j+2] + .45
        const inv = 1/Math.sqrt(nx*nx+ny*ny+nz*nz)
        const gloss = unit((-.3*nx+.50*ny+.8*nz)*inv)
        const glow = 53*Math.pow(gloss,12)+188*Math.pow(gloss,83)
        const lighting = (.62 + .42*unit((-.45*nx+.62*ny+.66*nz)*inv) + .14*liquid) *
          (.74+.26*smooth((liquid-.075)/.285))
        const strength = smooth((liquid-.018)/.187)
        for (let n=0; n<3; n++) out[dst+n] = lerp(out[dst+n], filling[n]*lighting + glow, strength)
      }
    }
    this.pixels.putImageData(this.buffer, 0, 0)
  }

  // Update one atlas before drawing. Alternating writes and reads of a single
  // temporary chip forces the browser to flush its canvas after every draw.
  sheet(body) {
    const original = this.sheets[body.index]
    if (this.cachedBody !== body) {
      this.scratch.width = original.width
      this.scratch.height = original.height
      this.chip.drawImage(original,0,0)
      this.cachedBody = body
      this.stamps = new Array(body.tiles.length).fill(0)
    }
    for (let i=0; i<body.tiles.length; i++) {
      const tile = body.tiles[i]
      if (!tile.mesh.visible) continue
      const stamp = Math.floor(Math.max(0,tile.damage-.13)*45) * 16 + Math.round(tile.press*12)
      if (stamp === this.stamps[i]) continue
      this.stamps[i] = stamp
      this.chipTexture(tile, original, crustAtlas[body.index][i])
    }
    return this.scratch
  }

  // Draw the fracture only inside the opaque surface of its own chip.
  chipTexture(tile, sheet, rect) {
    const [x,y,w,h,left,top] = rect
    const ctx = this.chip
    ctx.save()
    ctx.translate(x,y)
    ctx.beginPath()
    ctx.rect(0,0,w,h)
    ctx.clip()
    ctx.clearRect(0,0,w,h)
    ctx.drawImage(sheet,x,y,w,h,0,0,w,h)
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = 'rgba(89,35,5,' + .12*tile.press + ')'
    ctx.fillRect(0,0,w,h)
    ctx.translate(left, top)
    ctx.scale(184,-184)
    const seed = tile.id, damage = tile.damage
    ctx.translate(.052*Math.cos(seed*39), .052*Math.sin(seed*51))
    const kink = x => Math.abs(x-Math.floor(x)-.5)
    for (let k=0; k<3; k++) {
      const phase = Math.max(0,Math.min(1,(damage-.13-.095*k)/(.81-.095*k)))
      const reach = (.49-.043*k)*phase*phase*(3-2*phase)
      if (reach < .005) continue
      const start = seed*7.38+k*.711
      ctx.save()
      ctx.rotate(seed*12.31 + k*(1.72+.67*seed) + .29*Math.sin(seed*35+k*13))
      ctx.beginPath()
      ctx.moveTo(0,0)
      for (let d=.009; d<=reach; d+=.009) {
        const bend = .061*(kink(d*8+start)-kink(start))+.019*(kink(d*23-start)-kink(-start))
        ctx.lineTo(d,bend)
      }
      ctx.lineJoin = 'round'
      ctx.lineWidth = .012 + .022*damage
      ctx.strokeStyle='rgba(255,238,177,.69)'
      ctx.stroke()
      ctx.translate(0,.007)
      ctx.lineWidth = .005 + .017*damage
      ctx.strokeStyle = 'rgba(71,30,12,.85)'
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }

  shell(body, preview) {
    const atlas = preview ? this.sheets[body.index] : this.sheet(body), ctx = this.ctx
    const chips = body.tiles
    for (let i=0; i<chips.length; i++) {
      const tile = chips[i], m = tile.mesh
      if (!m.visible) continue
      const rect = crustAtlas[body.index][i]
      const [x,y,w,h,left,top] = rect
      ctx.save()
      // Suppress gaps at the rim from projecting a curved plate as a plane.
      if (!tile.state) {
        const axis = body.skin.group.matrixWorld.elements
        const correction = (.56 - tile.z) * .77
        ctx.translate(axis[8]*correction,axis[9]*correction)
      }
      this.project(m)
      const scale = preview ? 1.055 : 1.028
      ctx.scale(scale/184,-scale/184)
      if (tile.state && tile.wear > .75) ctx.globalAlpha = Math.max(0,4*(1-tile.wear))
      ctx.drawImage(atlas,x,y,w,h,-left,-top,w,h)
      ctx.restore()
    }
  }
  strings(object, color) {
    if (!object.visible) return
    const vec = object.geometry.attributes.position.array
    const ctx = this.ctx
    ctx.fillStyle = color
    for (let i=0; i<12; i++) {
      ctx.beginPath()
      for (let k=0; k<20; k++) {
        const row = k<10 ? k : 19-k
        const j = ((i*10+row)*9+(k<10?0:4))*3
        ctx.lineTo(vec[j],vec[j+1])
      }
      ctx.closePath()
      ctx.fill()
    }
  }
  crumbs(body) {
    const ctx = this.ctx, flakes = body.flakes.mesh
    const positions = flakes.instanceMatrix.array
    const color = [body.it.skin,body.it.shade,body.it.light]
    for (let i=0; i<flakes.count; i++) {
      const j = i*16
      ctx.fillStyle = color[i%3]
      ctx.save()
      ctx.transform(positions[j],positions[j+1],positions[j+4],positions[j+5],positions[j+12],positions[j+13])
      ctx.beginPath()
      ctx.moveTo(-.98, .1)
      ctx.lineTo(-.23, .93)
      ctx.lineTo(.87, .4)
      ctx.lineTo(.25, -.95)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }
  wrinkle(hand) {
    const ctx = this.ctx
    ctx.save()
    ctx.translate(hand.x + hand.dx*.12, hand.y + hand.dy*.12)
    ctx.globalAlpha = Math.min(1, hand.power + (hand.pulse || 0) * .12)
    const wash = ctx.createRadialGradient(0,0,0,0,0,.63)
    wash.addColorStop(0,'rgba(88,44,16,.17)')
    wash.addColorStop(.32,'rgba(136,73,27,.05)')
    wash.addColorStop(.56,'rgba(255,254,225,.18)')
    wash.addColorStop(1,'rgba(255,255,255,0)')
    ctx.fillStyle = wash
    ctx.fillRect(-.64,-.64,1.28,1.28)
    ctx.lineWidth = .02
    ctx.strokeStyle = 'rgba(255,255,255,.39)'
    ctx.beginPath()
    ctx.arc(0,0,.19,1.03,3.87)
    ctx.stroke()
    for (let i = 0; i<12; i++) {
      const reach = .48+.27*Math.sin(4.7*i+.48)+i*.012
      ctx.rotate(.524 + Math.cos(i*3.3)*.155)
      ctx.fillStyle = i%3 ? 'rgba(255,255,255,.52)' : 'rgba(255,251,211,.34)'
      ctx.beginPath()
      ctx.moveTo(.13,.01)
      ctx.quadraticCurveTo(.33,.026,reach,.079)
      ctx.quadraticCurveTo(.33,-.004,.13,.01)
      ctx.fill()
    }
    ctx.restore()
  }
  render(group, body, camera, extras) {
    const ctx = this.ctx, {width:w,height:h} = this.canvas
    const zoom = w/(camera.right-camera.left)
    ctx.setTransform(1,0,0,1,0,0)
    ctx.clearRect(0,0,w,h)
    ctx.setTransform(zoom,0,0,-zoom,w/2,h/2)
    group.updateMatrixWorld(true)
    if (!extras) { this.shell(body, true); return }
    const {shadow,strings,all} = extras
    ctx.save()
    this.project(group)
    ctx.scale(1,-1)
    ctx.drawImage(this.back,-2.75,-2.75,5.5,5.5)
    ctx.drawImage(shadow.mat.material.map.image,-2.27,-2.28,4.54,4.56)
    ctx.scale(1,-1)
    this.strings(strings.mesh,body.it.fill[0])
    if (body.brokenCount || body.load || body.travel) {
      ctx.save()
      ctx.translate(Math.sin(group.rotation.y)*.38,-Math.sin(group.rotation.x)*.38)
      ctx.drawImage(this.paste,-2.5,-2.5,5,5)
      ctx.restore()
    }
    ctx.restore()
    this.shell(body,false)
    ctx.save()
    this.project(group)
    this.crumbs(body)
    ctx.scale(1,-1)
    ctx.drawImage(this.front,-2.75,-2.75,5.5,5.5)
    ctx.scale(1,-1)
    ctx.beginPath()
    ctx.rect(-2.2,-2.245,4.4,4.49)
    ctx.clip()
    for (const hand of all.slice(0,2)) this.wrinkle(hand)
    ctx.restore()
    ctx.save()
    this.project(body.print)
    ctx.scale(1,-1)
    ctx.drawImage(body.print.material.map.image,-2.2,-2.5,4.4,5)
    ctx.restore()
  }
}
