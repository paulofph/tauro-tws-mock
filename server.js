// Mock of Badenova's TWS behind an epilot EXTERNAL_PRODUCT_CATALOG hook (PDI-2821). Dev only, fake data.
// Public path (no Entra): POST /catalog/recommendations/proactive — guarded by the x-mock-token header.
// All endpoints except /health need the x-mock-token header: GET / (state), GET /requests, GET|PUT /fixtures.
const http = require('http')
const { recommendationsFor, contactRecommendationsFor, isContactMode, loadFixtures, saveFixtures } = require('./catalog')

const PORT = Number(process.env.PORT) || 3000
const MOCK_TOKEN = process.env.MOCK_TOKEN || ''
const requests = [] // last 50 calls, ids only

const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body, null, 2))
}

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (c) => {
      data += c
      if (data.length > 1e6) req.destroy()
    })
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch (e) {
        reject(e)
      }
    })
  })

const handler = async (req, res) => {
  const url = new URL(req.url, 'http://x')
  try {
    if (url.pathname === '/health') return send(res, 200, { ok: true })

    // Everything except /health needs the token: the tunnel exposes the whole server.
    if (!MOCK_TOKEN || req.headers['x-mock-token'] !== MOCK_TOKEN) return send(res, 401, { error: 'unauthorized' })

    if (req.method === 'POST' && url.pathname === '/catalog/recommendations/proactive') {
      const body = await readBody(req)
      const context = body.context || {}
      const contactMode = isContactMode(context)
      const result = contactMode ? contactRecommendationsFor(context) : recommendationsFor(context)
      requests.unshift({
        at: new Date().toISOString(),
        org: context.metadata?.organization_id,
        mode: contactMode ? 'contact' : 'contract',
        contract_id: context.contract?._id,
        contract_number: context.contract?.contract_number,
        proaktiver_tarifwechsel: context.contract?.proaktiver_tarifwechsel,
        contact_id: context.contact?._id,
        offers: result.offers.map((o) => (o.metadata?.contract_number ? `${o.metadata.contract_number}:${o.id}` : o.id))
      })
      requests.length = Math.min(requests.length, 50)
      return send(res, 200, result)
    }

    if (req.method === 'GET' && url.pathname === '/requests') return send(res, 200, requests)
    if (req.method === 'GET' && url.pathname === '/fixtures') return send(res, 200, loadFixtures())
    if (req.method === 'PUT' && url.pathname === '/fixtures') {
      const next = await readBody(req)
      if (!next.catalog || !next.contracts) return send(res, 400, { error: 'need catalog and contracts' })
      saveFixtures(next)
      return send(res, 200, { ok: true })
    }
    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, {
        about: 'Mock TWS for PDI-2821 (Badenova proactive tariff change). Fake data only.',
        endpoints: ['POST /catalog/recommendations/proactive', 'GET /requests', 'GET /fixtures', 'PUT /fixtures'],
        last_requests: requests.slice(0, 10)
      })
    }
    return send(res, 404, { error: 'not found' })
  } catch (e) {
    return send(res, 400, { error: e.message })
  }
}

if (require.main === module) {
  http.createServer(handler).listen(PORT, () => console.log(`tws-mock on :${PORT}`))
}

module.exports = { handler }
