// Local static server for the studio. Only the preview and its phrase engine are exposed.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const FILES = new Map([
  ['/index.html', 'index.html'],
  ['/studio/index.html', 'studio/index.html'],
  ['/studio/styles.css', 'studio/styles.css'],
  ['/studio/boot.js', 'studio/boot.js'],
  ['/studio/main.js', 'studio/main.js'],
  ['/studio/session.js', 'studio/session.js'],
  ['/studio/player.js', 'studio/player.js'],
  ['/studio/waveform.js', 'studio/waveform.js'],
  ['/studio/favicon.svg', 'studio/favicon.svg'],
  ['/minis/lab/melody-tailor/music.js', 'minis/lab/melody-tailor/music.js'],
  ['/minis/lab/melody-tailor/sound.js', 'minis/lab/melody-tailor/sound.js'],
  ['/agents/melody-tailor/compose.mjs', 'agents/melody-tailor/compose.mjs'],
])

const TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
])

export function resolveStudioPath(requestPath) {
  let pathname = requestPath
  try {
    pathname = decodeURIComponent(String(requestPath || '').split('?')[0])
  } catch {
    return null
  }
  if (pathname === '/' || pathname === '') return {redirect: '/studio/index.html'}
  if (pathname.includes('\\') || pathname.includes('\0')) return null
  const file = FILES.get(pathname)
  if (!file || file.includes('..')) return null
  return {file}
}

function contentType(file) {
  const dot = file.lastIndexOf('.')
  return TYPES.get(file.slice(dot)) || 'application/octet-stream'
}

export function createStudioServer() {
  return createServer(async (req, res) => {
    const target = resolveStudioPath(req.url || '/')
    if (!target) {
      res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'})
      res.end('Not found')
      return
    }
    if (target.redirect) {
      res.writeHead(302, {Location: target.redirect, 'Cache-Control': 'no-store'})
      res.end()
      return
    }
    try {
      const body = await readFile(new URL('../' + target.file, import.meta.url))
      res.writeHead(200, {
        'Content-Type': contentType(target.file),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; media-src 'self' blob:; img-src 'self' data:; connect-src 'self'; base-uri 'none'; object-src 'none'",
      })
      res.end(body)
    } catch {
      res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'})
      res.end('Not found')
    }
  })
}

function listen(server, port) {
  const onError = error => {
    if (error.code === 'EADDRINUSE' && port !== 0 && !process.env.PORT) {
      listen(server, 0)
      return
    }
    console.error(error.message)
    process.exitCode = 1
  }
  server.once('error', onError)
  server.listen(port, '127.0.0.1', () => {
    server.off('error', onError)
    const actual = server.address().port
    console.log(`MelodyTailor studio  http://127.0.0.1:${actual}`)
  })
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (invoked) listen(createStudioServer(), Number(process.env.PORT) || 4173)
