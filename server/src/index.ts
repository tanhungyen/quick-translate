import crypto from 'node:crypto'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import { GoogleGenAI } from '@google/genai'

import {
  resolveModel,
  imageRequest,
  textRequest,
  translateImage,
  translateText,
} from './translation.js'
import imageContract from './imageContract.json' with { type: 'json' }

const maxBodyBytes = Number(process.env.MAX_REQUEST_BODY_MB ?? 15) * 1024 * 1024
const app = Fastify({
  bodyLimit: maxBodyBytes,
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    redact: ['req.headers.authorization', 'body.sourceContent', 'body.imageData', 'body.jpeg'],
  },
})
function requestId() {
  return crypto.randomUUID()
}

function authEnabled() {
  return Boolean(
    process.env.CLIENT_TOKEN_HASHES && process.env.CLIENT_TOKEN_HASHES !== 'replace_with_hashes',
  )
}
function isAuthorized(request: FastifyRequest) {
  if (!authEnabled()) return true
  const header = request.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const digest = crypto.createHash('sha256').update(token).digest('hex')
  return (process.env.CLIENT_TOKEN_HASHES ?? '')
    .split(',')
    .map((value) => value.trim())
    .includes(digest)
}
function rejectUnauthorized(request: FastifyRequest, reply: FastifyReply) {
  if (!isAuthorized(request))
    return reply.code(401).send({
      requestId: request.id,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Client authentication is required.',
        retryable: false,
      },
    })
}
function configuredKey() {
  const key = process.env.GEMINI_API_KEY?.trim()
  return key && !key.startsWith('replace_with_') ? key : undefined
}
function getClient() {
  const key = configuredKey()
  if (!key) throw new Error('GEMINI_NOT_CONFIGURED')
  return new GoogleGenAI({
    apiKey: key,
    vertexai: false,
    httpOptions: { retryOptions: { attempts: 1 } },
  })
}
async function withRequestSignal<T>(reply: FastifyReply, run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  reply.raw.once('close', cancel)
  try {
    return await run(controller.signal)
  } finally {
    reply.raw.off('close', cancel)
  }
}
function errorResponse(reply: FastifyReply, id: string, error: unknown) {
  const message =
    error instanceof Error && error.message === 'GEMINI_NOT_CONFIGURED'
      ? 'The Gemini provider is not configured.'
      : 'The translation service is temporarily unavailable.'
  return reply
    .code(error instanceof Error && error.message === 'GEMINI_NOT_CONFIGURED' ? 503 : 502)
    .send({
      requestId: id,
      error: {
        code:
          error instanceof Error && error.message === 'GEMINI_NOT_CONFIGURED'
            ? 'PROVIDER_NOT_CONFIGURED'
            : 'UPSTREAM_ERROR',
        message,
        retryable: true,
      },
    })
}

await app.register(cors, { origin: true, exposedHeaders: ['Retry-After'] })
await app.register(rateLimit, {
  max: Number(process.env.RATE_LIMIT_MAX ?? 60),
  timeWindow: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
})
app.get('/health', async () => ({
  ok: true,
  service: 'quick-translate-proxy',
  configured: Boolean(configuredKey() && resolveModel('fast') && resolveModel('quality')),
  requiresAuth: authEnabled(),
  timestamp: new Date().toISOString(),
}))
app.post('/v1/translate/text', async (request, reply) => {
  const id = requestId()
  const authError = rejectUnauthorized(request, reply)
  if (authError) return authError
  const parsed = textRequest.safeParse(request.body)
  if (!parsed.success)
    return reply.code(400).send({
      requestId: id,
      error: {
        code: 'INVALID_REQUEST',
        message: 'The translation request is invalid.',
        retryable: false,
      },
    })
  const started = Date.now()
  try {
    const output = await withRequestSignal(reply, (signal) =>
      translateText(getClient().models, parsed.data, signal),
    )
    return {
      requestId: id,
      ...output,
      timing: { totalMs: Date.now() - started },
    }
  } catch (error) {
    return errorResponse(reply, id, error)
  }
})
app.post(
  '/v1/translate/image',
  { bodyLimit: Math.min(maxBodyBytes, Math.ceil(imageContract.preparedBytes / 3) * 4 + 160_000) },
  async (request, reply) => {
    const id = requestId()
    const authError = rejectUnauthorized(request, reply)
    if (authError) return authError
    const parsed = imageRequest.safeParse(request.body)
    if (!parsed.success)
      return reply.code(400).send({
        requestId: id,
        error: {
          code: 'INVALID_IMAGE',
          message: 'The image request is invalid.',
          retryable: false,
        },
      })
    const started = Date.now()
    try {
      const output = await withRequestSignal(reply, (signal) =>
        translateImage(getClient().models, parsed.data, signal),
      )
      return { requestId: id, ...output, timing: { totalMs: Date.now() - started } }
    } catch (error) {
      return errorResponse(reply, id, error)
    }
  },
)
app.setErrorHandler((error, _request, reply) => {
  if (error instanceof Error && 'statusCode' in error && error.statusCode === 429)
    return reply.code(429).send({
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please try again later.',
        retryable: true,
      },
    })
  if (error instanceof Error && 'statusCode' in error && error.statusCode === 413)
    return reply.code(413).send({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The request is too large.',
        retryable: false,
      },
    })
  return reply.code(500).send({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'The service could not complete the request.',
      retryable: false,
    },
  })
})

const port = Number(process.env.PORT ?? 8787)
const host = process.env.HOST ?? '127.0.0.1'
await app.listen({ port, host })
