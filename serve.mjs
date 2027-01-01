import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHostRouter } from './host-router.mjs'
import { createJumpTicketStore, injectJumpTicketIntoHtml, isPrefetchRequest } from './jump-guard.mjs'
import { startAutoUpdateScheduler } from './opencode-updater.mjs'
import { isWindowsOnlyMode, reconcileStartupDefaultMode } from './backend-mode.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, 'dist')
const PORT = Number(process.env.PORT || process.env.COMPANION_PORT || 5173)
const IS_ISOLATED_TEST = process.env.COMPANION_ISOLATED_TEST === '1'
const jumpTickets = createJumpTicketStore({ ttlMs: 8000 })
const hostRouter = createHostRouter({ rootDir: __dirname })

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function jumpPage(sessionId) {
  const safeSession = String(sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>OpenCode5173</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {
      background: #0c0d0e;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      margin: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      text-align: center;
      padding: 24px;
      box-sizing: border-box;
    }
    .card {
      background: #16181d;
      border: 1px solid #27272a;
      border-radius: 12px;
      padding: 32px 36px;
      max-width: 420px;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
    }
    .icon { font-size: 36px; margin-bottom: 12px; }
    h2 { margin: 0 0 8px 0; font-size: 18px; font-weight: 600; color: #f4f4f5; }
    p { margin: 0 0 20px 0; font-size: 14px; color: #a1a1aa; line-height: 1.5; }
    .btn {
      display: inline-block;
      background: #f97316;
      color: #ffffff;
      padding: 8px 20px;
      border-radius: 6px;
      text-decoration: none;
      font-size: 14px;
      font-weight: 500;
      border: none;
      cursor: pointer;
    }
    .btn:hover { background: #ea580c; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🚀</div>
    <h2>已唤起 OpenCode5173</h2>
    <p>已在桌面应用中打开会话${safeSession ? ` (${safeSession})` : ''}。<br>此网页标签可直接关闭。</p>
    <button class="btn" onclick="window.close()">关闭此标签</button>
    <div style="margin-top: 14px;">
      <a style="color: #71717a; font-size: 12px; text-decoration: underline;" href="/${safeSession ? `?session=${safeSession}&view=web` : '?view=web'}">在网页中继续使用</a>
    </div>
  </div>
  <script>
    try {
      window.opener = null;
      window.open('', '_self');
      window.close();
    } catch (e) {}
    setTimeout(function() {
      try { window.close(); } catch (e) {}
    }, 150);
  </script>
</body>
</html>`
}

const server = http.createServer((req, res) => {
  const rawUrl = req.url || '/'
  let reqPath = rawUrl.split('?')[0]

  if (reqPath === '/jump') {
    const parsedUrl = new URL(rawUrl, `http://127.0.0.1:${PORT}`)
    const sid = parsedUrl.searchParams.get('session') || ''
    const ticket = parsedUrl.searchParams.get('jt') || ''
    const allowed = !isPrefetchRequest(req.headers) && jumpTickets.consumeTicket(ticket, sid)
    if (allowed) {
      if (sid) hostRouter.rememberSession(sid)
      try {
        hostRouter.focusInstalledApp(sid)
      } catch (err) {
        console.error('[serve.mjs] focusInstalledApp error:', err)
      }
    } else {
      console.log(`[serve.mjs] Ignored unverified or replayed /jump request for session=${sid || '(none)'}`)
    }
    res.writeHead(302, {
      Location: '/jump-done',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    })
    res.end()
    return
  }

  if (reqPath === '/jump-done') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    })
    res.end(jumpPage(''))
    return
  }

  void hostRouter
    .handleRequest(req, res)
    .then((handled) => {
      if (handled) return

      if (reqPath === '/api' || reqPath.startsWith('/api/')) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: `unknown api route: ${reqPath}` }))
        return
      }

      if (reqPath === '/') reqPath = '/index.html'
      const distRoot = path.resolve(DIST_DIR)
      let filePath = path.resolve(distRoot, reqPath.replace(/^\/+/, ''))
      if (filePath !== distRoot && !filePath.startsWith(distRoot + path.sep)) {
        filePath = path.join(distRoot, 'index.html')
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html')
      }

      const ext = path.extname(filePath).toLowerCase()
      const contentType = MIME_TYPES[ext] || 'application/octet-stream'

      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(500)
          res.end('Internal Server Error')
          return
        }
        const isHtml = ext === '.html' || filePath.endsWith('index.html')
        let responseBody = content
        if (isHtml && !isPrefetchRequest(req.headers)) {
          const parsedUrl = new URL(rawUrl, `http://127.0.0.1:${PORT}`)
          const sid = parsedUrl.searchParams.get('session') || ''
          const ticket = jumpTickets.issueTicket(sid)
          responseBody = injectJumpTicketIntoHtml(content.toString('utf8'), ticket)
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          ...(isHtml
            ? {
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                Pragma: 'no-cache',
                Expires: '0',
              }
            : {}),
        })
        res.end(responseBody)
      })
    })
    .catch((err) => {
      console.error('[serve.mjs] Unhandled request error:', err)
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
      }
    })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`OpenCode Companion server running on 127.0.0.1:${PORT}`)
  void reconcileStartupDefaultMode(IS_ISOLATED_TEST ? { probeOnly: true } : {}).catch((err) => {
    console.warn('[backend-mode] Startup reconciliation error:', err instanceof Error ? err.message : String(err))
  })
  if (IS_ISOLATED_TEST || isWindowsOnlyMode()) {
    console.log('[opencode-updater] Skipped WSL auto-update scheduler')
  } else {
    const scheduleInfo = startAutoUpdateScheduler()
    console.log(
      `[opencode-updater] Scheduler active (interval=${scheduleInfo.checkIntervalMs}ms, autoUpdate=${scheduleInfo.autoUpdate})`,
    )
  }
})
