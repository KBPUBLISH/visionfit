const http = require('http')
const fs = require('fs')
const path = require('path')

const ROOT = __dirname
const PORT = Number(process.env.PORT) || 8080
const MODEL = 'gpt-image-2.6-sunburst'
const FALLBACK_MODEL = 'gpt-image-2.6-flare'
const MAX_BODY = 6 * 1024 * 1024
const WINDOW_MS = 10 * 60 * 1000
const MAX_RENDERS = 12
const OPENAI_TIMEOUT_MS = 120000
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

function photoFile(photo) {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/.exec(photo)
  if (!match) {
    const error = new Error('Send a JPEG, PNG, or WebP photo.')
    error.status = 400
    throw error
  }
  const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1]
  const ext = mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length)
  return {
    blob: new Blob([Buffer.from(match[2], 'base64')], { type: mime }),
    filename: 'front.' + ext
  }
}

function milestonePrompt(month, build, sex, fromPhoto) {
  const goal = ['lean', 'athletic', 'muscular'][build] || 'athletic'
  const person = sex === 'male' ? 'man' : 'woman'
  const stage = month >= 12 ? 'the 12-month goal' : month <= 0 ? 'the current baseline' : 'month ' + month + ' of 12'
  const progress = Math.round((Math.max(0, Math.min(12, month)) / 12) * 100)
  const likeness = fromPhoto
    ? 'Edit the provided photo. Keep the same adult ' + person + ': same face, identity, hair, skin tone, body proportions, and camera angle. Do not replace this person with a different model.'
    : 'Create a photorealistic full-body studio portrait of an adult ' + person + '.'
  return likeness + ' Show a realistic ' + stage + ' fitness milestone, about ' + progress + '% of the way from the starting physique toward a ' + goal + ' goal. The body should look naturally leaner and more defined than the start, without exaggeration. Full body visible from head to shoes, standing, arms relaxed. Clean pure white #FFFFFF studio background, soft even studio lighting, no text, no logo, no watermark, no other people.'
}

function openaiMessage(data, status) {
  if (data && data.error && typeof data.error.message === 'string' && data.error.message.trim()) {
    return data.error.message.trim()
  }
  if (data && typeof data.error === 'string' && data.error.trim()) return data.error.trim()
  return 'OpenAI image request failed (' + status + ').'
}

async function readOpenAI(response) {
  const text = await response.text()
  let data = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    const error = new Error('OpenAI returned a non-JSON response (' + response.status + ').')
    error.status = 502
    throw error
  }
  if (!response.ok) {
    const message = openaiMessage(data, response.status)
    console.error('OpenAI image error', response.status, data.error && data.error.code, message)
    const error = new Error(message)
    error.status = response.status >= 400 && response.status < 600 ? response.status : 502
    throw error
  }
  const b64 = data && data.data && data.data[0] && data.data[0].b64_json
  if (!b64) {
    const error = new Error('OpenAI returned no image data.')
    error.status = 502
    throw error
  }
  return 'data:image/png;base64,' + b64
}

async function openaiFetch(pathname, headers, body) {
  try {
    return await fetch('https://api.openai.com/v1' + pathname, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
        ...headers
      },
      body,
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS)
    })
  } catch (error) {
    const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    const wrapped = new Error(timedOut ? 'OpenAI image request timed out.' : 'Could not reach the OpenAI image API.')
    wrapped.status = 502
    throw wrapped
  }
}

function imageFields(model, prompt) {
  return {
    model,
    prompt,
    size: '1024x1536',
    quality: 'medium',
    output_format: 'png',
    background: 'opaque',
    n: 1
  }
}

async function openaiEdit(prompt, photo, model) {
  const file = photoFile(photo)
  const form = new FormData()
  const fields = imageFields(model, prompt)
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value))
  form.append('image', file.blob, file.filename)
  const response = await openaiFetch('/images/edits', {}, form)
  return readOpenAI(response)
}

async function openaiEditJson(prompt, photo, model) {
  const response = await openaiFetch('/images/edits', {
    'Content-Type': 'application/json'
  }, JSON.stringify({
    ...imageFields(model, prompt),
    images: [{ image_url: photo }]
  }))
  return readOpenAI(response)
}

async function openaiGenerate(prompt, model) {
  const response = await openaiFetch('/images/generations', {
    'Content-Type': 'application/json'
  }, JSON.stringify(imageFields(model, prompt)))
  return readOpenAI(response)
}

function shouldFallback(error) {
  if (!error || error.status === 401) return false
  return true
}

async function renderWithModels(photo, prompt) {
  const models = [MODEL, FALLBACK_MODEL]
  let lastError
  for (const model of models) {
    try {
      if (photo) {
        try {
          return { image: await openaiEdit(prompt, photo, model), mode: 'edit', model }
        } catch (error) {
          if (error.status !== 400) throw error
          return { image: await openaiEditJson(prompt, photo, model), mode: 'edit', model }
        }
      }
      return { image: await openaiGenerate(prompt, model), mode: 'generate', model }
    } catch (error) {
      lastError = error
      console.error('milestone model failed', model, error.status, error.message)
      if (!shouldFallback(error) || model === FALLBACK_MODEL) throw error
    }
  }
  throw lastError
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
  return renderWithModels(photo, prompt)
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
        send(res, 503, { error: 'Image generation is not configured.', status: 503, configured: false })
        return
      }
      if (!allowRender(clientIp(req))) {
        send(res, 429, { error: 'Too many milestone renders. Try again later.', status: 429 })
        return
      }
      const result = await renderMilestone(body)
      send(res, 200, result)
    } catch (error) {
      const status = error.status || (error instanceof SyntaxError ? 400 : 502)
      const message = error instanceof SyntaxError
        ? 'Send a valid render request.'
        : (error.message || 'Could not generate this milestone render.')
      console.error('body-render failed', status, message)
      send(res, status, { error: message, status })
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
