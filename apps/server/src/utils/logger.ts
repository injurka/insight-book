import pino from 'pino'
import { NODE_ENV } from '../config'

const isDev = NODE_ENV !== 'production'

// Production logs are JSON on stdout. Development logs are formatted for local use.
const stream = isDev
  ? pino.transport({
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    })
  : process.stdout

export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
}, stream)
