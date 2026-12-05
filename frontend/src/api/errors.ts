import axios from 'axios'

export type ApiErrorAction = 'SIGN_IN' | 'CONNECT_BROKER' | 'RECONNECT_BROKER' | 'UPDATE_BROKER_KEY' | 'RETRY'

export interface ApiErrorInfo {
  message: string
  code?: string
  action?: ApiErrorAction
  reference?: string
  status?: number
}

type ErrorPayload = {
  detail?: unknown
  error?: { message?: unknown; code?: unknown; action?: unknown; reference?: unknown }
}

export function apiErrorInfo(error: unknown, fallback: string): ApiErrorInfo {
  if (!axios.isAxiosError<ErrorPayload>(error)) return { message: fallback }
  if (error.code === 'ECONNABORTED') {
    return { message: 'The request took too long. Check your connection and try again.', code: 'REQUEST_TIMEOUT', action: 'RETRY' }
  }
  if (!error.response) {
    return { message: 'PaisaKo cannot reach the server. Check that the API is running, then retry.', code: 'NETWORK_ERROR', action: 'RETRY' }
  }

  const payload = error.response.data
  const structured = payload?.error
  const detail = typeof payload?.detail === 'string' ? payload.detail : undefined
  const structuredMessage = typeof structured?.message === 'string' ? structured.message : undefined
  const status = error.response.status
  const defaults: Record<number, string> = {
    401: 'Your session or broker authorization has expired. Sign in or reconnect the broker account.',
    403: 'This account does not have permission to perform that action.',
    404: 'The requested record could not be found.',
    409: 'Connect a broker account before using this feature.',
    422: 'Some request values are invalid. Review them and try again.',
    429: 'Too many requests were sent. Wait a moment and try again.',
    502: 'The broker returned an invalid response. Retry the request shortly.',
    503: 'This service is temporarily unavailable. Your stored data is safe; retry shortly.',
  }
  return {
    message: structuredMessage || detail || defaults[status] || fallback,
    code: typeof structured?.code === 'string' ? structured.code : undefined,
    action: typeof structured?.action === 'string' ? structured.action as ApiErrorAction : status === 401 ? 'SIGN_IN' : 'RETRY',
    reference: typeof structured?.reference === 'string' ? structured.reference : undefined,
    status,
  }
}
