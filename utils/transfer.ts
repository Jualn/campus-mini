// transfer.ts — Upload and download transport adapters.
//
// Contracts migration M-03 (2026-12-10):
// - Retired legacy Swagger envelope {code,message,data} and SILENT_CODES.
// - Upload 2xx body IS the response data directly.
// - Error taxonomy unified with request.ts: parseProblemDetails for error extraction.
// - Auth recovery follows the same pattern as request.ts (single retry on 401).

import config from '../config/index';
import { createLogger } from './logger';
import {
  AuthError,
  HttpError,
  NetworkError,
  getHttpErrorMessage,
  isAuthError,
} from './error';
import { wxHideLoading, wxShowLoading } from './wx-promise';
import { getAuthToken, recoverAuthToken } from './auth-transport';

const TAG_UP = 'Upload';
const TAG_DOWN = 'Download';

export interface UploadOptions<D = unknown> {
  url: string;
  filePath: string;
  name?: string;
  formData?: D;
  showLoading?: boolean;
  onProgress?: (
    res: WechatMiniprogram.UploadTaskOnProgressUpdateListenerResult,
  ) => void;
}

export interface DownloadOptions {
  url: string;
  showLoading?: boolean;
  onProgress?: (
    res: WechatMiniprogram.DownloadTaskOnProgressUpdateListenerResult,
  ) => void;
}

export interface DownloadResult {
  tempFilePath: string;
  profile?: WechatMiniprogram.RequestProfile;
}

export type CancellablePromise<T> = Promise<T> & { abort(): void };

function makeCancellable<T>(
  promise: Promise<T>,
  abort: () => void,
): CancellablePromise<T> {
  return Object.assign(promise, { abort });
}

// ── RFC 7807 错误解析（与 request.ts 共享模式）───────────────────────

interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  traceId?: string;
}

function parseProblemDetails(body: unknown): ProblemDetails | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const b = body as Record<string, unknown>;
  if (typeof b.type !== 'string' && typeof b.title !== 'string') return undefined;
  return {
    type: typeof b.type === 'string' ? b.type : undefined,
    title: typeof b.title === 'string' ? b.title : undefined,
    status: typeof b.status === 'number' ? b.status : undefined,
    detail: typeof b.detail === 'string' ? b.detail : undefined,
    traceId: typeof b.traceId === 'string' ? b.traceId : undefined,
  };
}

function getServerMessage(body: unknown): string | undefined {
  return parseProblemDetails(body)?.detail?.trim() || undefined;
}

function cleanFormData<D>(
  formData: D | undefined,
): D | Record<string, unknown> | undefined {
  if (!formData || typeof formData !== 'object' || Array.isArray(formData))
    return formData;
  return Object.fromEntries(
    Object.entries(formData).filter(([, value]) => value !== undefined),
  );
}

function createAbortError(tag: string): NetworkError {
  return new NetworkError(`${tag} aborted`, undefined, {
    userMessage: '操作已取消',
    silent: true,
  });
}

// ── 上传 ──────────────────────────────────────────────────────────────

export function upload<T = unknown, D = unknown>(
  options: UploadOptions<D>,
): CancellablePromise<T> {
  const {
    url,
    filePath,
    name = 'file',
    formData,
    showLoading = false,
    onProgress,
  } = options;

  if (showLoading) void wxShowLoading({ title: '上传中', mask: true });

  const log = createLogger(TAG_UP);
  const cleanData = cleanFormData(formData);

  log.info(`POST ${url}`, { filePath, name, formData: cleanData });

  let wxTask: WechatMiniprogram.UploadTask | null = null;
  let aborted = false;

  const runUpload = (token: string): Promise<T> =>
    new Promise((resolve, reject) => {
      if (aborted) {
        reject(createAbortError(TAG_UP));
        return;
      }

      wxTask = wx.uploadFile({
        url: `${config.baseURL}${url}`,
        filePath,
        name,
        formData: cleanData as WechatMiniprogram.IAnyObject,
        header: { Authorization: `Bearer ${token}` },

        success(res) {
          const { statusCode, data: rawData } = res;
          log.info(`POST ${url} ${String(statusCode)}`);

          let body: unknown;
          try {
            body = JSON.parse(rawData) as unknown;
          } catch {
            body = undefined;
          }

          // 204 — success with no body
          if (statusCode === 204) {
            resolve(undefined as unknown as T);
            return;
          }

          // 401 — auth expiry
          if (statusCode === 401) {
            reject(
              new AuthError(`${TAG_UP} auth expired`, {
                userMessage: getHttpErrorMessage(
                  statusCode,
                  getServerMessage(body),
                ),
                raw: body,
              }),
            );
            return;
          }

          // 4xx/5xx — HTTP error
          if (statusCode < 200 || statusCode >= 300) {
            const pd = parseProblemDetails(body);
            reject(
              new HttpError(
                statusCode,
                `${TAG_UP} HTTP ${String(statusCode)} ${url}`,
                {
                  raw: body ?? rawData,
                  problemType: pd?.type,
                  userMessage: getHttpErrorMessage(
                    statusCode,
                    getServerMessage(body),
                    pd?.type,
                  ),
                },
              ),
            );
            return;
          }

          // 2xx success — body IS the data
          log.info('body', body);
          resolve(body as T);
        },

        fail(err) {
          reject(
            aborted
              ? createAbortError(TAG_UP)
              : new NetworkError(
                  `${TAG_UP} POST ${url} network error`,
                  err,
                ),
          );
        },
      });

      if (onProgress) wxTask.onProgressUpdate(onProgress);
    });

  const promise = (async () => {
    try {
      let token = await getAuthToken('required');

      try {
        return await runUpload(token);
      } catch (err) {
        if (!isAuthError(err)) throw err;
        token = await recoverAuthToken(token);
        return await runUpload(token);
      }
    } finally {
      if (showLoading) void wxHideLoading();
    }
  })();

  return makeCancellable(promise, () => {
    aborted = true;
    wxTask?.abort();
  });
}

// ── 下载 ──────────────────────────────────────────────────────────────

export function download(
  options: DownloadOptions,
): CancellablePromise<DownloadResult> {
  const { url, showLoading = false, onProgress } = options;

  if (showLoading) void wxShowLoading({ title: '下载中', mask: true });

  const log = createLogger(TAG_DOWN);
  log.info(`GET ${url}`);

  let wxTask: WechatMiniprogram.DownloadTask | null = null;
  let aborted = false;

  const runDownload = (token: string): Promise<DownloadResult> =>
    new Promise((resolve, reject) => {
      if (aborted) {
        reject(createAbortError(TAG_DOWN));
        return;
      }

      wxTask = wx.downloadFile({
        url: `${config.baseURL}${url}`,
        header: { Authorization: `Bearer ${token}` },

        success(res) {
          const { statusCode, tempFilePath, profile } = res;
          log.info(`GET ${url} ${String(statusCode)}`, { tempFilePath });

          if (statusCode === 401) {
            reject(
              new AuthError(`${TAG_DOWN} auth expired`, {
                userMessage: getHttpErrorMessage(statusCode),
              }),
            );
            return;
          }

          if (statusCode < 200 || statusCode >= 300) {
            reject(
              new HttpError(
                statusCode,
                `${TAG_DOWN} HTTP ${String(statusCode)} ${url}`,
                {
                  userMessage: getHttpErrorMessage(statusCode),
                },
              ),
            );
            return;
          }

          resolve({ tempFilePath, profile });
        },

        fail(err) {
          reject(
            aborted
              ? createAbortError(TAG_DOWN)
              : new NetworkError(
                  `${TAG_DOWN} GET ${url} network error`,
                  err,
                ),
          );
        },
      });

      if (onProgress) wxTask.onProgressUpdate(onProgress);
    });

  const promise = (async () => {
    try {
      let token = await getAuthToken('required');

      try {
        return await runDownload(token);
      } catch (err) {
        if (!isAuthError(err)) throw err;
        token = await recoverAuthToken(token);
        return await runDownload(token);
      }
    } finally {
      if (showLoading) void wxHideLoading();
    }
  })();

  return makeCancellable(promise, () => {
    aborted = true;
    wxTask?.abort();
  });
}