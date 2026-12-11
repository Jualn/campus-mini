// request.ts — Canonical HTTP transport for the Mini Program.
//
// Contracts migration M-03 (2026-12-10):
// - Retired legacy Swagger envelope {code,message,data} and SILENT_CODES.
// - 2xx body IS the response data directly (no unwrapping).
// - RFC 7807 ProblemDetails is the sole error-response format.
// - preserveEnvelope removed; submission data is inline in the response body.
//
// Method limitations:
//   wx.request supports GET/POST/PUT/DELETE natively.
//   PATCH is blocked at the transport layer; use POST-based workarounds
//   such as /v1/post/{id}:edit via POST.
//   CONNECT, TRACE, and custom methods are not supported by the platform.

import config from '../config/index';
import { createLogger } from './logger';
import {
  NetworkError,
  HttpError,
  AuthError,
  getHttpErrorMessage,
} from './error';
import { wxHideLoading, wxShowLoading } from './wx-promise';
import { upload, download } from './transfer';
import { stream } from './stream';
import { getAuthToken, recoverAuthToken, type AuthMode } from './auth-transport';

const TAG = 'Request';

// ── 类型定义 ──────────────────────────────────────────────────────────

export interface RequestOptions<D = unknown> {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  data?: D;
  showLoading?: boolean;
  sensitive?: boolean;
  auth?: AuthMode;
  /** Defaults to GET only. False requires stable credentials and never replays on 401. */
  retryAuth?: boolean;
  headers?: Record<string, string>;
  _retry?: boolean;
}

export interface HttpResponse<T> {
  data: T;
  statusCode: number;
  headers: Record<string, string>;
}

// ── RFC 7807 Problem Details ─────────────────────────────────────────

interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  traceId?: string;
  errors?: ValidationProblem[];
}

interface ValidationProblem {
  in?: string;
  pointer?: string;
  code?: string;
  detail?: string;
}

// ── 拦截器队列 ───────────────────────────────────────────────────────

interface Interceptor<T> {
  fulfilled?: (val: T) => T | Promise<T>;
  rejected?: (err: unknown) => unknown;
}

const interceptors = {
  request: [] as Interceptor<RequestOptions>[],
  response: [] as Interceptor<unknown>[],
};

export const addRequestInterceptor = (
  fulfilled?: (opts: RequestOptions) => RequestOptions | Promise<RequestOptions>,
  rejected?: (err: unknown) => unknown,
) => interceptors.request.push({ fulfilled, rejected });

export const addResponseInterceptor = (
  fulfilled?: (data: unknown) => unknown,
  rejected?: (err: unknown) => unknown,
) => interceptors.response.push({ fulfilled, rejected });

// ── 共享解析工具 ─────────────────────────────────────────────────────

function normalizeHeaders(
  headers: WechatMiniprogram.IAnyObject,
): Record<string, string> {
  return Object.entries(headers).reduce<Record<string, string>>(
    (result, [key, value]) => {
      if (typeof value === 'string' || typeof value === 'number') {
        result[key.toLowerCase()] = String(value);
      }
      return result;
    },
    {},
  );
}

function parseProblemDetails(body: unknown): ProblemDetails | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  // RFC 7807 requires type+title+status, but we accept partial too
  if (typeof b.type !== 'string' && typeof b.title !== 'string') return undefined;
  return {
    type: typeof b.type === 'string' ? b.type : undefined,
    title: typeof b.title === 'string' ? b.title : undefined,
    status: typeof b.status === 'number' ? b.status : undefined,
    detail: typeof b.detail === 'string' ? b.detail : undefined,
    traceId: typeof b.traceId === 'string' ? b.traceId : undefined,
    errors: Array.isArray(b.errors)
      ? (b.errors as ValidationProblem[])
      : undefined,
  };
}

function getServerMessage(body: unknown): string | undefined {
  const pd = parseProblemDetails(body);
  return pd?.detail?.trim() || undefined;
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const deadline = Date.parse(value);
  return Number.isFinite(deadline) ? Math.max(0, deadline - Date.now()) : undefined;
}

function extractValidationErrors(
  body: unknown,
): { in: string; pointer: string; code: string }[] | undefined {
  const pd = parseProblemDetails(body);
  if (!pd?.errors || !Array.isArray(pd.errors)) return undefined;
  const filtered = pd.errors.filter(
    (e): e is { in: string; pointer: string; code: string } =>
      typeof e.in === 'string' &&
      typeof e.pointer === 'string' &&
      typeof e.code === 'string',
  );
  return filtered.length > 0 ? filtered : undefined;
}

// ── 核心请求 ──────────────────────────────────────────────────────────

function rawRequest<
  T extends string | WechatMiniprogram.IAnyObject | ArrayBuffer =
    | string
    | WechatMiniprogram.IAnyObject
    | ArrayBuffer,
>(
  options: WechatMiniprogram.RequestOption,
): Promise<WechatMiniprogram.RequestSuccessCallbackResult<T>> {
  return new Promise((resolve, reject) => {
    wx.request<T>({ ...options, success: resolve, fail: reject });
  });
}

async function requestWithMeta<T = unknown, D = unknown>(
  options: RequestOptions<D>,
): Promise<HttpResponse<T>> {
  // 1. 请求拦截器
  let opts: RequestOptions = { ...options };
  for (const { fulfilled } of interceptors.request) {
    if (fulfilled) opts = await fulfilled(opts);
  }

  const {
    url,
    method = 'GET',
    data,
    showLoading = false,
    auth = 'required',
    retryAuth = method === 'GET',
    sensitive = false,
    headers = {},
    _retry = false,
  } = opts;

  // PATCH is not supported by wx.request; use POST-based workarounds.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if ((method as string) === 'PATCH') {
    throw new Error('当前编辑服务暂不可用，草稿已保留');
  }

  const cleanData =
    data == null
      ? undefined
      : typeof data === 'object' && !Array.isArray(data)
        ? Object.fromEntries(
            Object.entries(data).filter(([, v]) => v !== undefined),
          )
        : data;

  if (showLoading && !_retry) void wxShowLoading({ title: '加载中', mask: true });

  createLogger('Request').info(
    `→ ${method} ${url}`,
    sensitive ? '[内容已隐藏]' : cleanData,
  );

  let requestToken: string;
  try {
    requestToken = await getAuthToken(auth, retryAuth);
  } catch (err) {
    if (showLoading) void wxHideLoading();
    throw err;
  }

  let res: WechatMiniprogram.RequestSuccessCallbackResult;
  try {
    res = await rawRequest({
      url: `${config.baseURL}${url}`,
      method,
      ...(cleanData === undefined ? {} : { data: cleanData }),
      timeout: config.timeout,
      header: {
        'Content-Type': 'application/json',
        ...headers,
        ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}),
      },
    });
  } catch (err) {
    if (showLoading) void wxHideLoading();
    throw new NetworkError(`${TAG} ${method} ${url} network error`, err, {
      ...(method === 'GET'
        ? {}
        : {
            userMessage:
              '操作结果暂未确认，请先查询最新状态，勿重复提交',
          }),
    });
  }

  if (showLoading) void wxHideLoading();

  const { statusCode, data: body } = res;
  const normalizedHeaders = normalizeHeaders(res.header);

  createLogger('Response').info(
    `← ${method} ${url} ${statusCode.toString()}`,
    sensitive ? '[内容已隐藏]' : body,
  );

  // 2. 204 No Content — success with no body
  if (statusCode === 204) {
    return { data: undefined as unknown as T, statusCode, headers: normalizedHeaders };
  }

  // 3. 401 — auth recovery
  if (statusCode === 401) {
    if (retryAuth && !_retry && auth !== 'none' && requestToken) {
      await recoverAuthToken(requestToken);
      return requestWithMeta<T, D>({ ...options, _retry: true });
    }

    throw new AuthError(`${TAG} auth expired`, {
      userMessage: getHttpErrorMessage(statusCode, getServerMessage(body)),
      raw: sensitive ? undefined : body,
    });
  }

  // 4. HTTP 4xx/5xx — problem+json error
  if (statusCode < 200 || statusCode >= 300) {
    const pd = parseProblemDetails(body);
    const validationErrors = extractValidationErrors(body);

    throw new HttpError(
      statusCode,
      `${TAG} HTTP ${statusCode.toString()} ${url}`,
      {
        validationErrors,
        retryAfterMs: parseRetryAfter(normalizedHeaders['retry-after']),
        problemType: pd?.type,
        raw: sensitive ? undefined : body,
        userMessage: getHttpErrorMessage(
          statusCode,
          getServerMessage(body),
          pd?.type,
        ),
      },
    );
  }

  // 5. 2xx success — body IS the response data directly
  let result: unknown = body;

  // 6. 响应拦截器
  for (const { fulfilled } of interceptors.response) {
    if (fulfilled) result = await fulfilled(result);
  }

  return {
    data: result as T,
    statusCode,
    headers: normalizedHeaders,
  };
}

async function request<T = unknown, D = unknown>(
  options: RequestOptions<D>,
): Promise<T> {
  return (await requestWithMeta<T, D>(options)).data;
}

// ── http 对象 ─────────────────────────────────────────────────────────

type ExtraOpts = Omit<RequestOptions, 'url' | 'method' | 'data'>;

export const http = {
  get<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return request<T>({ url, method: 'GET', data, ...opts });
  },
  post<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return request<T>({ url, method: 'POST', data, ...opts });
  },
  put<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return request<T>({ url, method: 'PUT', data, ...opts });
  },
  del<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return request<T>({ url, method: 'DELETE', data, ...opts });
  },

  /** Upload via wx.uploadFile. Returns cancellable promise. */
  upload<T = unknown>(
    url: string,
    filePath: string,
    name?: string,
    formData?: unknown,
    showLoading?: boolean,
    onProgress?: (
      res: WechatMiniprogram.UploadTaskOnProgressUpdateListenerResult,
    ) => void,
  ) {
    return upload<T>({ url, filePath, name, formData, showLoading, onProgress });
  },

  /** Download via wx.downloadFile. Returns cancellable promise with tempFilePath. */
  download(
    url: string,
    showLoading?: boolean,
    onProgress?: (
      res: WechatMiniprogram.DownloadTaskOnProgressUpdateListenerResult,
    ) => void,
  ) {
    return download({ url, showLoading, onProgress });
  },

  /** Chunked SSE stream via wx.request(enableChunked). Returns StreamTask. */
  stream<T = unknown>(
    url: string,
    data?: unknown,
    showLoading?: boolean,
    parser?: (line: string) => T | null,
  ) {
    return stream<T>({ url, data, showLoading, parser });
  },
};

export const httpWithMeta = {
  patch<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    // PATCH is not supported by wx.request; will throw at the transport layer.
    return requestWithMeta<T>({ url, method: 'PATCH' as 'GET', data, ...opts });
  },
  get<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return requestWithMeta<T>({ url, method: 'GET', data, ...opts });
  },
  post<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return requestWithMeta<T>({ url, method: 'POST', data, ...opts });
  },
  put<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return requestWithMeta<T>({ url, method: 'PUT', data, ...opts });
  },
  del<T = unknown>(url: string, data?: unknown, opts?: ExtraOpts) {
    return requestWithMeta<T>({ url, method: 'DELETE', data, ...opts });
  },
};