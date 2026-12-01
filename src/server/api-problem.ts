// Error responses for the public read-only API, in the RFC 9457 Problem
// Details format. `type` is "about:blank", so `title` is the HTTP status
// phrase; `code` and `hint` are extension members for programs and people.
// The same object is described as `Problem` in public/openapi.json.

/** Current major version of the public API, served under /api/v1/. */
export const API_VERSION = '1'

export const PROBLEM_CONTENT_TYPE = 'application/problem+json; charset=utf-8'

export type ProblemCode = 'method_not_allowed' | 'not_found' | 'unavailable'

export type Problem = {
  type: 'about:blank'
  title: string
  status: number
  code: ProblemCode
  detail: string
  hint: string
}

type ProblemResponse = {
  setHeader(name: string, value: string): unknown
  status(code: number): { end(body?: string): unknown }
}

export function methodNotAllowed(allowed: string[]): Problem {
  const [preferred = 'GET'] = allowed
  return {
    type: 'about:blank',
    title: 'Method Not Allowed',
    status: 405,
    code: 'method_not_allowed',
    detail: `This endpoint only accepts ${allowed.join(' and ')} requests.`,
    hint: `Send the request again with the ${preferred} method. The Allow header lists the accepted methods.`,
  }
}

export const notFound: Problem = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  code: 'not_found',
  detail: 'There is no API endpoint at this path.',
  hint: 'See https://www.nervos.org/openapi.json for the available endpoints.',
}

export const unavailable: Problem = {
  type: 'about:blank',
  title: 'Service Unavailable',
  status: 503,
  code: 'unavailable',
  detail: 'Release provenance is unavailable.',
  hint: 'Try again later. Knowledge Base search and articles are not affected.',
}

export const searchUnavailable: Problem = {
  type: 'about:blank',
  title: 'Service Unavailable',
  status: 503,
  code: 'unavailable',
  detail: 'Knowledge Base search is temporarily unavailable.',
  hint: 'Try the search again later. See https://www.nervos.org/knowledge-base for other ways to browse articles.',
}

/** Writes a Problem Details response. HEAD requests get the status and headers only. */
export function sendProblem(
  response: ProblemResponse,
  method: string | undefined,
  problem: Problem,
  allowed?: string[],
) {
  response.setHeader('Content-Type', PROBLEM_CONTENT_TYPE)
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('API-Version', API_VERSION)
  if (allowed) response.setHeader('Allow', allowed.join(', '))
  if (method === 'HEAD') response.status(problem.status).end()
  else response.status(problem.status).end(JSON.stringify(problem))
}
