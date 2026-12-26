const WINDOW_MS = 10 * 60 * 1000
const MAX_ANALYSES = 20
const OPENAI_TIMEOUT_MS = 25000
const MAX_BODY = 32 * 1024
const hits = new Map()
const physiology = require('../physiology')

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

function allowAnalysis(key) {
  const now = Date.now()
  pruneHits(now)
  const recent = hits.get(key) || []
  if (recent.length >= MAX_ANALYSES) {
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
    const error = new Error('Sign in to analyze this plan.')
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
        reject(Object.assign(new Error('Plan request is too large.'), { status: 413 }))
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

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(status).json(body)
    return
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store'
  })
  res.end(payload)
}

function num(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function parseAnalysisRequest(body) {
  if (!body || typeof body !== 'object') {
    const error = new Error('Send a plan analysis request.')
    error.status = 400
    throw error
  }
  return {
    heightCm: num(body.heightCm, 168),
    weightKg: num(body.weightKg, 68),
    bodyFat: num(body.bodyFat, 25),
    sex: body.sex === 'male' ? 'male' : 'female',
    build: num(body.build, 1),
    length: num(body.length, 12),
    days: num(body.days, 3),
    duration: num(body.duration, 45),
    diet: num(body.diet, 0),
    kit: num(body.kit, 1),
    nutrition: num(body.nutrition, 1),
    experience: num(body.experience, 1),
    waist: num(body.waist, null),
    chest: num(body.chest, null)
  }
}

function clipText(value, max) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, max)
}

async function synthesize(analysis) {
  const prompt = [
    'You are a conservative fitness planner. Use only the numbers provided.',
    'Write short, realistic coaching copy. Do not invent new calorie, weight, or body-fat targets.',
    'Return JSON with keys journeySummary, trainNote, foodNote. Each value is 1-2 sentences.',
    JSON.stringify({
      goal: analysis.journey.title,
      start: analysis.start,
      goalBody: analysis.goal,
      daily: analysis.daily,
      tdee: analysis.tdee,
      journey: analysis.journey,
      trainDays: analysis.plan.days,
      duration: analysis.plan.duration
    })
  ].join('\n')
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.4,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Return only valid JSON. Stay within the supplied physiological numbers.' },
        { role: 'user', content: prompt }
      ]
    }),
    signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error((data && data.error && data.error.message) || 'Could not synthesize this plan.')
    error.status = response.status
    throw error
  }
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content
  const parsed = text ? JSON.parse(text) : {}
  return {
    journeySummary: clipText(parsed.journeySummary, 420),
    trainNote: clipText(parsed.trainNote, 280),
    foodNote: clipText(parsed.foodNote, 280)
  }
}

async function handlePlanAnalysis(req, res) {
  if (req.method === 'GET') {
    sendJson(res, 200, { configured: configured() })
    return
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed', status: 405 })
    return
  }
  try {
    const body = await readJson(req)
    const input = parseAnalysisRequest(body)
    const viewer = await requireViewer(req)
    const analysis = physiology.analyze(input)
    if (!configured()) {
      sendJson(res, 200, { ...analysis, fallback: true, configured: false })
      return
    }
    if (!allowAnalysis(viewer.sub)) {
      sendJson(res, 200, { ...analysis, fallback: true, limited: true })
      return
    }
    try {
      const notes = await synthesize(analysis)
      sendJson(res, 200, {
        ...analysis,
        source: notes.journeySummary ? 'ai' : 'deterministic',
        notes,
        fallback: !notes.journeySummary
      })
    } catch (error) {
      console.error('plan synthesis failed', error.status || 502, error.message)
      sendJson(res, 200, { ...analysis, fallback: true })
    }
  } catch (error) {
    const status = error.status || (error instanceof SyntaxError ? 400 : 502)
    const message = error instanceof SyntaxError
      ? 'Send a valid plan analysis request.'
      : (error.message || 'Could not analyze this plan.')
    console.error('plan-analysis failed', status, message)
    sendJson(res, status, { error: message, status })
  }
}

module.exports = {
  configured,
  handlePlanAnalysis,
  parseAnalysisRequest
}
