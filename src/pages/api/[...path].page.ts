import type { NextApiRequest, NextApiResponse } from 'next'
import { notFound, sendProblem } from '../../server/api-problem'

export const config = { api: { bodyParser: false } }

// Any /api/ path without its own route answers with a JSON 404 instead of the
// HTML error page. More specific API routes always take precedence.
export default function handler(request: NextApiRequest, response: NextApiResponse) {
  sendProblem(response, request.method, notFound)
}
