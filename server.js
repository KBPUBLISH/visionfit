const http = require('http')
const fs = require('fs')
const path = require('path')
const { handleBodyRender } = require('./lib/body-render')
const { handlePlanAnalysis } = require('./lib/plan-analysis')

const ROOT = __dirname
const PORT = Number(process.env.PORT) || 8080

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
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(body)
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
  if (url.pathname === '/api/body-render') {
    await handleBodyRender(req, res)
    return
  }
  if (url.pathname === '/api/plan-analysis') {
    await handlePlanAnalysis(req, res)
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
