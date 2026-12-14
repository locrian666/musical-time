/**
 * Cloudflare Pages ignores Range requests on static audio and answers 200 with
 * the whole file, which makes browsers treat the track as unseekable.
 * This function serves /audio/* with proper 206 partial responses.
 */

/** Returns { start, end }, 'unsatisfiable', or null when the header should be ignored. */
function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (match[1] === '' && match[2] === '')) return null

  if (match[1] === '') {
    const suffix = Number(match[2])
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }

  const start = Number(match[1])
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  if (match[2] !== '' && Number(match[2]) < start) return null
  if (start >= size) return 'unsatisfiable'
  return { start, end }
}

export async function onRequest({ request, env }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return env.ASSETS.fetch(request)
  }

  const rangeHeader = request.method === 'GET' ? request.headers.get('Range') : null
  const assetHeaders = new Headers(request.headers)
  assetHeaders.delete('Range')
  assetHeaders.delete('If-Range')
  if (rangeHeader) {
    assetHeaders.delete('If-None-Match')
    assetHeaders.delete('If-Modified-Since')
  }

  const asset = await env.ASSETS.fetch(
    new Request(request.url, { method: request.method, headers: assetHeaders }),
  )
  // Missing files fall back to index.html, so check the type as well as the status.
  if (asset.status !== 200 || !(asset.headers.get('Content-Type') ?? '').startsWith('audio/')) {
    return asset
  }

  const headers = new Headers(asset.headers)
  headers.set('Accept-Ranges', 'bytes')

  const ifRange = request.headers.get('If-Range')
  const stale = ifRange !== null && ifRange !== asset.headers.get('ETag')
  if (!rangeHeader || stale) {
    return new Response(asset.body, { status: 200, headers })
  }

  const body = await asset.arrayBuffer()
  const range = parseRange(rangeHeader, body.byteLength)

  if (range === null) {
    return new Response(body, { status: 200, headers })
  }
  if (range === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${body.byteLength}`)
    headers.delete('Content-Length')
    return new Response(null, { status: 416, headers })
  }

  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${body.byteLength}`)
  headers.set('Content-Length', String(range.end - range.start + 1))
  return new Response(body.slice(range.start, range.end + 1), { status: 206, headers })
}
