import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { apiResolver } from 'next/dist/server/api-utils/node/api-resolver.js'
import ts from 'typescript'

const read = relative => fs.readFileSync(new URL(relative, import.meta.url), 'utf8')

function evaluate(relative, imports = {}) {
  const { outputText } = ts.transpileModule(read(relative), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  vm.runInNewContext(outputText, {
    exports,
    require: name => {
      assert.ok(Object.hasOwn(imports, name), `Unexpected dependency: ${name}`)
      return imports[name]
    },
  })
  return exports
}

const problems = evaluate('./api-problem.ts')
const spec = JSON.parse(read('../../public/openapi.json'))

function call(handler, method) {
  const response = {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value
    },
    status(code) {
      this.code = code
      return this
    },
    end(body) {
      this.ended = true
      this.raw = body
    },
    json() {
      throw new Error('Error responses must not use res.json, which forces application/json')
    },
  }
  handler({ method, query: { q: 'ckb' } }, response)
  return response
}

function assertProblem(response, status, code) {
  assert.equal(response.code, status)
  assert.equal(response.headers['Content-Type'], 'application/problem+json; charset=utf-8')
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.equal(response.headers['API-Version'], '1')
  const body = JSON.parse(response.raw)
  // RFC 9457 members plus the documented extension members, nothing else.
  assert.deepEqual(Object.keys(body).sort(), ['code', 'detail', 'hint', 'status', 'title', 'type'])
  assert.equal(body.type, 'about:blank')
  assert.equal(body.status, status)
  assert.equal(body.code, code)
  for (const key of ['title', 'detail', 'hint']) assert.ok(body[key].length > 5, key)
  return body
}

test('problem objects follow RFC 9457 with about:blank and the HTTP status phrase as title', () => {
  assert.equal(problems.notFound.title, 'Not Found')
  assert.equal(problems.unavailable.title, 'Service Unavailable')
  assert.equal(problems.methodNotAllowed(['GET']).title, 'Method Not Allowed')
  assert.match(problems.methodNotAllowed(['GET', 'HEAD']).detail, /GET and HEAD/)
})

test('HEAD gets the problem status and headers without a body', () => {
  const response = call((request, reply) => problems.sendProblem(reply, request.method, problems.notFound), 'HEAD')
  assert.equal(response.code, 404)
  assert.equal(response.headers['Content-Type'], 'application/problem+json; charset=utf-8')
  assert.equal(response.raw, undefined)
})

test('search answers other methods with a JSON 405 and an Allow header instead of an empty body', () => {
  const { default: search } = evaluate('../pages/api/kb-search.page.ts', {
    '../../server/kb-content': { getKBCatalog: () => assert.fail('must not search') },
    '../../components/KnowledgeHub/content': { searchArticles: () => assert.fail('must not search') },
    '../../server/api-problem': problems,
  })
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) {
    const response = call(search, method)
    assert.equal(response.headers.Allow, 'GET', method)
    if (method === 'HEAD') assert.equal(response.raw, undefined)
    else assertProblem(response, 405, 'method_not_allowed')
  }
})

test('search corpus and search-processing failures return a generic Problem without exposing private errors', () => {
  for (const failure of ['corpus', 'search']) {
    const fail = () => {
      throw new Error('Private error in /internal/articles with token=do-not-expose')
    }
    const { default: search } = evaluate('../pages/api/kb-search.page.ts', {
      '../../server/kb-content': { getKBCatalog: failure === 'corpus' ? fail : () => ({ articles: [] }) },
      '../../components/KnowledgeHub/content': { searchArticles: failure === 'search' ? fail : () => [] },
      '../../server/api-problem': problems,
    })
    const body = assertProblem(call(search, 'GET'), 503, 'unavailable')
    assert.equal(body.detail, 'Knowledge Base search is temporarily unavailable.')
    assert.doesNotMatch(JSON.stringify(body), /internal|token=|do-not-expose|provenance/)
  }
})

test('unknown API paths answer every method with a JSON 404', () => {
  const { default: fallback } = evaluate('../pages/api/[...path].page.ts', { '../../server/api-problem': problems })
  for (const method of ['GET', 'POST', 'DELETE']) {
    const body = assertProblem(call(fallback, method), 404, 'not_found')
    assert.match(body.hint, /openapi\.json/)
  }
})

test('the v1 paths serve the same handlers as the original paths', () => {
  assert.match(read('../pages/api/v1/kb-search.page.ts'), /export \{ default \} from '\.\.\/kb-search\.page'/)
  assert.match(read('../pages/api/v1/kb/release.page.ts'), /export \{ default \} from '\.\.\/\.\.\/kb\/release\.page'/)
})

test('actual Next API resolution keeps malformed JSON in the Problem contract on every read-only entry point', async () => {
  const search = evaluate('../pages/api/kb-search.page.ts', {
    '../../server/kb-content': { getKBCatalog: () => assert.fail('must not search') },
    '../../components/KnowledgeHub/content': { searchArticles: () => assert.fail('must not search') },
    '../../server/api-problem': problems,
  })
  const release = evaluate('../pages/api/kb/release.page.ts', {
    'node:path': { default: path },
    'node:fs/promises': { readFile: () => assert.fail('must not read the release') },
    '../../../server/api-problem': problems,
  })
  const fallback = evaluate('../pages/api/[...path].page.ts', { '../../server/api-problem': problems })
  const routes = new Map([
    ['/api/kb-search', { module: search, status: 405, code: 'method_not_allowed', allow: 'GET' }],
    [
      '/api/v1/kb-search',
      {
        module: evaluate('../pages/api/v1/kb-search.page.ts', { '../kb-search.page': search }),
        status: 405,
        code: 'method_not_allowed',
        allow: 'GET',
      },
    ],
    ['/api/kb/release', { module: release, status: 405, code: 'method_not_allowed', allow: 'GET, HEAD' }],
    [
      '/api/v1/kb/release',
      {
        module: evaluate('../pages/api/v1/kb/release.page.ts', { '../../kb/release.page': release }),
        status: 405,
        code: 'method_not_allowed',
        allow: 'GET, HEAD',
      },
    ],
    ['/api/test-missing', { module: fallback, status: 404, code: 'not_found', allow: null }],
  ])
  const server = createServer((request, response) => {
    const route = routes.get(request.url)
    void apiResolver(request, response, { q: 'ckb' }, route.module, {}, false, false, request.url)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  try {
    for (const [pathname, expected] of routes) {
      const response = await fetch(`http://127.0.0.1:${address.port}${pathname}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
        signal: AbortSignal.timeout(5000),
      })
      assert.equal(response.status, expected.status, pathname)
      assert.equal(response.headers.get('content-type'), 'application/problem+json; charset=utf-8', pathname)
      assert.equal(response.headers.get('api-version'), '1', pathname)
      assert.equal(response.headers.get('cache-control'), 'no-store', pathname)
      assert.equal(response.headers.get('allow'), expected.allow, pathname)
      const body = await response.json()
      assert.deepEqual([body.status, body.code], [expected.status, expected.code], pathname)
    }
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('the Problem schema in openapi.json matches the objects the API sends', () => {
  const schema = spec.components.schemas.Problem
  const sent = [problems.notFound, problems.unavailable, problems.searchUnavailable, problems.methodNotAllowed(['GET'])]
  for (const problem of sent) {
    assert.deepEqual(Object.keys(problem).sort(), Object.keys(schema.properties).sort())
    for (const key of schema.required) assert.ok(Object.hasOwn(problem, key), key)
    assert.ok(schema.properties.code.enum.includes(problem.code), problem.code)
    assert.equal(problem.type, schema.properties.type.const)
  }
  assert.deepEqual([...schema.properties.code.enum].sort(), ['method_not_allowed', 'not_found', 'unavailable'])
})
