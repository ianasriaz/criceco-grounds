export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    token?: string | null;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { message: text };
    }
  }

  if (!res.ok) {
    const nestedError =
      typeof json.error === 'object' && json.error !== null
        ? (json.error as Record<string, unknown>)
        : null;

    const message =
      (nestedError && typeof nestedError.message === 'string' && nestedError.message) ||
      (typeof json.message === 'string' && json.message) ||
      (Array.isArray(json.message) ? String(json.message[0]) : null) ||
      `Request failed with status ${res.status}`;

    const code =
      (nestedError && typeof nestedError.code === 'string' && nestedError.code) ||
      (typeof json.code === 'string' ? json.code : undefined);

    const details =
      (nestedError && typeof nestedError.details === 'object' && nestedError.details !== null
        ? (nestedError.details as Record<string, unknown>)
        : undefined) ??
      (typeof json.details === 'object' && json.details !== null
        ? (json.details as Record<string, unknown>)
        : undefined);

    throw new ApiClientError(message, res.status, code, details);
  }

  return json as T;
}

export async function uploadFileToPresignedUrl(uploadUrl: string, file: File): Promise<void> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  });
  if (!res.ok) {
    throw new ApiClientError('File upload failed. Please try again.', res.status);
  }
}
