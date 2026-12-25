const http = require('http')
const fs = require('fs')
const path = require('path')

const ROOT = __dirname
const PORT = Number(process.env.PORT) || 8080
const MODEL = 'gpt-image-2.6-sunburst'
const MAX_BODY = 6 * 1024 * 1024
const WINDOW_MS = 10 * 60 * 1000
const MAX_RENDERS = 12
const hits = new Map()

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
}

function send(res, status, body, type) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': type || (typeof body === 'object' && !Buffer.isBuffer(body) ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'),
    'Cache-Control': 'no-store'
  })
  res.end(payload)
}

function configured() {
  return Boolean(process.env.OPENAI_API_KEY)
}

function clientIp(req) {
  return req.socket.remoteAddress || 'unknown'
}

function allowRender(ip) {
  const now = Date.now()
  const recent = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS)
  if (recent.length >= MAX_RENDERS) {
    hits.set(ip, recent)
    return false
  }
  recent.push(now)
  hits.set(ip, recent)
  return true
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Photo is too large.'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function safePhoto(photo) {
  if (photo == null || photo === '') return null
  if (typeof photo !== 'string') return false
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.exec(photo)
  if (!match) return false
  if (photo.length > MAX_BODY) return false
  return photo.replace(/\s+/g, '')
}

function milestonePrompt(month, build, sex, fromPhoto) {
  const goal = ['lean', 'athletic', 'muscular'][build] || 'athletic'
  const person = sex === 'male' ? 'man' : 'woman'
  const stage = month >= 12 ? 'the 12-month goal' : month <= 0 ? 'the current baseline' : 'month ' + month + ' of 12'
  const progress = Math.round((Math.max(0, Math.min(12, month)) / 12) * 100)
  const likeness = fromPhoto
    ? 'Edit the provided photo. Keep the same adult ' + person + ': same face, identity, hair, skin tone, and camera angle.'
    : 'Create a photorealistic full-body studio portrait of an adult ' + person + '.'
  return likeness + ' Show a realistic ' + stage + ' fitness milestone, about ' + progress + '% of the way from the starting physique toward a ' + goal + ' goal. The body should look naturally leaner and more defined than the start, without exaggeration. Full body visible from head to shoes, standing, arms relaxed. Clean pure white #FFFFFF studio background, soft even studio lighting, no text, no logo, no watermark, no other people.'
}

async function openaiImage(pathname, payload) {
  const response = await fetch('https://api.openai.com/v1' + pathname, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = data && data.error && data.error.message ? data.error.message : 'Image generation failed.'
    const error = new Error(message)
    error.status = response.status >= 400 && response.status < 600 ? response.status : 502
    throw error
  }
  const b64 = data && data.data && data.data[0] && data.data[0].b64_json
  if (!b64) {
    const error = new Error('Image generation returned no image.')
    error.status = 502
    throw error
  }
  return 'data:image/png;base64,' + b64
}

function parseRenderRequest(body) {
  const month = Number(body.month)
  const build = Number(body.build)
  const sex = body.sex === 'male' ? 'male' : 'female'
  if (!Number.isInteger(month) || month < 0 || month > 12) {
    const error = new Error('Month must be from 0 to 12.')
    error.status = 400
    throw error
  }
  if (!Number.isInteger(build) || build < 0 || build > 2) {
    const error = new Error('Build must be lean, athletic, or muscular.')
    error.status = 400
    throw error
  }
  const photo = safePhoto(body.photo)
  if (photo === false) {
    const error = new Error('Send a JPEG, PNG, or WebP photo.')
    error.status = 400
    throw error
  }
  return { month, build, sex, photo }
}

async function renderMilestone(body) {
  const { month, build, sex, photo } = parseRenderRequest(body)
  const prompt = milestonePrompt(month, build, sex, Boolean(photo))
  const common = {
    model: MODEL,
    prompt,
    size: '1024x1536',
    quality: 'medium',
    output_format: 'png',
    background: 'opaque',
    n: 1
  }
  if (photo) {
    const image = await openaiImage('/images/edits', {
      ...common,
      images: [{ image_url: photo }]
    })
    return { image, mode: 'edit', model: MODEL }
  }
  const image = await openaiImage('/images/generations', common)
  return { image, mode: 'generate', model: MODEL }
}

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://localhost')
  let filePath = decodeURIComponent(url.pathname)
  if (filePath === '/') filePath = '/index.html'
  const resolved = path.normalize(path.join(ROOT, filePath))
  if (!resolved.startsWith(ROOT)) {
    send(res, 403, 'Forbidden')
    return
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      send(res, 404, 'Not found')
      return
    }
    const type = TYPES[path.extname(resolved).toLowerCase()] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type })
    res.end(data)
  })
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/api/body-render' && req.method === 'GET') {
    send(res, 200, { configured: configured(), model: MODEL })
    return
  }
  if (url.pathname === '/api/body-render' && req.method === 'POST') {
    try {
      const raw = await readBody(req)
      const body = raw ? JSON.parse(raw) : {}
      parseRenderRequest(body)
      if (!configured()) {
        send(res, 503, { error: 'Image generation is not configured.', configured: false })
        return
      }
      if (!allowRender(clientIp(req))) {
        send(res, 429, { error: 'Too many milestone renders. Try again later.' })
        return
      }
      const result = await renderMilestone(body)
      send(res, 200, result)
    } catch (error) {
      const status = error.status || (error instanceof SyntaxError ? 400 : 502)
      const message = status === 400 || status === 413 ? error.message : 'Could not generate this milestone render.'
      send(res, status, { error: message })
    }
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method not allowed')
    return
  }
  serveStatic(req, res)
})

server.listen(PORT, '0.0.0.0', () => {
  console.log('VisionFit listening on ' + PORT)
})
