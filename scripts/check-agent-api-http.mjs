import assert from 'node:assert/strict'
import fs from 'node:fs'

// Run against next start, not next dev: node scripts/check-agent-api-http.mjs [origin]
const origin = process.argv[2] ?? 'http://localhost:3010'
const production = 'https://www.nervos.org'
const read = filename => fs.readFileSync(filename, 'utf8')
const spec = JSON.parse(read('public/openapi.json'))
const articleSchema = spec.components.schemas.ArticleSummary

async function request(pathname, { method = 'GET', accept = 'application/json', contentType, body } = {}) {
  const response = await fetch(origin + pathname, {
    method,
    headers: { Accept: accept, ...(contentType ? { 'Content-Type': contentType } : {}) },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(45000),
  })
  return { response, body: await response.text() }
}

let checked = 0
const publicDocuments = new Map()

function rememberDocument(pathname, { response, body }) {
  publicDocuments.set(pathname, {
    body,
    headers: Object.fromEntries(
      ['content-type', 'access-control-allow-origin', 'link'].map(name => [name, response.headers.get(name)]),
    ),
  })
}

// The two machine-readable files are served unchanged with their media types.
for (const method of ['GET', 'HEAD']) {
  const description = await request('/openapi.json', { method })
  assert.equal(description.response.status, 200, `${method} /openapi.json`)
  assert.match(description.response.headers.get('content-type') ?? '', /^application\/json; charset=utf-8$/i)
  assert.equal(description.response.headers.get('access-control-allow-origin'), '*')
  if (method === 'GET') {
    assert.deepEqual(JSON.parse(description.body), spec)
    rememberDocument('/openapi.json', description)
  }
  const catalog = await request('/.well-known/api-catalog', { method })
  assert.equal(catalog.response.status, 200, `${method} /.well-known/api-catalog`)
  assert.equal(
    catalog.response.headers.get('content-type'),
    'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
  )
  assert.equal(catalog.response.headers.get('link'), '</.well-known/api-catalog>; rel="api-catalog"')
  if (method === 'GET') {
    const [entry] = JSON.parse(catalog.body).linkset
    assert.equal(entry.anchor, `${production}/api/v1/kb-search`)
    assert.equal(entry['service-desc'][0].href, `${production}/openapi.json`)
    rememberDocument('/.well-known/api-catalog', catalog)
  }
  checked += 2
}
// next start can return 404 for a public-file locale alias, while Vercel can
// serve the same English file. A successful alias must keep the canonical
// document and its media/CORS/discovery headers, never an HTML checkpoint.
for (const canonical of ['/openapi.json', '/.well-known/api-catalog']) {
  const pathname = `/zh${canonical}`
  const expected = publicDocuments.get(canonical)
  let aliasStatus
  for (const method of ['GET', 'HEAD']) {
    const result = await request(pathname, { method })
    assert.ok([200, 404].includes(result.response.status), `${method} ${pathname}: unexpected status`)
    if (method === 'GET') aliasStatus = result.response.status
    else assert.equal(result.response.status, aliasStatus, `${pathname}: GET and HEAD disagree`)
    if (result.response.status === 200) {
      for (const [name, value] of Object.entries(expected.headers))
        assert.equal(result.response.headers.get(name), value, `${method} ${pathname}: ${name}`)
      if (method === 'GET') assert.equal(result.body, expected.body, `${pathname}: canonical English document`)
    }
    if (method === 'HEAD') assert.equal(result.body, '', `${pathname}: HEAD has no body`)
    checked++
  }
}

// searchKnowledgeBase returns what the description promises.
const allowed = new Set(Object.keys(articleSchema.properties))
for (const locale of ['en', 'zh', 'es']) {
  const { response, body } = await request(`/api/v1/kb-search?q=ckb&locale=${locale}`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/)
  assert.equal(response.headers.get('cache-control'), 'public, max-age=60')
  assert.equal(response.headers.get('api-version'), '1')
  const results = JSON.parse(body)
  assert.ok(Array.isArray(results) && results.length > 0 && results.length <= 5, `${locale}: one to five results`)
  assert.ok(Number(response.headers.get('x-total-count')) >= results.length)
  for (const article of results) {
    for (const name of articleSchema.required) assert.ok(Object.hasOwn(article, name), `${locale}: ${name}`)
    for (const name of Object.keys(article)) assert.ok(allowed.has(name), `${locale}: undocumented field ${name}`)
    assert.equal(article.language, locale)
    assert.ok(articleSchema.properties.hub.enum.includes(article.hub), `${locale}: hub ${article.hub}`)
    assert.ok(Number.isInteger(article.readingMinutes))
    assert.ok(article.availableLanguages.includes(locale))
  }
  // The documented follow-up: read a result as Markdown at its canonical path.
  const article = await request(results[0].canonicalPath, { accept: 'text/markdown' })
  assert.equal(article.response.status, 200, results[0].canonicalPath)
  assert.equal(article.response.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.match(article.response.headers.get('vary') ?? '', /Accept/i)
  assert.ok(article.body.startsWith('# '))
  assert.ok(article.body.includes(`Source: ${production}${results[0].canonicalPath}`))
  checked += 2
}
const empty = await request('/api/v1/kb-search?q=')
assert.deepEqual([empty.response.status, empty.body, empty.response.headers.get('x-total-count')], [200, '[]', '0'])
const other = await request('/api/v1/kb-search?q=ckb&locale=fr')
assert.deepEqual([other.response.status, other.body], [200, '[]'], 'A language without articles is an empty list')
checked += 2

// Documented Markdown redirects and the Markdown 404.
const english = JSON.parse((await request('/api/v1/kb-search?q=ckb')).body)
const untranslated = english.find(article => !article.availableLanguages.includes('es'))
if (untranslated) {
  const redirect = await request(`/es/knowledge-base/${untranslated.id}`, { accept: 'text/markdown' })
  assert.equal(redirect.response.status, 308, 'A missing translation redirects to English')
  assert.equal(new URL(redirect.response.headers.get('location'), origin).pathname, untranslated.canonicalPath)
  checked++
}
const missing = await request('/knowledge-base/agent_api_check_not_present', { accept: 'text/markdown' })
assert.equal(missing.response.status, 404)
assert.equal(missing.response.headers.get('content-type'), 'text/markdown; charset=utf-8')
checked++

// API errors are RFC 9457 problem details, matching the documented Problem schema.
const problemSchema = spec.components.schemas.Problem
function assertProblem({ response, body }, status, code, label) {
  assert.equal(response.status, status, label)
  assert.equal(response.headers.get('content-type'), 'application/problem+json; charset=utf-8', label)
  assert.equal(response.headers.get('api-version'), '1', label)
  const problem = JSON.parse(body)
  assert.deepEqual(Object.keys(problem).sort(), [...problemSchema.required].sort(), label)
  assert.deepEqual([problem.type, problem.status, problem.code], ['about:blank', status, code], label)
}
for (const pathname of ['/api/v1/kb-search?q=ckb', '/api/kb-search?q=ckb']) {
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const result = await request(pathname, { method })
    assertProblem(result, 405, 'method_not_allowed', `${method} ${pathname}`)
    assert.equal(result.response.headers.get('allow'), 'GET')
    checked++
  }
}
for (const pathname of ['/api/v1/kb/release', '/api/kb/release']) {
  const result = await request(pathname, { method: 'DELETE' })
  assertProblem(result, 405, 'method_not_allowed', `DELETE ${pathname}`)
  assert.equal(result.response.headers.get('allow'), 'GET, HEAD')
  checked++
}
for (const pathname of ['/api/agent-api-check-not-present', '/api/v2/kb-search']) {
  assertProblem(await request(pathname), 404, 'not_found', pathname)
  checked++
}

// These routes do not consume bodies. Malformed JSON must reach their method
// or missing-route guard instead of Next's pre-handler plain-text 400 parser.
for (const [pathname, method, status, code, allow] of [
  ['/api/kb-search?q=ckb', 'POST', 405, 'method_not_allowed', 'GET'],
  ['/api/v1/kb-search?q=ckb', 'POST', 405, 'method_not_allowed', 'GET'],
  ['/api/kb/release', 'DELETE', 405, 'method_not_allowed', 'GET, HEAD'],
  ['/api/v1/kb/release', 'DELETE', 405, 'method_not_allowed', 'GET, HEAD'],
  ['/api/agent-api-check-not-present', 'POST', 404, 'not_found', null],
  ['/api/v2/kb-search', 'POST', 404, 'not_found', null],
]) {
  const result = await request(pathname, { method, contentType: 'application/json', body: '{' })
  assertProblem(result, status, code, `${method} ${pathname}: malformed body`)
  assert.equal(result.response.headers.get('allow'), allow, `${pathname}: Allow`)
  assert.equal(result.response.headers.get('cache-control'), 'no-store', `${pathname}: no caching errors`)
  checked++
}

for (const [pathname, status, allow] of [
  ['/api/kb-search', 405, 'GET'],
  ['/api/v1/kb-search', 405, 'GET'],
  ['/api/agent-api-check-not-present', 404, null],
]) {
  const result = await request(pathname, { method: 'HEAD' })
  assert.equal(result.response.status, status, `HEAD ${pathname}`)
  assert.equal(result.response.headers.get('content-type'), 'application/problem+json; charset=utf-8')
  assert.equal(result.response.headers.get('api-version'), '1')
  assert.equal(result.response.headers.get('allow'), allow)
  assert.equal(result.body, '', `HEAD ${pathname}: no body`)
  checked++
}

// The unversioned search path stays an alias of version 1.
const alias = await request('/api/kb-search?q=ckb')
assert.equal(alias.response.status, 200)
assert.deepEqual(JSON.parse(alias.body), english)
checked++

// Existing API routes and pages keep their behavior.
const release = await request('/api/v1/kb/release')
assert.equal(release.response.status, 200)
assert.equal(JSON.parse(release.body).schemaVersion, 1)
for (const pathname of ['/api/v1/kb/release', '/api/kb/release']) {
  const head = await request(pathname, { method: 'HEAD' })
  assert.equal(head.response.status, 200, `HEAD ${pathname}`)
  assert.equal(head.response.headers.get('api-version'), '1')
  assert.equal(head.body, '', `HEAD ${pathname}: no body`)
  checked++
}
const page = await request('/knowledge-base/agent_api_check_not_present', { accept: 'text/html' })
assert.equal(page.response.status, 404)
assert.match(page.response.headers.get('content-type') ?? '', /^text\/html/, 'Missing pages keep the HTML error page')
const unknownPage = await request('/agent-api-check-not-present', { accept: 'text/html' })
assert.equal(unknownPage.response.status, 404)
assert.match(unknownPage.response.headers.get('content-type') ?? '', /^text\/html/)
checked += 3

// The site guide and the home page data point to the same resources.
const llms = (await request('/llms.txt', { accept: 'text/plain' })).body
assert.ok(llms.includes(`${production}/openapi.json`) && llms.includes(`${production}/.well-known/api-catalog`))
const home = (await request('/', { accept: 'text/html' })).body
const graph = JSON.parse(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s.exec(home)[1])['@graph']
const organization = graph.find(node => node['@type'] === 'Organization')
assert.deepEqual(
  organization.contactPoint.map(point => [point.contactType, point.email ?? null, point.url]),
  [
    ['general enquiries', null, `${production}/contact`],
    ['privacy requests', 'media@nervos.org', `${production}/privacy`],
  ],
)
for (const pathname of ['/contact', '/privacy'])
  assert.equal((await request(pathname, { accept: 'text/html' })).response.status, 200, pathname)
assert.ok((await request('/privacy', { accept: 'text/html' })).body.includes('media@nervos.org'))
assert.ok(!Object.hasOwn(organization, 'address') && !Object.hasOwn(organization, 'telephone'))
for (const term of organization.knowsAbout) assert.ok(home.includes(term), `Home page shows "${term}"`)
checked += 4

console.log(
  `${checked} HTTP checks passed: OpenAPI description, RFC 9727 catalog, documented search results and Markdown follow-ups, unchanged routes, and home page contact data.`,
)
