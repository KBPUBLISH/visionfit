const MODEL = 'gpt-image-2.6-sunburst'
const FALLBACK_MODEL = 'gpt-image-2.6-flare'
const MAX_BODY = 6 * 1024 * 1024
const WINDOW_MS = 10 * 60 * 1000
const MAX_RENDERS = 12
const OPENAI_TIMEOUT_MS = 120000
const hits = new Map()

function configured() {
  return Boolean(process.env.OPENAI_API_KEY)
}

function pruneHits(now) {
  for (const [key, times] of hits) {
    const recent = times.filter(t => now - t < WINDOW_MS)
    if (recent.length) hits.set(key, recent)
    else hits.delete(key)
  }
}

function allowRender(key) {
  const now = Date.now()
  pruneHits(now)
  const recent = hits.get(key) || []
  if (recent.length >= MAX_RENDERS) {
    hits.set(key, recent)
    return false
  }
  recent.push(now)
  hits.set(key, recent)
  return true
}

async function requireViewer(req) {
  const { getIdentity } = await import('../cursor/identity.js')
  const identity = await getIdentity(req)
  if (!identity || !identity.verified || !identity.sub) {
    const error = new Error('Sign in to generate a render.')
    error.status = 401
    throw error
  }
  return identity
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

async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body
  if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {}
  if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8') || '{}')
  const raw = await readBody(req)
  return raw ? JSON.parse(raw) : {}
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

function safeMeasures(raw) {
  if (!raw || typeof raw !== 'object') return null
  const limits = {
    chest: [40, 220], waist: [40, 220], hips: [40, 220], shoulders: [40, 220],
    bicep: [15, 80], forearm: [12, 70], wrist: [10, 40], thigh: [25, 120],
    heightCm: [90, 230], weightKg: [30, 250], bodyFat: [3, 60]
  }
  const measures = {}
  for (const [key, range] of Object.entries(limits)) {
    const value = Number(raw[key])
    if (!Number.isFinite(value) || value < range[0] || value > range[1]) continue
    measures[key] = Math.round(value * 10) / 10
  }
  return Object.keys(measures).length ? measures : null
}

function round1(value) {
  return Math.round(value * 10) / 10
}

function measureParts(measures) {
  if (!measures) return []
  const parts = []
  if (measures.heightCm) parts.push('height ' + measures.heightCm + ' cm')
  if (measures.weightKg) parts.push('weight ' + measures.weightKg + ' kg')
  for (const key of ['shoulders', 'chest', 'waist', 'hips', 'bicep', 'forearm', 'wrist', 'thigh']) {
    if (measures[key]) parts.push(key + ' ' + measures[key] + ' cm')
  }
  if (measures.bodyFat) parts.push('body fat ' + measures.bodyFat + '%')
  return parts
}

function measureLine(measures, label) {
  const parts = measureParts(measures)
  return parts.length ? ' ' + label + ': ' + parts.join(', ') + '.' : ''
}

function goalMeasures(start, build, sex) {
  if (!start) return null
  const drop = build === 0 ? 8 : build === 1 ? 5 : 3
  const chestGain = build === 2 ? 4 : build === 1 ? 2 : 0.4
  const shoulderGain = build === 2 ? 3 : build === 1 ? 1.5 : 0.2
  const armGain = build === 2 ? 2 : build === 1 ? 1 : 0.2
  const goalFat = build === 0 ? (sex === 'male' ? 12 : 20) : build === 1 ? (sex === 'male' ? 15 : 23) : (sex === 'male' ? 14 : 22)
  const goal = { ...start }
  if (start.waist) goal.waist = round1(Math.max(60, start.waist - drop))
  if (start.chest) goal.chest = round1(start.chest + chestGain)
  if (start.shoulders) goal.shoulders = round1(start.shoulders + shoulderGain)
  if (start.hips && start.waist && goal.waist) goal.hips = round1(start.hips + (goal.waist - start.waist))
  if (start.bicep) goal.bicep = round1(start.bicep + armGain)
  if (start.forearm) goal.forearm = round1(start.forearm + armGain * 0.4)
  if (start.thigh) goal.thigh = round1(start.thigh + (build === 2 ? 1.5 : build === 1 ? 0.6 : -0.4))
  if (start.bodyFat) goal.bodyFat = round1(start.bodyFat > goalFat ? goalFat : start.bodyFat)
  return goal
}

function mixMeasures(start, goal, t) {
  if (!start) return goal || null
  if (!goal) return start
  const mixed = {}
  for (const key of Object.keys(start)) {
    if (typeof start[key] !== 'number') continue
    const end = typeof goal[key] === 'number' ? goal[key] : start[key]
    mixed[key] = round1(start[key] + (end - start[key]) * t)
  }
  return mixed
}

function deltaLine(start, milestone) {
  if (!start || !milestone) return ''
  const parts = []
  for (const key of ['waist', 'chest', 'shoulders', 'hips', 'bicep', 'bodyFat']) {
    if (typeof start[key] !== 'number' || typeof milestone[key] !== 'number') continue
    const delta = round1(milestone[key] - start[key])
    const unit = key === 'bodyFat' ? ' points' : ' cm'
    parts.push(key + ' ' + (delta > 0 ? '+' : '') + delta + unit)
  }
  return parts.length ? ' Exact change from the starting photo for this milestone only: ' + parts.join(', ') + '.' : ''
}

function stageDirection(progress, goal) {
  if (progress <= 0) {
    return ' This is the starting baseline. Keep the body exactly as it appears in the photo. Do not slim the waist, add muscle, or increase definition.'
  }
  if (progress <= 0.25) {
    return ' Month 3 is only about 25% of the journey. Show subtle, realistic early progress only: a slightly tighter midsection and waist, a slight posture improvement, and mild muscle tone. The body composition must still look close to the starting photo. Do NOT make the subject ripped, shredded, vascular, or give a chiseled six-pack. Do NOT jump ahead to the final goal physique.'
  }
  if (progress <= 0.5) {
    return ' Month 6 is about 50% of the journey. Show clear intermediate progress: a noticeable waist reduction, modestly fuller shoulders, chest, and arms, and soft emerging definition. Keep it natural. Do NOT make the subject overly shredded, vascular, or competition-lean. Leave visible room before the final goal.'
  }
  if (progress <= 0.75) {
    return ' Month 9 is about 75% of the journey. Show a strong, visible transformation: a leaner midsection and clear athletic muscle shape and definition. It must look ahead of Month 6 and still short of the Month 12 goal. Do NOT make the subject dehydrated or bodybuilder-shredded.'
  }
  if (goal === 'lean') {
    return ' Month 12 reaches the Lean goal: a naturally lean endurance physique with a smaller waist and light, realistic muscle tone. Do NOT add bulky muscle, and do NOT make the subject dehydrated, vascular, or bodybuilder-shredded.'
  }
  if (goal === 'muscular') {
    return ' Month 12 reaches the Muscular goal: fuller shoulders, chest, arms, and legs with clear but natural muscle shape. Keep a healthy athletic body-fat level. Do NOT make the subject dehydrated, striated, or competition-shredded.'
  }
  return ' Month 12 reaches the Athletic goal: a balanced lean-and-strong physique with a trim waist and moderate shoulder, chest, and arm shape. Definition should look natural in normal studio light. Do NOT make the subject dehydrated, vascular, or bodybuilder-shredded.'
}

function milestonePrompt(month, build, sex, fromPhoto, measures, options) {
  const goal = ['lean', 'athletic', 'muscular'][build] || 'athletic'
  const person = sex === 'male' ? 'man' : 'woman'
  const planLength = options && Number(options.planLength) >= 3 ? Number(options.planLength) : 12
  const clampedMonth = Math.max(0, Math.min(planLength, month))
  const previousMonth = options && Number.isFinite(Number(options.previousMonth))
    ? Math.max(0, Math.min(clampedMonth, Number(options.previousMonth)))
    : 0
  const progress = planLength ? clampedMonth / planLength : 0
  const previousProgress = planLength ? previousMonth / planLength : 0
  const start = (options && options.start) || measures
  const goalBody = (options && options.goal) || goalMeasures(start, build, sex)
  const previous = mixMeasures(start, goalBody, previousProgress)
  const milestone = mixMeasures(start, goalBody, progress)
  const chained = previousMonth > 0
  const likeness = fromPhoto
    ? (chained
      ? 'Edit the first provided image, which is the month ' + previousMonth + ' result. Advance that physique by only the next step, to month ' + clampedMonth + '. Do not restart from the original starting body. Keep the same adult ' + person + ': same face, identity, hair, skin tone, tattoos, shorts, socks, shoes, lighting, and camera angle.'
      : 'Edit the provided starting photo. Keep the same adult ' + person + ': same face, identity, hair, skin tone, tattoos, shorts, socks, shoes, lighting, and camera angle. Do not replace this person with a different model. The only change allowed is gradual body-composition progress.')
    : 'Create a photorealistic full-body studio portrait of an adult ' + person + '.'
  const identityRef = options && options.hasStartPhoto
    ? ' A second image is the original Start photo. Use it only to lock face, hair, tattoos, clothing, and identity. The body to edit is the first image.'
    : ''
  return likeness + identityRef
    + measureLine(start, 'Starting measurements from the original photo')
    + measureLine(previous, 'Measurements of the reference image being edited')
    + measureLine(milestone, 'Measurements for this milestone only')
    + measureLine(goalBody, 'Final ' + goal + ' goal measurements, not to be reached before the last milestone')
    + deltaLine(previous, milestone).replace('starting photo', 'reference image')
    + ' This image is month ' + clampedMonth + ' of ' + planLength + ', about ' + Math.round(progress * 100) + '% of the way from the starting physique toward the ' + goal + ' goal.'
    + (chained ? ' The reference image is month ' + previousMonth + '. Apply only a realistic ' + (clampedMonth - previousMonth) + '-month change from that previous milestone.' : ' The reference image is the Start photo. Apply only the first-stage change from Start.')
    + stageDirection(progress, goal)
    + ' Full body visible from head to shoes, standing, arms relaxed. Clean pure white #FFFFFF studio background, soft even studio lighting, no text, no logo, no watermark, no other people.'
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

async function openaiEdit(prompt, photo, model, startPhoto) {
  const file = photoFile(photo)
  const form = new FormData()
  const fields = imageFields(model, prompt)
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value))
  if (startPhoto && startPhoto !== photo) {
    const startFile = photoFile(startPhoto)
    form.append('image[]', file.blob, file.filename)
    form.append('image[]', startFile.blob, 'start-' + startFile.filename)
  } else {
    form.append('image', file.blob, file.filename)
  }
  const response = await openaiFetch('/images/edits', {}, form)
  return readOpenAI(response)
}

async function openaiEditJson(prompt, photo, model, startPhoto) {
  const images = [{ image_url: photo }]
  if (startPhoto && startPhoto !== photo) images.push({ image_url: startPhoto })
  const response = await openaiFetch('/images/edits', {
    'Content-Type': 'application/json'
  }, JSON.stringify({
    ...imageFields(model, prompt),
    images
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

async function renderWithModels(photo, prompt, startPhoto) {
  const models = [MODEL, FALLBACK_MODEL]
  let lastError
  for (const model of models) {
    try {
      if (photo) {
        try {
          return { image: await openaiEdit(prompt, photo, model, startPhoto), mode: 'edit', model }
        } catch (error) {
          if (error.status !== 400) throw error
          if (startPhoto && startPhoto !== photo) {
            try {
              return { image: await openaiEdit(prompt, photo, model), mode: 'edit', model }
            } catch (retryError) {
              if (retryError.status !== 400) throw retryError
            }
          }
          return { image: await openaiEditJson(prompt, photo, model, startPhoto), mode: 'edit', model }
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
  const startPhoto = safePhoto(body.startPhoto)
  if (startPhoto === false) {
    const error = new Error('Send a JPEG, PNG, or WebP start photo.')
    error.status = 400
    throw error
  }
  const planLength = Number(body.planLength)
  const previousMonth = Number(body.previousMonth)
  return {
    month, build, sex, photo, startPhoto,
    measures: safeMeasures(body.measures),
    start: safeMeasures(body.start) || safeMeasures(body.measures),
    goal: safeMeasures(body.goal),
    planLength: Number.isInteger(planLength) && planLength >= 3 && planLength <= 12 ? planLength : 12,
    previousMonth: Number.isInteger(previousMonth) && previousMonth >= 0 && previousMonth <= 12 ? previousMonth : 0
  }
}

async function renderMilestone(body) {
  const { month, build, sex, photo, startPhoto, measures, start, goal, planLength, previousMonth } = parseRenderRequest(body)
  const prompt = milestonePrompt(month, build, sex, Boolean(photo), measures, {
    start, goal, planLength, previousMonth, hasStartPhoto: Boolean(startPhoto && startPhoto !== photo)
  })
  return renderWithModels(photo, prompt, startPhoto)
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(status).json(body)
    return
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(payload)
}

async function handleBodyRender(req, res) {
  if (req.method === 'GET') {
    sendJson(res, 200, { configured: configured(), model: MODEL })
    return
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed', status: 405 })
    return
  }
  try {
    const body = await readJson(req)
    parseRenderRequest(body)
    const viewer = await requireViewer(req)
    if (!configured()) {
      sendJson(res, 503, { error: 'Image generation is not configured.', status: 503, configured: false })
      return
    }
    if (!allowRender(viewer.sub)) {
      sendJson(res, 429, { error: 'Too many milestone renders. Try again later.', status: 429 })
      return
    }
    const result = await renderMilestone(body)
    sendJson(res, 200, result)
  } catch (error) {
    const status = error.status || (error instanceof SyntaxError ? 400 : 502)
    const message = error instanceof SyntaxError
      ? 'Send a valid render request.'
      : (error.message || 'Could not generate this milestone render.')
    console.error('body-render failed', status, message)
    sendJson(res, status, { error: message, status })
  }
}

module.exports = {
  MODEL,
  configured,
  handleBodyRender,
  parseRenderRequest,
  milestonePrompt,
  goalMeasures,
  mixMeasures
}
