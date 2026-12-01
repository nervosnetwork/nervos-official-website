import type { NextApiRequest, NextApiResponse } from 'next'
import { getKBCatalog } from '../../server/kb-content'
import { searchArticles } from '../../components/KnowledgeHub/content'
import { API_VERSION, methodNotAllowed, searchUnavailable, sendProblem } from '../../server/api-problem'

// This read-only endpoint never consumes a request body. In particular, Next
// must not reject malformed JSON before the method guard can return a Problem.
export const config = { api: { bodyParser: false } }

// Local corpus only. No analytics or third-party credentials exposed.
// Also served as /api/v1/kb-search, the versioned path in openapi.json.
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return sendProblem(res, req.method, methodNotAllowed(['GET']), ['GET'])
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : ''
  const locale = typeof req.query.locale === 'string' ? req.query.locale : 'en'
  let total: number
  let articles: ReturnType<typeof searchArticles>
  try {
    const matches = searchArticles(q, getKBCatalog(locale, true))
    total = matches.length
    articles = matches.slice(0, 5).map(article => {
      delete article.text
      return article
    })
  } catch {
    return sendProblem(res, req.method, searchUnavailable)
  }
  res.setHeader('Cache-Control', 'public, max-age=60')
  res.setHeader('X-Total-Count', String(total))
  res.setHeader('API-Version', API_VERSION)
  return res.json(articles)
}
