import os from 'node:os'
import { ERROR_CODES } from '../constants/error-codes'
import { AppError } from '../utils/errors'
import { logger } from '../utils/logger'

interface Task {
  id: number
  type: string
  payload: unknown
  onProgress?: (saved: number, total: number) => void
  timeoutMs: number
  timer?: ReturnType<typeof setTimeout>
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

const cpuCores = os.cpus().length
const MAX_WORKERS = Number.parseInt(process.env.WORKER_COUNT || '0', 10)
  || Math.min(Math.max(1, cpuCores - 1), 4)

const MAX_TASK_QUEUE_SIZE = 200
const DEFAULT_TASK_TIMEOUT_MS = 120_000
const CRASH_WINDOW_MS = 60_000
const MAX_CRASHES_IN_WINDOW = 10

const pool: Worker[] = []
const taskQueue: Task[] = []
const idleWorkers = new Set<Worker>()
const workerCurrentTaskId = new Map<Worker, number>()
const taskCallbacks = new Map<number, Task>()
const respawnTimers = new Set<ReturnType<typeof setTimeout>>()
const recentCrashTimestamps: number[] = []

let taskIdSeq = 0
let isTerminated = false

function clearTaskTimer(task: Task): void {
  if (task.timer) {
    clearTimeout(task.timer)
    task.timer = undefined
  }
}

function removeWorkerFromPool(worker: Worker): void {
  idleWorkers.delete(worker)
  workerCurrentTaskId.delete(worker)
  const index = pool.indexOf(worker)

  if (index !== -1) {
    pool.splice(index, 1)
  }

  try {
    worker.terminate()
  }
  catch { }
}

function scheduleWorkerRespawn(): void {
  if (isTerminated || pool.length >= MAX_WORKERS)
    return

  const now = Date.now()

  while (recentCrashTimestamps.length > 0 && (now - recentCrashTimestamps[0]) > CRASH_WINDOW_MS) {
    recentCrashTimestamps.shift()
  }

  recentCrashTimestamps.push(now)

  if (recentCrashTimestamps.length > MAX_CRASHES_IN_WINDOW) {
    logger.error({ crashesInWindow: recentCrashTimestamps.length }, '[Worker Pool] Crash loop detected; pausing automatic worker respawn')

    return
  }

  const backoffMs = Math.min(10_000, 500 * (2 ** Math.min(recentCrashTimestamps.length - 1, 5)))
  const timer = setTimeout(() => {
    respawnTimers.delete(timer)

    if (!isTerminated && pool.length < MAX_WORKERS && taskQueue.length > 0) {
      createWorker()
    }
  }, backoffMs)

  respawnTimers.add(timer)
}

function createWorker(): Worker {
  const worker = new Worker(new URL('./task.worker.ts', import.meta.url))
  pool.push(worker)

  worker.onmessage = (event: MessageEvent) => {
    if (event.data.ready === true) {
      if (isTerminated) {
        removeWorkerFromPool(worker)

        return
      }

      idleWorkers.add(worker)
      processNextTask()

      return
    }

    const {
      id,
      success,
      data,
      error,
      stack,
      appError,
    } = event.data

    if (id !== workerCurrentTaskId.get(worker))
      return

    const task = taskCallbacks.get(id)

    if (task && event.data.progress) {
      if (task.type === 'processCbz')
        task.timer?.refresh()

      task.onProgress?.(event.data.progress.saved, event.data.progress.total)

      return
    }

    const rejectTask = (task: Task) => {
      const err = appError
        ? new AppError(
            appError.status,
            appError.code,
            error,
            appError.details,
          )
        : new Error(error)

      if (stack)
        err.stack = stack

      logger.error({ taskId: id, taskType: task.type, err }, `[Worker Task Failed] ${task.type}: ${error}`)
      task.reject(err)
    }

    if (task) {
      clearTaskTimer(task)
      taskCallbacks.delete(id)

      if (success) {
        task.resolve(data)
      }
      else {
        rejectTask(task)
      }
    }

    workerCurrentTaskId.delete(worker)

    if (isTerminated) {
      removeWorkerFromPool(worker)

      return
    }

    idleWorkers.add(worker)
    processNextTask()
  }

  worker.onerror = (err) => {
    logger.error(err, '[Worker Pool Error]')
    const currentTaskId = workerCurrentTaskId.get(worker)

    if (currentTaskId !== undefined) {
      const task = taskCallbacks.get(currentTaskId)

      if (task) {
        clearTaskTimer(task)
        taskCallbacks.delete(currentTaskId)
        const errMsg = err instanceof Error ? err.message : String(err)
        task.reject(new Error(`Worker crashed while processing task ${task.type}: ${errMsg}`))
      }
    }

    removeWorkerFromPool(worker)
    scheduleWorkerRespawn()
  }

  return worker
}

function dispatchToWorker(worker: Worker, task: Task): void {
  idleWorkers.delete(worker)
  workerCurrentTaskId.set(worker, task.id)
  taskCallbacks.set(task.id, task)

  task.timer = setTimeout(() => {
    if (workerCurrentTaskId.get(worker) !== task.id)
      return

    taskCallbacks.delete(task.id)
    logger.error({ taskId: task.id, taskType: task.type, timeoutMs: task.timeoutMs }, `[Worker Task Timeout] Terminating hung worker`)
    removeWorkerFromPool(worker)
    task.reject(new AppError(504, ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR, `Worker task "${task.type}" timed out after ${task.timeoutMs}ms`))

    if (!isTerminated && taskQueue.length > 0 && pool.length < MAX_WORKERS) {
      createWorker()
    }
  }, task.timeoutMs)

  worker.postMessage({ id: task.id, type: task.type, payload: task.payload })
}

function processNextTask(): void {
  if (isTerminated || taskQueue.length === 0)
    return

  const availableWorker = idleWorkers.values().next().value

  if (availableWorker) {
    const task = taskQueue.shift()!
    dispatchToWorker(availableWorker, task)

    return
  }

  // Lazily grow the pool up to MAX_WORKERS on demand instead of eagerly
  // spawning idle workers at process startup.
  if (pool.length < MAX_WORKERS) {
    createWorker()
  }
}

export function getWorkerPoolStats() {
  return {
    maxWorkers: MAX_WORKERS,
    activeWorkers: pool.length,
    idleWorkers: idleWorkers.size,
    queuedTasks: taskQueue.length,
    inFlightTasks: taskCallbacks.size,
  }
}

export function terminatePool(): void {
  isTerminated = true

  for (const timer of respawnTimers) {
    clearTimeout(timer)
  }

  respawnTimers.clear()

  const terminationError = new Error('Worker pool terminated')

  while (taskQueue.length > 0) {
    const queued = taskQueue.shift()!
    clearTaskTimer(queued)
    queued.reject(terminationError)
  }

  for (const task of taskCallbacks.values()) {
    clearTaskTimer(task)
    task.reject(terminationError)
  }

  taskCallbacks.clear()

  for (const worker of [...pool]) {
    removeWorkerFromPool(worker)
  }
}

export function runWorkerTask<T = unknown>(
  type: string,
  payload: unknown,
  timeoutMs = DEFAULT_TASK_TIMEOUT_MS,
  onProgress?: Task['onProgress'],
): Promise<T> {
  if (isTerminated) {
    return Promise.reject(new Error('Worker pool has been terminated'))
  }

  if (taskQueue.length >= MAX_TASK_QUEUE_SIZE) {
    return Promise.reject(new AppError(503, ERROR_CODES.SYSTEM.INTERNAL_SERVER_ERROR, 'Server worker queue is full, please retry shortly'))
  }

  return new Promise((resolve, reject) => {
    const id = ++taskIdSeq
    taskQueue.push({
      id,
      type,
      payload,
      timeoutMs,
      onProgress,
      resolve: resolve as (value: unknown) => void,
      reject,
    })
    processNextTask()
  })
}
